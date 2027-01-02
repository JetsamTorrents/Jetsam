/* SPDX-License-Identifier: GPL-3.0-or-later */

import assert from "node:assert/strict";
import crypto from "node:crypto";
import dns from "node:dns";
import http from "node:http";
import net from "node:net";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createAuthService } from "../src/services/auth.js";
import customSources, { putCustomSource } from "../src/services/customSources.js";
import { validateMagnetUrl, validateMagnetNetworkUrls, validateTrackerUrls } from "../src/utils/magnetSafety.js";
import { collectEgressPermitsFromEnv, extractConnectHost, installEgressGuard, isPrivateOrSpecialAddress, isUnspecifiedAddress, normalizeLookupResults, safeFetchHttp, validateSafeHttpUrl } from "../src/utils/networkSafety.js";
import { createSafeWebSeedConnection, prepareSafeTorrentInput, validateWebSeedUrls } from "../src/services/stream/webSeeds.js";
import parseTorrent from "parse-torrent";
import { Buffer } from "node:buffer";
import { Readable } from "node:stream";
import streams, { torrentClientOptions } from "../src/services/streamManager.js";
import WebTorrent from "webtorrent";

test("private, loopback, link-local, reserved and local hostname addresses are rejected", () => {
  for (const address of [
    "127.0.0.1",
    "10.0.0.1",
    "192.168.1.1",
    "169.254.1.1",
    "172.16.0.1",
    "::1",
    "fe80::1",
    "fc00::1",
  ]) {
    assert.equal(isPrivateOrSpecialAddress(address), true, address);
  }
  assert.equal(isPrivateOrSpecialAddress("8.8.8.8"), false);
});

test("image URL validation rejects private hosts and unsafe schemes", () => {
  assert.equal(validateSafeHttpUrl("http://127.0.0.1/image.jpg").ok, false);
  assert.equal(validateSafeHttpUrl("file:///etc/passwd").ok, false);
  assert.equal(validateSafeHttpUrl("https://user:pass@example.com/a.jpg").ok, false);
  assert.equal(validateSafeHttpUrl("https://example.com/a.jpg").ok, true);
});

test("magnet validation allows standard btih magnet extras and strips unsafe schemes", () => {
  const infoHash = "0123456789abcdef0123456789abcdef";
  assert.equal(validateMagnetUrl(`magnet:?xt=urn:btih:${infoHash}`).ok, true);

  const good = validateMagnetUrl(`magnet:?xt=urn:btih:${infoHash}&ws=https://tracker.example/announce`);
  assert.equal(good.ok, true);
  assert.deepEqual(good.url.searchParams.getAll("ws"), ["https://tracker.example/announce"]);

  // Unsafe extras are removed; the info hash survives so playback can proceed.
  for (const [param, unsafe] of [
    ["xs", "file:///etc/passwd"],
    ["ws", "http://127.0.0.1/announce"],
    ["ws", "wss://seed.example/file"],
    ["tr", "udp://10.0.0.1:80"],
  ]) {
    const result = validateMagnetUrl(`magnet:?xt=urn:btih:${infoHash}&${param}=${encodeURIComponent(unsafe)}`);
    assert.equal(result.ok, true, `${param}=${unsafe}`);
    assert.deepEqual(result.url.searchParams.getAll(param), [], `${param}=${unsafe}`);
    assert.equal(result.url.searchParams.get("xt"), `urn:btih:${infoHash}`);
  }

  // A safe tracker next to an unsafe one is kept; only the bad param is dropped.
  const mixed = validateMagnetUrl(
    `magnet:?xt=urn:btih:${infoHash}&tr=udp://tracker.example:80&tr=${encodeURIComponent("udp://127.0.0.1:80")}`
  );
  assert.equal(mixed.ok, true);
  assert.deepEqual(mixed.url.searchParams.getAll("tr"), ["udp://tracker.example:80"]);
});

