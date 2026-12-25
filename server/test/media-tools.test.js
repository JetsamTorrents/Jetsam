/* SPDX-License-Identifier: GPL-3.0-or-later */
"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  assetNameFor,
  binaryEntriesFor,
  safeArchiveEntry,
  selectReleaseAsset,
} = require("../src/services/mediaTools");

test("FFmpeg archive selection supports Linux x86-64 and ARM64", () => {
  assert.equal(assetNameFor("linux", "x64"), "ffmpeg-master-latest-linux64-gpl.tar.xz");
  assert.equal(assetNameFor("linux", "arm64"), "ffmpeg-master-latest-linuxarm64-gpl.tar.xz");
  assert.equal(assetNameFor("darwin", "arm64"), null);
  assert.equal(assetNameFor("linux", "arm"), null);
});

test("archive entry validation rejects traversal and unexpected paths", () => {
  assert.equal(safeArchiveEntry("ffmpeg-master-latest-linux64-gpl/bin/ffmpeg"), true);
  assert.equal(safeArchiveEntry("ffmpeg-master-latest-linux64-gpl/bin/ffprobe"), true);
  assert.equal(safeArchiveEntry("../bin/ffmpeg"), false);
  assert.equal(safeArchiveEntry("root/../bin/ffmpeg"), false);
  assert.equal(safeArchiveEntry("/root/bin/ffmpeg"), false);
  assert.equal(safeArchiveEntry("root/bin/ffplay"), false);
});

test("binary extraction requires one matched ffmpeg/ffprobe directory", () => {
  assert.deepEqual(
    binaryEntriesFor([
      "ffmpeg-master-latest-linux64-gpl/",
      "ffmpeg-master-latest-linux64-gpl/bin/ffmpeg",
      "ffmpeg-master-latest-linux64-gpl/bin/ffprobe",
    ]),
    {
      ffmpeg: "ffmpeg-master-latest-linux64-gpl/bin/ffmpeg",
      ffprobe: "ffmpeg-master-latest-linux64-gpl/bin/ffprobe",
    },
  );
  assert.throws(
    () => binaryEntriesFor(["one/bin/ffmpeg", "two/bin/ffprobe"]),
    /same directory/,
  );
});

test("release asset selection requires the exact trusted URL and SHA-256 digest", () => {
  const filename = "ffmpeg-master-latest-linux64-gpl.tar.xz";
  const asset = selectReleaseAsset(
    [{
      name: filename,
      size: 64000000,
      digest: "sha256:" + "a".repeat(64),
      browser_download_url: "https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases/download/latest/" + filename,
    }],
    filename,
  );
  assert.equal(asset.name, filename);
  assert.equal(asset.sha256, "a".repeat(64));

  assert.throws(
    () => selectReleaseAsset([{
      name: filename,
      size: 64000000,
      digest: "sha256:" + "a".repeat(64),
      browser_download_url: "https://example.com/" + filename,
    }], filename),
    /trusted GitHub release path/,
  );
  assert.throws(
    () => selectReleaseAsset([{
      name: filename,
      size: 64000000,
      digest: "",
      browser_download_url: "https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases/download/latest/" + filename,
    }], filename),
    /SHA-256 digest/,
  );
});
