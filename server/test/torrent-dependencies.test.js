/* SPDX-License-Identifier: GPL-3.0-or-later */
import assert from "node:assert/strict";
import test from "node:test";
import WebTorrent from "webtorrent";
import Piece from "torrent-piece";
import parseTorrent from "parse-torrent";
import streams from "../src/services/streamManager.js";

test("WebTorrent client starts and shuts down through native ESM imports", async () => {
  assert.equal(typeof WebTorrent, "function");
  assert.equal(typeof Piece, "function");
  assert.equal(typeof parseTorrent, "function");

  const client = new WebTorrent({ dht: false, tracker: false, lsd: false });
  await new Promise((resolve, reject) => {
    client.destroy((error) => error ? reject(error) : resolve());
  });

  const parsed = await parseTorrent("magnet:?xt=urn:btih:d2474e86c95b19b8bcfdb92bc12c9d44667cfa36");
  assert.equal(parsed.infoHash, "d2474e86c95b19b8bcfdb92bc12c9d44667cfa36");

  const piece = new Piece(Piece.BLOCK_LENGTH);
  const block = piece.reserve();
  assert.equal(block, 0);
  assert.equal(piece.set(block, Buffer.alloc(Piece.BLOCK_LENGTH), "test-peer"), true);
  assert.equal(piece.flush().byteLength, Piece.BLOCK_LENGTH);
});

test("server torrent client disables untrusted web seeds", async () => {
  // Ephemeral ports: the defaults (6882/6883) collide with a production
  // instance running on the same host during deploy-time validation.
  const saved = {};
  for (const key of ["JETSAM_DHT_PORT", "JETSAM_TORRENT_PORT"]) {
    saved[key] = process.env[key];
    process.env[key] = "0";
  }
  try {
    const client = streams.getClient();
    assert.equal(client.enableWebSeeds, false);
    await new Promise((resolve, reject) => {
      client.destroy((error) => error ? reject(error) : resolve());
    });
  } finally {
    for (const key of Object.keys(saved)) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  }
});

test("optional database drivers expose the ESM imports expected by the adapter", async () => {
  const [redisModule, mysqlModule, postgresModule] = await Promise.all([
    import("ioredis"),
    import("mysql2/promise"),
    import("pg"),
  ]);
  assert.equal(typeof redisModule.default, "function");
  assert.equal(typeof mysqlModule.default.createPool, "function");
  assert.equal(typeof postgresModule.Pool, "function");
});
