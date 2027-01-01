/* SPDX-License-Identifier: GPL-3.0-or-later */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, test } from "node:test";
import createApp from "../src/app.js";
import customSources from "../src/services/customSources.js";

const servers = new Set();
after(async () => {
  await Promise.all([...servers].map((server) => new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  })));
});

test("Express 5 forwards a rejected async route to the application error handler once", async () => {
  const expectedFailure = new Error("simulated settings storage failure");
  const db = {
    prepare(sql) {
      return {
        get: async (key) => {
          if (sql.includes("site_settings") && key === "maintenance") return undefined;
          if (sql.includes("site_settings") && key === "kids_mode_enforced") throw expectedFailure;
          throw new Error("Unexpected database query in Express integration test");
        },
        all: async () => [],
        run: async () => ({ changes: 0 }),
      };
    },
    cache: {
      rateLimit: async () => true,
      retryAfterSec: async () => 0,
    },
  };

  const { app } = createApp(db);
  const server = app.listen(0, "127.0.0.1");
  servers.add(server);
  await new Promise((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });

  const address = server.address();
  const loggedErrors = [];
  const originalConsoleError = console.error;
  console.error = (...args) => loggedErrors.push(args);
  try {
    const response = await fetch(`http://127.0.0.1:${address.port}/api/kids-mode`);
    assert.equal(response.status, 500);
    assert.deepEqual(await response.json(), { error: "server error" });
  } finally {
    console.error = originalConsoleError;
  }
  assert.equal(loggedErrors.length, 1, "the rejected route should reach the error handler exactly once");
  assert.equal(loggedErrors[0][0], expectedFailure);
});