test("magnet and torrent tracker network destinations strip private literals", async () => {
  const infoHash = "0123456789abcdef0123456789abcdef";
  const ws = await validateMagnetNetworkUrls(`magnet:?xt=urn:btih:${infoHash}&ws=http://127.0.0.1/announce`);
  assert.equal(ws.ok, true);
  assert.deepEqual(ws.url.searchParams.getAll("ws"), []);

  const tr = await validateMagnetNetworkUrls(`magnet:?xt=urn:btih:${infoHash}&tr=udp://127.0.0.1:80`);
  assert.equal(tr.ok, true);
  assert.deepEqual(tr.url.searchParams.getAll("tr"), []);

  const privateTracker = await validateTrackerUrls(["udp://127.0.0.1:80"]);
  assert.equal(privateTracker.ok, true);
  assert.deepEqual(privateTracker.trackers, []);

  const publicTracker = await validateTrackerUrls(["udp://8.8.8.8:80"]);
  assert.equal(publicTracker.ok, true);
  assert.deepEqual(publicTracker.trackers, ["udp://8.8.8.8:80"]);
});

test("tracker hostnames are validated by public DNS resolution instead of an allowlist", async () => {
  const resolveAddresses = async (hostname) => {
    if (hostname === "unlisted-tracker.example") return [{ address: "93.184.216.34", family: 4 }];
    if (hostname === "rebind.example") throw new Error("URL resolved to a private or reserved address");
    throw new Error(`unexpected hostname: ${hostname}`);
  };
  const internals = { resolveAddresses };
  const unlisted = await validateTrackerUrls(["udp://unlisted-tracker.example:1337/announce"], internals);
  assert.equal(unlisted.ok, true);
  assert.deepEqual(unlisted.trackers, ["udp://unlisted-tracker.example:1337/announce"]);

  const rebind = await validateTrackerUrls(["udp://rebind.example:1337/announce"], internals);
  assert.equal(rebind.ok, true);
  assert.deepEqual(rebind.trackers, []);

  const infoHash = "0123456789abcdef0123456789abcdef";
  const unlistedMagnet = await validateMagnetNetworkUrls(
    `magnet:?xt=urn:btih:${infoHash}&tr=udp://unlisted-tracker.example:1337/announce`,
    internals
  );
  assert.equal(unlistedMagnet.ok, true);
  assert.deepEqual(unlistedMagnet.url.searchParams.getAll("tr"), ["udp://unlisted-tracker.example:1337/announce"]);

  const rebindMagnet = await validateMagnetNetworkUrls(
    `magnet:?xt=urn:btih:${infoHash}&tr=udp://rebind.example:1337/announce`,
    internals
  );
  assert.equal(rebindMagnet.ok, true);
  assert.deepEqual(rebindMagnet.url.searchParams.getAll("tr"), []);
});

test("the process-wide egress guard blocks private DNS resolutions and private literal connections", async () => {
  const uninstall = installEgressGuard();
  try {
    await assert.rejects(dns.promises.lookup("127.0.0.1"), /private or reserved address/);
    await assert.rejects(dns.promises.lookup("::1"), /private or reserved address/);
    assert.equal((await dns.promises.lookup("8.8.8.8")).address, "8.8.8.8");
    await new Promise((resolve, reject) => {
      dns.lookup("10.0.0.5", (error) => (error ? resolve() : reject(new Error("expected the guard to block 10.0.0.5"))));
    });
    const blocked = await new Promise((resolve) => {
      const req = http.request("http://127.0.0.1:9/x", () => resolve("connected"));
      req.on("error", (error) => resolve(/private or reserved address/.test(error.message) ? "blocked" : "failed"));
      req.end();
    });
    assert.equal(blocked, "blocked");
  } finally {
    uninstall();
  }
  assert.equal((await dns.promises.lookup("127.0.0.1")).address, "127.0.0.1");
});

test("lookup result normalization tolerates Node callback shapes", () => {
  assert.deepEqual(normalizeLookupResults("8.8.8.8", 4), [{ address: "8.8.8.8", family: 4 }]);
  assert.deepEqual(normalizeLookupResults([{ address: "1.1.1.1", family: 4 }]), [{ address: "1.1.1.1", family: 4 }]);
  assert.deepEqual(normalizeLookupResults(null, 4), []);
});

