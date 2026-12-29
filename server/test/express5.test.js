/* SPDX-License-Identifier: GPL-3.0-or-later */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import createApp from "../src/app.js";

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
