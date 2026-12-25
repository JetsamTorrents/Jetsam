/* SPDX-License-Identifier: GPL-3.0-or-later */
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { BoundedChunkStore } = require("../src/services/stream/chunkStore");
const { parseFileEpisode, pickTorrentFile } = require("../src/services/stream/torrentFiles");

function callStore(store, method, ...args) {
  return new Promise((resolve, reject) => {
    store[method](...args, (error, value) => error ? reject(error) : resolve(value));
  });
}

test("torrent file selection prefers the requested season and episode", () => {
  const files = [
    { name: "Show.S01E07.mkv", length: 900 },
    { name: "Show.S02E07.mkv", length: 800 },
    { name: "Show.S02E08.mkv", length: 1200 },
  ];
  assert.deepEqual(parseFileEpisode(files[1].name), { season: 2, episode: 7 });
  assert.equal(pickTorrentFile(files, 7, 2), files[1]);
});

test("torrent file selection falls back to the largest video file", () => {
  const files = [
    { name: "sample.txt", length: 5000 },
    { name: "small.mp4", length: 100 },
    { name: "large.mkv", length: 500 },
  ];
  assert.equal(pickTorrentFile(files, 99, 1), files[2]);
});

test("chunk store evicts least-recently-used unprotected chunks", async () => {
  const evicted = [];
  const store = new BoundedChunkStore(4, {
    maxBytes: 8,
    getProtected: () => new Set([0]),
    onEvict: (index) => evicted.push(index),
  });

  await callStore(store, "put", 0, Buffer.from("0000"));
  await callStore(store, "put", 1, Buffer.from("1111"));
  await callStore(store, "put", 2, Buffer.from("2222"));

  assert.deepEqual(evicted, [1]);
  assert.equal(store.bytes, 8);
  assert.equal((await callStore(store, "get", 0)).toString(), "0000");
  await assert.rejects(callStore(store, "get", 1), /Chunk not found/);
});

test("chunk store validates the final partial chunk and closes cleanly", async () => {
  const store = new BoundedChunkStore(4, { length: 6 });
  await callStore(store, "put", 0, Buffer.from("1234"));
  await callStore(store, "put", 1, Buffer.from("56"));
  await assert.rejects(callStore(store, "put", 1, Buffer.from("567")), /Last chunk length mismatch/);
  await callStore(store, "close");
  await assert.rejects(callStore(store, "get", 0), /Chunk store closed/);
});