test("connect host extraction covers options, port+host, and pre-normalized arrays", () => {
  assert.equal(extractConnectHost([{ host: "10.0.0.1", port: 80 }]), "10.0.0.1");
  assert.equal(extractConnectHost([80, "10.0.0.2"]), "10.0.0.2");
  assert.equal(extractConnectHost([[{ host: "10.0.0.3", port: 443 }]]), "10.0.0.3");
  assert.equal(extractConnectHost([{ path: "/tmp/sock" }]), undefined);
  assert.equal(extractConnectHost([80]), undefined);
});

test("unspecified address detection covers ipv4 and ipv6 forms", () => {
  assert.equal(isUnspecifiedAddress("0.0.0.0"), true);
  assert.equal(isUnspecifiedAddress("::"), true);
  assert.equal(isUnspecifiedAddress("127.0.0.1"), false);
});

test("unspecified bind addresses survive the egress guard lookup but cannot be connected to", async () => {
  const uninstall = installEgressGuard();
  try {
    const lookedUp = await new Promise((resolve, reject) => {
      dns.lookup("0.0.0.0", { all: true }, (error, addresses) => (error ? reject(error) : resolve(addresses)));
    });
    assert.equal(lookedUp[0].address, "0.0.0.0");
    const blocked = await new Promise((resolve) => {
      const req = http.request("http://0.0.0.0:9/x", () => resolve("connected"));
      req.on("error", (error) => resolve(/private or reserved address/.test(error.message) ? "blocked" : "failed"));
      req.end();
    });
    assert.equal(blocked, "blocked");
  } finally {
    uninstall();
  }
});

test("the egress guard permits explicitly configured internal services", async () => {
  const uninstall = installEgressGuard({ permittedHosts: ["localhost"], permittedAddresses: ["127.0.0.1"] });
  try {
    const resolved = await dns.promises.lookup("localhost");
    assert.ok(["127.0.0.1", "::1"].includes(resolved.address));
    const outcome = await new Promise((resolve) => {
      const req = http.request("http://127.0.0.1:9/x", () => resolve("connected"));
      req.on("error", (error) => resolve(/private or reserved address/.test(error.message) ? "blocked" : "refused"));
      req.end();
    });
    assert.equal(outcome, "refused");
  } finally {
    uninstall();
  }
});

test("egress permits are derived from service URLs and manual overrides", () => {
  const permits = collectEgressPermitsFromEnv({
    JETSAM_DATABASE_URL: "mysql://jetsam:secret@db.internal:3306/jetsam",
    JETSAM_REDIS_URL: "redis://cache.internal:6379/0",
    JETSAM_EGRESS_PERMIT_HOSTS: "10.20.30.40, stats.internal ",
  });
  assert.deepEqual([...permits.permittedHosts].sort(), ["10.20.30.40", "cache.internal", "db.internal", "stats.internal"]);
  assert.deepEqual(permits.permittedAddresses, ["10.20.30.40"]);
});

test("safe web seeds remain available while magnet xs/ws requests are sanitized", async () => {
  const input = "magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef&ws=https%3A%2F%2F8.8.8.8%2Fseed&xs=https%3A%2F%2F8.8.4.4%2Fmeta";
  const prepared = await prepareSafeTorrentInput({ magnet: input });
  assert.deepEqual(prepared.webSeeds, ["https://8.8.8.8/seed"]);
  assert.deepEqual(new URL(prepared.magnet).searchParams.getAll("ws"), []);
  assert.deepEqual(new URL(prepared.magnet).searchParams.getAll("xs"), []);
  assert.equal((await validateWebSeedUrls(["http://127.0.0.1/file"])).ok, false);
  assert.equal((await validateWebSeedUrls(["file:///etc/passwd"])).ok, false);
});

