/* SPDX-License-Identifier: GPL-3.0-or-later */

const COPY_VIDEO_CODECS = new Set(["h264"]);
const COPY_AUDIO_CODECS = new Set(["aac"]);
const CLIENT_VIDEO_CODECS = new Set(["h264"]);
const CLIENT_AUDIO_CODECS = new Set(["aac"]);

function normalizeClientCapabilities(value) {
  if (!value || typeof value !== "object") {
    return { video: ["h264"], audio: ["aac"] };
  }
  const filter = (items, allowed) => Array.isArray(items)
    ? [...new Set(items.map((item) => String(item || "").toLowerCase()).filter((item) => allowed.has(item)))]
    : [];
  return {
    video: filter(value.video, CLIENT_VIDEO_CODECS),
    audio: filter(value.audio, CLIENT_AUDIO_CODECS),
  };
}

function hasSegmentAlignedKeyframes(times, segmentTime = 2) {
  if (!Array.isArray(times) || !Number.isFinite(segmentTime) || segmentTime <= 0) return false;
  const sorted = [...new Set(times.map(Number).filter(Number.isFinite))].sort((a, b) => a - b);
  if (sorted.length < 3) return false;
  const origin = sorted[0];
  const tolerance = Math.max(0.12, segmentTime * 0.075);
  if (Math.abs(origin) > tolerance) return false;
  for (let i = 1; i < sorted.length; i += 1) {
    if (sorted[i] - sorted[i - 1] > segmentTime + tolerance) return false;
  }
  const completeBoundaries = Math.floor((sorted[sorted.length - 1] - origin) / segmentTime);
  if (completeBoundaries < 2) return false;
  for (let boundary = 1; boundary <= completeBoundaries; boundary += 1) {
    const target = origin + boundary * segmentTime;
    const nearest = sorted.reduce((best, time) => Math.abs(time - target) < Math.abs(best - target) ? time : best, sorted[0]);
    if (Math.abs(nearest - target) > tolerance) return false;
  }
  return true;
}

function selectCodecProfile(probe, clientCapabilities, segmentTime = 2) {
  const streams = Array.isArray(probe && probe.streams) ? probe.streams : [];
  const hasStreamInfo = streams.length > 0;
  const video = streams.find((stream) => stream && stream.codec_type === "video");
  const audio = streams.find((stream) => stream && stream.codec_type === "audio");
  const capabilities = normalizeClientCapabilities(clientCapabilities);
  const videoCodec = String(video && video.codec_name || "").toLowerCase();
  const audioCodec = String(audio && audio.codec_name || "").toLowerCase();
  const keyframesAligned = hasSegmentAlignedKeyframes(probe && probe.keyframeTimes, segmentTime);
  const copyVideo = !!video && COPY_VIDEO_CODECS.has(videoCodec)
    && capabilities.video.includes(videoCodec) && keyframesAligned;
  const copyAudio = !!audio && COPY_AUDIO_CODECS.has(audioCodec)
    && capabilities.audio.includes(audioCodec);

  return {
    video: copyVideo ? "copy" : "libx264",
    audio: !hasStreamInfo ? "aac" : !audio ? "none" : copyAudio ? "copy" : "aac",
    keyframesAligned,
    mode: copyVideo && (!audio || copyAudio)
      ? "copy"
      : copyAudio || (!audio && copyVideo) ? "partial-transcode" : "transcode",
  };
}

export { hasSegmentAlignedKeyframes, normalizeClientCapabilities, selectCodecProfile };
