/* SPDX-License-Identifier: GPL-3.0-or-later */
"use strict";

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const streams = require("../src/services/streamManager");

test("WSS media segment reader decrypts the existing AES-128 HLS segment", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jetsam-media-ws-"));
  const id = "media-ws-test";
  const segDir = path.join(dir, "segments");
  fs.mkdirSync(segDir, { recursive: true });
  t.after(() => {
    streams.runtime.delete(id);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const key = crypto.randomBytes(16);
  const iv = crypto.randomBytes(16);
  const plaintext = Buffer.from("Jetsam WSS MPEG-TS fixture");
  const cipher = crypto.createCipheriv("aes-128-cbc", key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  fs.writeFileSync(path.join(dir, "key.bin"), key);
  fs.writeFileSync(path.join(segDir, "seg00000.ts"), encrypted);

  streams.runtime.set(id, {
    id,
    dir,
    segDir,
    ivHex: iv.toString("hex"),
    currentSeg: 0,
    currentPosition: 0,
    duration: 2,
    segmentCount: 1,
    segmentDurations: new Map([[0, 2]]),
    status: "ready",
    paused: false,
    destroyed: false,
    lastSeen: Date.now(),
    lastDbSeen: 0,
    jobs: new Map(),
    runningJob: null,
    activeFfmpeg: null,
    activeGenerationPieces: null,
    protectedPieces: new Set(),
    chunkStore: null,
    torrent: null,
    file: null,
  });

  const db = {
    prepare() {
      return { async run() { return { changes: 1 }; } };
    },
  };

  const result = await streams.readDecryptedSegment(db, id, 0);
  assert.equal(result.index, 0);
  assert.equal(result.duration, 2);
  assert.deepEqual(result.data, plaintext);
});