test("torrent web seeds are removed from the torrent metadata without changing its info hash", async () => {
  const seed = "https://8.8.8.8/seed";
  const info = Buffer.concat([
    Buffer.from("d6:lengthi4e4:name4:test12:piece lengthi4e6:pieces20:"),
    Buffer.alloc(20),
    Buffer.from("e"),
  ]);
  const raw = Buffer.concat([
    Buffer.from("d4:info"),
    info,
    Buffer.from(`8:url-listl${Buffer.byteLength(seed)}:${seed}ee`),
  ]);
  const original = await parseTorrent(raw);
  const prepared = await prepareSafeTorrentInput({ torrentBuffer: raw });
  const clean = await parseTorrent(prepared.torrentBuffer);
  assert.deepEqual(prepared.webSeeds, [seed]);
  assert.deepEqual(clean.urlList, []);
  assert.equal(clean.infoHash, original.infoHash);
});

test("torrent files drop unsafe trackers without changing the info hash", async () => {
  const publicTracker = "udp://8.8.8.8:80/announce";
  const privateTracker = "udp://127.0.0.1:80/announce";
  const info = Buffer.concat([
    Buffer.from("d6:lengthi4e4:name4:test12:piece lengthi4e6:pieces20:"),
    Buffer.alloc(20),
    Buffer.from("e"),
  ]);
  const tier = (urls) => Buffer.concat([
    Buffer.from("l"),
    ...urls.map((u) => Buffer.concat([Buffer.from(`${Buffer.byteLength(u)}:`), Buffer.from(u)])),
    Buffer.from("e"),
  ]);
  const raw = Buffer.concat([
    Buffer.from("d4:info"),
    info,
    Buffer.from(`13:announce-listl${tier([privateTracker])}${tier([publicTracker])}ee`),
  ]);
  const original = await parseTorrent(raw);
  assert.deepEqual(original.announce.sort(), [privateTracker, publicTracker].sort());

  const prepared = await prepareSafeTorrentInput({ torrentBuffer: raw });
  const clean = await parseTorrent(prepared.torrentBuffer);
  assert.deepEqual(clean.announce, [publicTracker]);
  assert.equal(clean.infoHash, original.infoHash);
});

test("web seed block requests use bounded byte ranges through the safe fetcher", async () => {
  const calls = [];
  const torrent = { pieceLength: 16384, files: [] };
  const conn = createSafeWebSeedConnection("https://8.8.8.8/seed", torrent, async (url, options) => {
    calls.push({ url, options });
    const response = Readable.from([Buffer.from("ab")]);
    response.statusCode = 206;
    response.headers = { "content-range": "bytes 0-1/2", "content-length": "2" };
    return response;
  });
  try {
    const data = await new Promise((resolve, reject) => {
      conn.httpRequest(0, 0, 2, (error, result) => error ? reject(error) : resolve(result));
    });
    assert.equal(Buffer.from(data).toString(), "ab");
    assert.equal(calls[0].options.headers.Range, "bytes=0-1");
    assert.equal(calls[0].options.timeoutMs, 15000);
  } finally {
    conn.destroy();
  }
});

test("safe HTTP fetching rejects private redirect destinations before connecting", async () => {
  let requests = 0;
  const response = Readable.from([]);
  response.statusCode = 302;
  response.headers = { location: "http://127.0.0.1/internal" };
  await assert.rejects(
    safeFetchHttp("https://seed.example/file", {}, {
      resolveAddresses: async () => [{ address: "8.8.8.8", family: 4 }],
      request: async () => { requests++; return { res: response }; },
    }),
    /private or reserved URL host/
  );
  assert.equal(requests, 1);
});

test("administrator privilege is database-backed, not username-backed", () => {
  const db = { prepare() { return { get() { return null; }, run() {} }; }, cache: { rateLimit() { return true; } } };
  const auth = createAuthService({
    db,
    parseCookies: () => ({}),
    getSetting: async () => "30",
  });
  assert.equal(auth.publicUser({ id: 1, username: "thempguy", is_admin: 0 }).isAdmin, false);
  assert.equal(auth.isAdminUser({ id: 1, username: "thempguy", is_admin: 1 }), true);
  assert.equal(auth.isAdminUser({ id: 2, username: "someone-else", is_admin: 0 }), false);
  const recoveryCodes = auth.makeRecoveryCodes();
  assert.equal(recoveryCodes.length, 8);
  assert.ok(recoveryCodes.every((code) => /^(?:[A-F0-9]{4}-){5}[A-F0-9]{4}$/.test(code)));
  assert.equal(new Set(recoveryCodes).size, recoveryCodes.length);
});

