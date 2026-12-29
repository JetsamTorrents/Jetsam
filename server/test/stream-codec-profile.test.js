/* SPDX-License-Identifier: GPL-3.0-or-later */

import test from "node:test";
import assert from "node:assert/strict";
import { hasSegmentAlignedKeyframes, normalizeClientCapabilities, selectCodecProfile } from "../src/services/stream/codecProfile.js";

const supported = { video: ["h264"], audio: ["aac"] };
const h264Aac = {
  streams: [
    { codec_type: "video", codec_name: "h264" },
    { codec_type: "audio", codec_name: "aac" },
  ],
  keyframeTimes: [0, 2, 4, 6, 8, 10, 12],
};

test("compatible H.264/AAC with segment-aligned keyframes is copied without re-encoding", () => {
  assert.deepEqual(selectCodecProfile(h264Aac, supported), {
    video: "copy",
    audio: "copy",
    keyframesAligned: true,
    mode: "copy",
  });
});

test("unsupported source video is transcoded while supported AAC audio is copied", () => {
  const probe = {
    ...h264Aac,
    streams: [
      { codec_type: "video", codec_name: "hevc" },
      { codec_type: "audio", codec_name: "aac" },
    ],
  };
  assert.deepEqual(selectCodecProfile(probe, supported), {
    video: "libx264",
    audio: "copy",
    keyframesAligned: true,
    mode: "partial-transcode",
  });
});

test("video is transcoded when the client does not report H.264 support", () => {
  const profile = selectCodecProfile(h264Aac, { video: [], audio: ["aac"] });
  assert.equal(profile.video, "libx264");
  assert.equal(profile.audio, "copy");
  assert.equal(profile.mode, "partial-transcode");
});

test("shorter GOPs remain copy-compatible when every segment boundary has a keyframe", () => {
  assert.equal(hasSegmentAlignedKeyframes([0, 1, 2, 3, 4, 5, 6, 7, 8]), true);
});

test("video is transcoded when keyframes do not align with segment boundaries", () => {
  const profile = selectCodecProfile({
    ...h264Aac,
    keyframeTimes: [0, 1.5, 3, 4.5, 6, 7.5],
  }, supported);
  assert.equal(profile.video, "libx264");
  assert.equal(profile.audio, "copy");
  assert.equal(profile.keyframesAligned, false);
});

test("unknown probe data selects the safe H.264/AAC fallback", () => {
  assert.deepEqual(selectCodecProfile(null, supported), {
    video: "libx264",
    audio: "aac",
    keyframesAligned: false,
    mode: "transcode",
  });
});

test("client capability input is reduced to the supported codec allowlist", () => {
  assert.deepEqual(normalizeClientCapabilities({
    video: ["h264", "hevc", "vp9", "h264"],
    audio: ["aac", "opus"],
  }), { video: ["h264"], audio: ["aac"] });
});