test("state-changing requests reject a foreign Origin before route execution", async () => {
  let databaseCalls = 0;
  const db = {
    prepare() {
      databaseCalls++;
      return { get: async () => undefined, all: async () => [], run: async () => ({ changes: 0 }) };
    },
    cache: { rateLimit: async () => true, retryAfterSec: async () => 0 },
  };
  const { app } = createApp(db);
  const server = app.listen(0, "127.0.0.1");
  servers.add(server);
  await new Promise((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  const address = server.address();
  const response = await fetch(`http://127.0.0.1:${address.port}/api/auth/logout`, {
    method: "POST",
    headers: { Origin: "https://attacker.example" },
  });
  assert.equal(response.status, 403);
  assert.deepEqual(await response.json(), { error: "Cross-origin request rejected" });
  assert.equal(databaseCalls, 0);
});

test("state-changing requests require a source when a session cookie is present", async () => {
  const db = {
    prepare() {
      return { get: async () => undefined, all: async () => [], run: async () => ({ changes: 0 }) };
    },
    cache: { rateLimit: async () => true, retryAfterSec: async () => 0 },
  };
  const { app } = createApp(db);
  const server = app.listen(0, "127.0.0.1");
  servers.add(server);
  await new Promise((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  const base = `http://127.0.0.1:${server.address().port}`;

  const [anonymous, cookieAuthenticated] = await Promise.all([
    fetch(`${base}/api/auth/logout`, { method: "POST" }),
    fetch(`${base}/api/auth/logout`, {
      method: "POST",
      headers: { Cookie: "jetsam_session=present" },
    }),
  ]);
  assert.equal(anonymous.status, 403);
  assert.deepEqual(await anonymous.json(), { error: "Auth requires HTTPS. Please use the secure version." });
  assert.equal(cookieAuthenticated.status, 403);
  assert.deepEqual(await cookieAuthenticated.json(), { error: "Request source required" });
});

test("custom torrent creation, retrieval and direct upload require login", async () => {
  const db = {
    prepare() {
      return {
        get: async () => undefined,
        all: async () => [],
        run: async () => ({ changes: 0 }),
      };
    },
    cache: {
      rateLimit: async () => true,
      retryAfterSec: async () => 0,
    },
  };
  const { app } = createApp(db);
  const server = app.listen(0, "127.0.0.1");
  servers.add(server);
  await new Promise((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });

  const base = `http://127.0.0.1:${server.address().port}`;
  const requests = [
    fetch(`${base}/api/custom`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ magnet: "magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef" }),
    }),
    fetch(`${base}/api/custom/torrent`, { method: "POST", body: Buffer.from("torrent") }),
    fetch(`${base}/api/custom/0123456789abcdef01234567`),
    fetch(`${base}/api/stream/torrent`, { method: "POST", body: Buffer.from("torrent") }),
  ];
  const responses = await Promise.all(requests);
  assert.deepEqual(responses.map((response) => response.status), [401, 401, 401, 401]);
});

test("the admin custom-torrent switch blocks every creation and playback path", async () => {
  const token = "authenticated-test-session";
  const sessionHash = crypto.createHash("sha256").update(token).digest("hex");
  const user = { id: 12, username: "test-user", is_admin: 0, banned_until: null };
  const db = {
    prepare(sql) {
      return {
        get: async (key) => {
          if (sql.includes("FROM auth_sessions")) return key === sessionHash ? user : undefined;
          if (sql.includes("site_settings") && key === "custom_torrents_open") return { value: "0" };
          if (sql.includes("site_settings") && key === "kids_mode_enforced") return { value: "0" };
          return undefined;
        },
        all: async () => [],
        run: async () => ({ changes: 0 }),
      };
    },
    cache: {
      rateLimit: async () => true,
      retryAfterSec: async () => 0,
    },
  };
  const { app } = createApp(db);
  const server = app.listen(0, "127.0.0.1");
  servers.add(server);
  await new Promise((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });

  const base = `http://127.0.0.1:${server.address().port}`;
  const headers = {
    Cookie: `jetsam_session=${encodeURIComponent(token)}`,
    Origin: new URL(base).origin,
  };
  const responses = await Promise.all([
    fetch(`${base}/api/custom`, {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({ magnet: "magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef" }),
    }),
    fetch(`${base}/api/custom/torrent`, { method: "POST", headers, body: Buffer.from("torrent") }),
    fetch(`${base}/api/custom/0123456789abcdef01234567`, { headers }),
    fetch(`${base}/api/stream`, {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({ customId: "0123456789abcdef01234567" }),
    }),
    fetch(`${base}/api/stream/torrent`, { method: "POST", headers, body: Buffer.from("torrent") }),
    fetch(`${base}/api/party`, {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({ customId: "0123456789abcdef01234567" }),
    }),
  ]);
  assert.deepEqual(responses.map((response) => response.status), [403, 403, 403, 403, 403, 403]);
  for (const response of responses) {
    assert.deepEqual(await response.json(), { error: "Custom torrents are disabled" });
  }
});

test("custom source metadata, playback and deletion enforce owner authorization", async () => {
  const token = "non-owner-test-session";
  const sessionHash = crypto.createHash("sha256").update(token).digest("hex");
  const sourceId = "abcdef0123456789abcdef01";
  customSources.set(sourceId, {
    id: sourceId,
    magnet: "magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef",
    torrentBuffer: null,
    webSeeds: [],
    ownerId: 12,
    title: "Private custom torrent",
    kind: "movie",
    createdAt: Date.now(),
    lastUsed: Date.now(),
  });
  const db = {
    prepare(sql) {
      return {
        get: async (key) => {
          if (sql.includes("FROM auth_sessions")) return key === sessionHash
            ? { id: 13, username: "different-user", is_admin: 0, banned_until: null }
            : undefined;
          if (sql.includes("site_settings") && key === "custom_torrents_open") return { value: "1" };
          if (sql.includes("site_settings") && key === "kids_mode_enforced") return { value: "0" };
          return undefined;
        },
        all: async () => [],
        run: async () => ({ changes: 0 }),
      };
    },
    cache: {
      rateLimit: async () => true,
      retryAfterSec: async () => 0,
    },
  };
  const { app } = createApp(db);
  const server = app.listen(0, "127.0.0.1");
  servers.add(server);
  await new Promise((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });

  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    const headers = {
      Cookie: `jetsam_session=${encodeURIComponent(token)}`,
      Origin: new URL(base).origin,
    };
    const responses = await Promise.all([
      fetch(`${base}/api/custom/${sourceId}`, { headers }),
      fetch(`${base}/api/custom/${sourceId}`, { method: "DELETE", headers }),
      fetch(`${base}/api/stream`, {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ customId: sourceId }),
      }),
      fetch(`${base}/api/party`, {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({ customId: sourceId }),
      }),
    ]);
    assert.deepEqual(responses.map((response) => response.status), [403, 403, 403, 403]);
  } finally {
    customSources.delete(sourceId);
  }
});