test("stream tokens expire after six hours", async () => {
  const tokenHash = crypto.createHash("sha256").update("expired").digest("hex");
  let createdAt = Date.now() - (7 * 60 * 60 * 1000);
  const db = {
    prepare() {
      return {
        get() {
          return {
            id: "stream1",
            status: "active",
            created_at: createdAt,
            token_hash: tokenHash,
          };
        },
      };
    },
  };
  const row = await streams.validateToken(db, "stream1", "expired");
  assert.equal(row, null);

  createdAt = Date.now();
  assert.ok(await streams.validateToken(db, "stream1", "expired"));
  assert.equal(await streams.validateToken(db, "stream1", "different"), null);
});

test("bundled Nginx suppresses access logs on query-token playback paths", () => {
  const nginx = readFileSync(new URL("../../docker/nginx.conf", import.meta.url), "utf8");
  const locations = [...nginx.matchAll(/location \^~ ([^ ]+) \{\n([\s\S]*?)\n    \}/g)];
  for (const route of ["/api/stream/", "/legacy/watch/", "/legacy-stream/"]) {
    const location = locations.find(([, path]) => path === route);
    assert.ok(location, `expected a dedicated Nginx location for ${route}`);
    assert.match(location[2], /access_log off;/);
    assert.doesNotMatch(location[2], /error_log\s+\/dev\/null;/);
  }
});

test("torrent client disables NAT traversal by default so the egress guard never sees UPnP/PMP traffic", async () => {
  const defaults = torrentClientOptions({});
  assert.equal(defaults.natUpnp, false);
  assert.equal(defaults.natPmp, false);
  // A real client built from the defaults must not spin up NAT traversal at all.
  // Grab free ports first: the defaults (6882/6883) collide with a production
  // instance running on the same host during deploy-time validation.
  const freePort = () => new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
  const [dhtPort, torrentPort] = await Promise.all([freePort(), freePort()]);
  const client = new WebTorrent({ ...defaults, dhtPort, torrentPort });
  try {
    assert.equal(client.natTraversal, undefined);
  } finally {
    client.destroy();
  }
  const optedIn = torrentClientOptions({ JETSAM_TORRENT_NAT_TRAVERSAL: "1" });
  assert.equal(optedIn.natUpnp, true);
  assert.equal(optedIn.natPmp, true);
  assert.equal(torrentClientOptions({ JETSAM_TORRENT_NAT_TRAVERSAL: "true" }).natUpnp, false);
});

test("custom source storage rejects new sources at shared count and byte limits without eviction", () => {
  const previous = [...customSources.entries()];
  try {
    customSources.clear();
    const ordinary = putCustomSource({ title: "available source", ownerId: 12, createdAt: 1 });
    assert.equal(customSources.get(ordinary.id), ordinary);
    customSources.clear();

    customSources.set("oldest", { id: "oldest", storageBytes: 96 * 1024 * 1024, lastUsed: 1 });
    customSources.set("newer", { id: "newer", storageBytes: 40 * 1024 * 1024, lastUsed: 2 });
    assert.throws(
      () => putCustomSource({ title: "new source", ownerId: 12, createdAt: 3, lastUsed: 3 }),
      (error) => error.status === 503
    );
    assert.equal(customSources.has("oldest"), true);
    assert.equal(customSources.has("newer"), true);
    assert.equal(customSources.size, 2);

    customSources.clear();
    for (let i = 0; i < 500; i++) {
      customSources.set(`source-${i}`, { id: `source-${i}`, storageBytes: 1, ownerId: i });
    }
    assert.throws(
      () => putCustomSource({ title: "over capacity", ownerId: 999, createdAt: 3 }),
      (error) => error.status === 503
    );
    assert.equal(customSources.size, 500);
    assert.equal(customSources.has("source-0"), true);
    assert.throws(
      () => putCustomSource({ torrentBuffer: { byteLength: 13 * 1024 * 1024 } }),
      (error) => error.status === 413
    );
  } finally {
    customSources.clear();
    for (const [id, source] of previous) customSources.set(id, source);
  }
});
