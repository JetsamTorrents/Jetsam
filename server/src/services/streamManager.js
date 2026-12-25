/* SPDX-License-Identifier: GPL-3.0-or-later */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { spawn } = require("child_process");
const config = require("../config");

let WebTorrentLib = null;
try { WebTorrentLib = require("webtorrent"); } catch (_) {}
let Piece = null;
try { Piece = require("torrent-piece"); } catch (_) {}

const TMP_ROOT = config.paths.sessions;
let MAX_ENCODES = 2;
let MAX_SESSIONS = 4;
const SEG_TIME = 2;
const SOURCE_CACHE_BYTES = 128 * 1024 * 1024;
const MAX_SEGMENT_BYTES = 48 * 1024 * 1024;
const KEEP_BEHIND_SEGMENTS = 6;
// Must cover everything hls.js can ask for ahead of a heartbeat. When this is
// smaller than the buffer the client builds on a forward seek, an on-demand
// segment is generated and then pruned before it can be sent, so the player
// refetches the same segment forever.
const KEEP_AHEAD_SEGMENTS = 36;
const PREFETCH_AHEAD_SEGMENTS = 24;
const VIDEO_RE = /\.(mkv|mp4|webm|avi|mov|m4v)$/i;
// Episode number embedded in a torrent filename ("Show - 07 [1080p].mkv",
// "Show S02E07", "Show EP1163"). Used to pick the right file inside
// multi-episode pack torrents instead of blindly taking the largest file.
function parseFileEpisode(name) {
  const n = String(name || "");
  let m = n.match(/\bS(\d{1,2})E(\d{1,4})\b/i);
  if (m) return { season: Number(m[1]), episode: Number(m[2]) };
  m = n.match(/\bEP(\d{1,4})\b/i);
  if (m) return { episode: Number(m[1]) };
  m = n.match(/(?:^|[\s._\-–—\[])E(\d{1,4})(?:v\d)?(?=[\s._\-)\[]|$)/i);
  if (m) return { episode: Number(m[1]) };
  m = n.match(/[-–—. ]\s*(\d{1,4})(?:v\d)?(?=[\s._\-)\[]|$)/);
  if (m) return { episode: Number(m[1]) };
  return null;
}
function pickTorrentFile(files, wantedEpisode, wantedSeason) {
  const vids = (files || []).filter((f) => VIDEO_RE.test(f.name));
  if (!vids.length) return null;
  const sorted = [...vids].sort((a, b) => (b.length || 0) - (a.length || 0));
  const want = Number(wantedEpisode);
  if (!Number.isFinite(want) || want <= 0) return sorted[0];
  const wseason = Number(wantedSeason) || 0;
  let best = null, bestScore = -1;
  for (const f of sorted) {
    const pe = parseFileEpisode(f.name);
    if (!pe || pe.episode !== want) continue;
    let score = 100 + Math.min(10, (f.length || 0) / 1e8);
    if (wseason && pe.season === wseason) score += 40;
    else if (wseason && pe.season && pe.season !== wseason) score -= 50;
    else if (pe.season) score += 5;
    if (score > bestScore) { bestScore = score; best = f; }
  }
  return best || sorted[0];
}

let client = null;
let activeGenerations = 0;
const runtime = new Map();

function getClient() {
  if (!WebTorrentLib) throw httpErr(500, "webtorrent not installed");
  if (!client) client = new WebTorrentLib({ maxConns: 120, dhtPort: 6882, torrentPort: 6883, uploadLimit: 0 });
  return client;
}
function httpErr(status, msg) { const e = new Error(msg); e.status = status; return e; }
function safeEventListener(handler, label) {
  return (...args) => {
    Promise.resolve().then(() => handler(...args)).catch((error) => {
      console.error(label + " failed:", error);
    });
  };
}
function sha256(s) { return crypto.createHash("sha256").update(String(s)).digest("hex"); }
function delay(ms) { return new Promise((r) => setTimeout(r, ms)); }
function finiteNonNegative(v, fallback = 0) {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}
function segmentFileName(idx) { return `seg${String(idx).padStart(5, "0")}.ts`; }
function segmentPath(rt, idx) { return path.join(rt.segDir, segmentFileName(idx)); }
// Legacy chunk files are standalone MP4 parts (not HLS segments): one file
// per SEG_TIME slice, encoded H.264 Baseline + AAC-LC with the moov atom
// at the front (+faststart), so IE9-11 and other browsers without MSE/HLS
// can play each part as an ordinary progressive MP4 file.
function legacyChunkPath(rt, idx) { return path.join(rt.dir, "legacy", `part-${String(idx).padStart(5, "0")}.mp4`); }
function legacyChunkInfo(rt, idx) {
  const p = legacyChunkPath(rt, idx);
  try {
    const st = fs.statSync(p);
    if (st.size > 0) return { index: idx, path: p, size: st.size, duration: SEG_TIME };
  } catch (_) {}
  return null;
}
function pruneLegacyChunks(rt, keepIdx) {
  if (!rt || rt.destroyed) return;
  const dir = path.join(rt.dir, "legacy");
  let names = [];
  try { names = fs.readdirSync(dir); } catch (_) { return; }
  const parts = [];
  let total = 0;
  for (const name of names) {
    const m = name.match(/^part-(\d{5})\.mp4$/);
    if (!m) continue;
    const p = path.join(dir, name);
    let size = 0;
    try { size = fs.statSync(p).size; } catch (_) { continue; }
    parts.push({ idx: Number(m[1]), path: p, size });
    total += size;
  }
  const lo = Math.max(0, rt.currentSeg - 6);
  const hi = rt.currentSeg + 9;
  parts.sort((a, b) => a.idx - b.idx);
  for (const f of parts) {
    const outsideWindow = f.idx < lo || f.idx > hi;
    if (f.idx !== keepIdx && (outsideWindow || total > 96 * 1024 * 1024)) {
      try { fs.unlinkSync(f.path); total -= f.size; } catch (_) {}
    }
  }
}

class BoundedChunkStore {
  constructor(chunkLength, opts = {}) {
    this.chunkLength = Number(chunkLength);
    this.length = Number(opts.length) || Infinity;
    this.maxBytes = Number(opts.maxBytes) || SOURCE_CACHE_BYTES;
    this.chunks = new Map();
    this.bytes = 0;
    this.closed = false;
    this.getProtected = typeof opts.getProtected === "function" ? opts.getProtected : () => new Set();
    this.onEvict = typeof opts.onEvict === "function" ? opts.onEvict : () => {};
    if (this.length !== Infinity) {
      this.lastChunkLength = (this.length % this.chunkLength) || this.chunkLength;
      this.lastChunkIndex = Math.ceil(this.length / this.chunkLength) - 1;
    }
    if (typeof opts.onStore === "function") {
      try { opts.onStore(this); } catch (_) {}
    }
  }

  put(index, buf, cb = () => {}) {
    if (this.closed) return queueMicrotask(() => cb(new Error("Chunk store closed")));
    const isLast = index === this.lastChunkIndex;
    if (isLast && this.lastChunkLength && buf.length !== this.lastChunkLength) {
      return queueMicrotask(() => cb(new Error("Last chunk length mismatch")));
    }
    if (!isLast && buf.length !== this.chunkLength) {
      return queueMicrotask(() => cb(new Error("Chunk length mismatch")));
    }
    const prev = this.chunks.get(index);
    if (prev) this.bytes -= prev.buf.length;
    this.chunks.set(index, { buf, lastAccess: Date.now() });
    this.bytes += buf.length;
    this._evictToFit(index);
    queueMicrotask(() => cb(null));
  }

  get(index, opts, cb = () => {}) {
    if (typeof opts === "function") return this.get(index, null, opts);
    if (this.closed) return queueMicrotask(() => cb(new Error("Chunk store closed")));
    const entry = this.chunks.get(index);
    if (!entry) {
      const err = new Error("Chunk not found");
      err.notFound = true;
      return queueMicrotask(() => cb(err));
    }
    entry.lastAccess = Date.now();
    let buf = entry.buf;
    const offset = (opts && opts.offset) || 0;
    const len = (opts && opts.length) || (buf.length - offset);
    if (offset !== 0 || len !== buf.length) buf = buf.slice(offset, offset + len);
    queueMicrotask(() => cb(null, buf));
  }

  _evictToFit(exclude) {
    if (this.bytes <= this.maxBytes) return;
    const protectedPieces = new Set(this.getProtected() || []);
    const candidates = [...this.chunks.entries()]
      .filter(([idx]) => idx !== exclude && !protectedPieces.has(idx))
      .sort((a, b) => a[1].lastAccess - b[1].lastAccess);
    for (const [idx, entry] of candidates) {
      if (this.bytes <= this.maxBytes) break;
      this.chunks.delete(idx);
      this.bytes -= entry.buf.length;
      try { this.onEvict(idx); } catch (_) {}
    }
  }

  evictUnprotected(exclude = null) {
    const protectedPieces = new Set(this.getProtected() || []);
    for (const [idx, entry] of [...this.chunks.entries()]) {
      if (idx === exclude || protectedPieces.has(idx)) continue;
      this.chunks.delete(idx);
      this.bytes -= entry.buf.length;
      try { this.onEvict(idx); } catch (_) {}
    }
  }

  close(cb = () => {}) {
    this.closed = true;
    this.chunks.clear();
    this.bytes = 0;
    queueMicrotask(() => cb(null));
  }

  destroy(cb = () => {}) { this.close(cb); }
}

function resetTorrentPiece(rt, index) {
  const t = rt.torrent;
  if (!t || t.destroyed || !t.bitfield || !t.pieces) return;
  const len = index === t.pieces.length - 1 ? t.lastPieceLength : t.pieceLength;
  if (Piece) {
    t.pieces[index] = new Piece(len);
  } else {
    t.pieces[index] = {
      length: len,
      missing: len,
      _flushed: false,
      reserve: () => -1,
      reserveRemaining: () => -1,
      cancel: () => {},
      cancelRemaining: () => {},
      set: () => false,
      flush: () => null,
      init: () => false,
      chunkLength: (i) => (i === 0 ? len : 0),
      chunkLengthRemaining: (i) => Math.max(0, len - i * 16384),
      chunkOffset: (i) => i * 16384,
    };
  }
  if (t._reservations) t._reservations[index] = [];
  try { t.bitfield.set(index, false); } catch (_) {}
  t.done = false;
  if (rt.file) rt.file.done = false;
}

async function failStream(db, rt, msg) {
  rt.status = "error";
  rt.error = String(msg);
  // Any queued or in-flight generation would otherwise leave its caller
  // awaiting a promise that never settles, which presents to the browser as a
  // request that hangs forever. Reject them now so the route returns.
  try {
    for (const job of rt.jobs.values()) { try { job.reject(cancelledError()); } catch (_) {} }
    rt.jobs.clear();
  } catch (_) {}
  try { await db.prepare("UPDATE stream_sessions SET status='error', last_seen=? WHERE id=?").run(Date.now(), rt.id); } catch (_) {}
}

function filePieceRange(rt) {
  const t = rt.torrent;
  if (!t || !rt.file) return [0, -1];
  const start = Math.floor(rt.file.offset / t.pieceLength);
  const end = Math.floor((rt.file.offset + rt.file.length - 1) / t.pieceLength);
  return [start, Math.min(end, t.pieces.length - 1)];
}

function indexPieces(rt) {
  const t = rt.torrent;
  if (!t || !rt.file) return [];
  const [start, end] = filePieceRange(rt);
  if (end < start) return [];
  const pinCount = t.pieceLength <= 512 * 1024 ? 4 : t.pieceLength <= 2 * 1024 * 1024 ? 2 : 1;
  const out = new Set();
  for (let i = start; i <= Math.min(end, start + pinCount - 1); i++) out.add(i);
  for (let i = Math.max(start, end - pinCount + 1); i <= end; i++) out.add(i);
  return [...out];
}

function piecesForTimeRange(rt, startSec, endSec, padSec = 2, padFraction = 0.02) {
  const t = rt.torrent;
  if (!t || !rt.file) return [];
  const [startPiece, endPiece] = filePieceRange(rt);
  if (endPiece < startPiece) return [];
  if (!rt.duration) {
    if (startSec <= 0) {
      const out = [];
      for (let i = startPiece; i <= Math.min(endPiece, startPiece + 8); i++) out.push(i);
      return out;
    }
    return indexPieces(rt);
  }
  const fileLen = rt.file.length || 1;
  const s = Math.max(0, ((Math.max(0, startSec - padSec) / rt.duration) * fileLen) - fileLen * padFraction);
  const e = Math.min(fileLen, ((Math.min(rt.duration, endSec + padSec) / rt.duration) * fileLen) + fileLen * padFraction);
  const first = Math.max(startPiece, Math.floor((rt.file.offset + s) / t.pieceLength));
  const last = Math.min(endPiece, Math.floor((rt.file.offset + Math.max(s, e - 1)) / t.pieceLength));
  const out = [];
  for (let i = first; i <= last; i++) out.push(i);
  return out;
}

function updateProtectedWindow(rt, centerSeg = rt.currentSeg) {
  if (!rt || rt.destroyed) return;
  const protectedPieces = new Set(indexPieces(rt));
  const startSec = Math.max(0, (centerSeg - KEEP_BEHIND_SEGMENTS) * SEG_TIME);
  const endSec = (centerSeg + KEEP_AHEAD_SEGMENTS + 1) * SEG_TIME;
  for (const p of piecesForTimeRange(rt, startSec, endSec, 2, 0.02)) protectedPieces.add(p);
  if (rt.activeGenerationPieces) for (const p of rt.activeGenerationPieces) protectedPieces.add(p);
  rt.protectedPieces = protectedPieces;
  if (rt.chunkStore) {
    try { rt.chunkStore.evictUnprotected(); } catch (_) {}
  }
}

function pruneSegments(rt) {
  if (!rt || rt.destroyed) return;
  let names = [];
  try { names = fs.readdirSync(rt.segDir); } catch (_) { return; }
  const parsed = [];
  let total = 0;
  for (const name of names) {
    const m = name.match(/^seg(\d{5})\.ts$/);
    if (!m) continue;
    const p = path.join(rt.segDir, name);
    let size = 0;
    try { size = fs.statSync(p).size; } catch (_) { continue; }
    parsed.push({ name, idx: Number(m[1]), path: p, size });
    total += size;
  }
  parsed.sort((a, b) => a.idx - b.idx);
  const keepMin = Math.max(0, rt.currentSeg - KEEP_BEHIND_SEGMENTS);
  const keepMax = rt.currentSeg + KEEP_AHEAD_SEGMENTS;
  const isActive = (idx) => rt.jobs.has(idx) || (rt.runningJob && rt.runningJob.idx === idx);
  for (const f of parsed) {
    const outside = f.idx < keepMin || f.idx > keepMax;
    if (!isActive(f.idx) && outside) {
      try { fs.unlinkSync(f.path); total -= f.size; } catch (_) {}
    }
  }
  if (total > MAX_SEGMENT_BYTES) {
    const deletable = parsed
      .filter((f) => !isActive(f.idx))
      .sort((a, b) => Math.abs(b.idx - rt.currentSeg) - Math.abs(a.idx - rt.currentSeg));
    for (const f of deletable) {
      if (total <= MAX_SEGMENT_BYTES) break;
      if (f.idx >= rt.currentSeg - 1 && f.idx <= rt.currentSeg + 4) continue;
      try { fs.unlinkSync(f.path); total -= f.size; } catch (_) {}
    }
  }
}

function cancelledError() {
  const e = new Error("generation cancelled");
  e.code = "STREAM_CANCELLED";
  return e;
}

// Drop generation work that is genuinely far from the playhead so it cannot
// hold encode slots the current window needs. Jobs requested by an actual HTTP
// segment fetch are exempt: cancelling those makes the request fail, the player
// retry, and the retry cancel itself again — an infinite 503 loop that looks
// like a frozen picture. Only speculative prefetch work is droppable.
function cancelOutOfWindowJobs(rt, centerSeg, maxDist = 4) {
  if (!rt) return;
  for (const [idx, job] of [...rt.jobs.entries()]) {
    if (job.demanded) continue;
    if (Math.abs(idx - centerSeg) > maxDist) {
      rt.jobs.delete(idx);
      job.reject(cancelledError());
    }
  }
  if (rt.runningJob && !rt.runningJob.demanded && Math.abs(rt.runningJob.idx - centerSeg) > maxDist && rt.activeFfmpeg) {
    rt.cancelledGenerationIdx = rt.runningJob.idx;
    try { rt.activeFfmpeg.kill("SIGKILL"); } catch (_) {}
  }
}

function segmentInfo(rt, idx) {
  const p = segmentPath(rt, idx);
  try {
    const st = fs.statSync(p);
    if (st.size > 0) return { index: idx, path: p, size: st.size, duration: rt.segmentDurations.get(idx) || null };
  } catch (_) {}
  return null;
}

async function schedulePrefetch(db, rt) {
  if (!rt || rt.destroyed || rt.status === "error") return;
  const ahead = rt.paused ? 1 : PREFETCH_AHEAD_SEGMENTS;
  const maxIdx = rt.segmentCount > 0 ? rt.segmentCount - 1 : rt.currentSeg + ahead;
  const target = Math.min(maxIdx, rt.currentSeg + ahead);
  for (let i = Math.max(0, rt.currentSeg); i <= target; i++) {
    if (!segmentInfo(rt, i)) scheduleSegment(db, rt, i, true).catch(() => {});
  }
}

async function scheduleSegment(db, rt, idx, prefetch = false) {
  const existingFile = segmentInfo(rt, idx);
  if (existingFile) return Promise.resolve(existingFile);
  if (rt.jobs.has(idx)) return rt.jobs.get(idx).promise;
  let resolveJob;
  let rejectJob;
  const promise = new Promise((resolve, reject) => { resolveJob = resolve; rejectJob = reject; });
  promise.catch(() => {});
  const job = { idx, prefetch, demanded: !prefetch, started: false, resolve: resolveJob, reject: rejectJob, promise };
  rt.jobs.set(idx, job);
  await processQueue(db, rt);
  return promise;
}

async function waitForGenerationSlot(rt) {
  while (activeGenerations >= MAX_ENCODES) {
    if (rt.destroyed) throw cancelledError();
    await delay(200);
  }
  activeGenerations += 1;
}
function releaseGenerationSlot() { activeGenerations = Math.max(0, activeGenerations - 1); }

async function processQueue(db, rt) {
  if (!rt || rt.processing || rt.destroyed) return;
  rt.processing = true;
  try {
    while (!rt.destroyed && rt.status !== "error") {
      // Jobs stay in rt.jobs while they run so a repeated request for the same
      // segment (client retry, or duplicate range request) de-dupes onto the
      // in-flight promise instead of spawning a second ffmpeg that clobbers
      // the shared temp path.
      const pending = [...rt.jobs.values()].filter((j) => !j.started);
      if (!pending.length) break;
      pending.sort((a, b) => {
        const da = Math.abs(a.idx - rt.currentSeg);
        const db2 = Math.abs(b.idx - rt.currentSeg);
        return da - db2 || a.idx - b.idx;
      });
      const job = pending[0];
      job.started = true;
      rt.runningJob = job;
      let acquired = false;
      try {
        const existing = segmentInfo(rt, job.idx);
        if (existing) {
          job.resolve(existing);
          continue;
        }
        await waitForGenerationSlot(rt);
        acquired = true;
        const info = await generateSegment(db, rt, job.idx);
        job.resolve(info);
        await schedulePrefetch(db, rt);
      } catch (e) {
        job.reject(e);
        // A segment that keeps failing to encode (source stalled, dead peers
        // at that offset) would otherwise be retried forever, leaving the
        // player buffering indefinitely. After a few genuine failures, fail
        // the stream so the UI can tell the user to pick another server.
        if (e && e.code === "SEGMENT_FAILED" && rt.status !== "error") {
          console.error(`segment ${job.idx} for ${rt.id} failed: ${String(e.message).slice(0, 300)}`);
          if (!rt.segmentFailures) rt.segmentFailures = new Map();
          const n = (rt.segmentFailures.get(job.idx) || 0) + 1;
          rt.segmentFailures.set(job.idx, n);
          if (n >= 2) await failStream(db, rt, "source stalled, try another server");
        }
      } finally {
        if (acquired) releaseGenerationSlot();
        rt.jobs.delete(job.idx);
        if (rt.runningJob === job) rt.runningJob = null;
      }
    }
  } finally {
    rt.processing = false;
  }
  // A job enqueued just as the queue drained would otherwise sit unstarted.
  if (!rt.destroyed && rt.status !== "error" && [...rt.jobs.values()].some((j) => !j.started)) {
    processQueue(db, rt).catch(() => {});
  }
}

// Encode one segment. A wall-clock timeout alone cannot tell a slow-but-live
// torrent from a dead one, so this watches the work directory: while ffmpeg
// keeps writing output it may run for a long time, but if nothing grows for
// `stallMs` (or ffmpeg prints nothing to stderr either) the source is stuck
// and we kill it rather than hang the request for minutes.
function runFfmpegSegment(rt, idx, args, opts = {}) {
  const workDir = opts.workDir || null;
  const stallMs = opts.stallMs || 45000;
  const maxMs = opts.maxMs || 300000;
  return new Promise((resolve, reject) => {
    const child = spawn(config.paths.ffmpeg, args, { stdio: ["ignore", "pipe", "pipe"] });
    rt.activeFfmpeg = child;
    let stderr = "";
    let killed = false;
    let lastSize = -1;
    let lastActivity = Date.now();
    const startedAt = Date.now();
    const kill = () => { if (!killed) { killed = true; try { child.kill("SIGKILL"); } catch (_) {} } };
    const maxTimer = setTimeout(kill, maxMs);
    const monitor = workDir ? setInterval(() => {
      let size = 0;
      try {
        for (const f of fs.readdirSync(workDir)) {
          try { size += fs.statSync(path.join(workDir, f)).size; } catch (_) {}
        }
      } catch (_) {}
      if (size > lastSize) { lastSize = size; lastActivity = Date.now(); }
      else {
        // Cold stall: ffmpeg has written essentially nothing yet because the
        // source pieces are not arriving. Fail fast (20s) instead of holding
        // the segment request (and the player) for the full stall window.
        const coldStall = lastSize <= 65536 && Date.now() - startedAt > 20000;
        if (coldStall || Date.now() - lastActivity > stallMs) kill();
      }
    }, 5000) : null;
    const onErr = (e) => {
      clearTimeout(maxTimer);
      if (monitor) clearInterval(monitor);
      if (rt.activeFfmpeg === child) rt.activeFfmpeg = null;
      reject(e);
    };
    child.stderr.on("data", (d) => {
      stderr = (stderr + d.toString()).slice(-4000);
      // Any ffmpeg chatter still means the process is doing work.
      if (d.length) lastActivity = Date.now();
    });
    child.on("error", onErr);
    child.on("close", (code) => {
      clearTimeout(maxTimer);
      if (monitor) clearInterval(monitor);
      if (rt.activeFfmpeg === child) rt.activeFfmpeg = null;
      if (rt.cancelledGenerationIdx === idx) {
        reject(cancelledError());
      } else if (code === 0) {
        resolve({ code, stderr });
      } else {
        const err = new Error(`ffmpeg exited ${code}: ${stderr.slice(-500)}`);
        err.code = "SEGMENT_FAILED";
        err.stalled = killed;
        reject(err);
      }
    });
  });
}

function beginGenerationWindow(rt, idx) {
  const startSec = idx * SEG_TIME;
  const endSec = startSec + SEG_TIME;
  rt.activeGenerationIdx = idx;
  rt.activeGenerationPieces = new Set([
    ...indexPieces(rt),
    ...piecesForTimeRange(rt, startSec, endSec, 3, 0.03),
  ]);
  updateProtectedWindow(rt, rt.currentSeg);
}
function endGenerationWindow(rt, idx) {
  if (rt.activeGenerationIdx === idx) {
    rt.activeGenerationIdx = null;
    rt.activeGenerationPieces = null;
  }
  updateProtectedWindow(rt, rt.currentSeg);
}

function playlistDurationSum(text) {
  let total = 0;
  for (const line of String(text || "").split(/\r?\n/)) {
    if (line.startsWith("#EXTINF:")) {
      const n = parseFloat(line.slice(8));
      if (Number.isFinite(n)) total += n;
    }
  }
  return total;
}

async function generateSegment(db, rt, idx) {
  const existing = segmentInfo(rt, idx);
  if (existing) return existing;
  if (rt.destroyed) throw cancelledError();
  if (!rt.sourceUrl) {
    const e = new Error("source not ready");
    e.status = 503;
    throw e;
  }
  const startSec = idx * SEG_TIME;
  let segDur = SEG_TIME;
  if (rt.duration > 0) {
    segDur = Math.min(SEG_TIME, rt.duration - startSec);
    if (segDur <= 0) {
      const e = new Error("segment out of range");
      e.status = 404;
      throw e;
    }
  }
  beginGenerationWindow(rt, idx);
  const workDir = path.join(rt.dir, `gen-${idx}-${process.pid}-${Date.now()}`);
  const finalPath = segmentPath(rt, idx);
  const tmpFinal = `${finalPath}.tmp-${process.pid}-${idx}`;
  try {
    fs.mkdirSync(workDir, { recursive: true, mode: 0o700 });
    const playlistTmp = path.join(workDir, "playlist.m3u8");
    const segPattern = path.join(workDir, "seg%05d.ts");
    const args = [
      "-hide_banner", "-loglevel", "warning",
      "-ss", String(startSec),
      "-i", rt.sourceUrl,
      "-t", String(segDur),
      "-map", "0:v:0", "-map", "0:a:0?",
      "-sn", "-dn",
      "-vf", "scale=min(1024\\,iw):-2", "-r", "30",
      "-force_key_frames", `expr:gte(t,n_forced*${SEG_TIME})`,
      "-c:v", "libx264", "-preset", "ultrafast", "-threads", "2",
      "-crf", "26", "-maxrate", "2000k", "-bufsize", "4000k",
      "-c:a", "aac", "-b:a", "128k", "-ac", "2",
      "-output_ts_offset", String(startSec),
      "-f", "hls", "-hls_time", "6", "-hls_playlist_type", "vod",
      "-hls_flags", "independent_segments",
      "-hls_key_info_file", rt.keyInfo,
      "-hls_segment_filename", segPattern,
      "-start_number", "0", playlistTmp,
    ];
    await runFfmpegSegment(rt, idx, args, { workDir, stallMs: 45000, maxMs: 300000 });
    if (rt.destroyed || rt.cancelledGenerationIdx === idx) throw cancelledError();
    const produced = fs.readdirSync(workDir).filter((x) => x.endsWith(".ts")).sort();
    if (!produced.length) throw new Error("ffmpeg produced no segment");
    if (produced.length === 1) {
      fs.copyFileSync(path.join(workDir, produced[0]), tmpFinal);
    } else {
      const bufs = produced.map((name) => fs.readFileSync(path.join(workDir, name)));
      fs.writeFileSync(tmpFinal, Buffer.concat(bufs), { mode: 0o600 });
    }
    let dur = segDur;
    try {
      const pl = fs.readFileSync(playlistTmp, "utf8");
      const sum = playlistDurationSum(pl);
      if (sum > 0) dur = sum;
    } catch (_) {}
    fs.renameSync(tmpFinal, finalPath);
    rt.segmentDurations.set(idx, dur);
    pruneSegments(rt);
    return segmentInfo(rt, idx) || { index: idx, path: finalPath, duration: dur, size: 0 };
  } catch (e) {
    try { fs.unlinkSync(tmpFinal); } catch (_) {}
    throw e;
  } finally {
    endGenerationWindow(rt, idx);
    try { fs.rmSync(workDir, { recursive: true, force: true }); } catch (_) {}
    if (rt.cancelledGenerationIdx === idx) rt.cancelledGenerationIdx = null;
  }
}

function probeSource(rt) {
  return new Promise((resolve) => {
    if (!rt.sourceUrl) return resolve(0);
    const child = spawn(config.paths.ffprobe, [
      "-hide_banner", "-loglevel", "error",
      "-probesize", "5M", "-analyzeduration", "5M",
      "-show_entries", "format=duration,size,bit_rate:stream=codec_type,codec_name,width,height",
      "-of", "json", rt.sourceUrl,
    ], { stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    const timer = setTimeout(() => {
      try { child.kill("SIGKILL"); } catch (_) {}
      resolve(rt.expectedDuration || 0);
    }, 30000);
    child.stdout.on("data", (d) => { out += d.toString(); });
    child.on("error", () => { clearTimeout(timer); resolve(rt.expectedDuration || 0); });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) return resolve(rt.expectedDuration || 0);
      try {
        const j = JSON.parse(out);
        const d = Number(j.format && j.format.duration);
        resolve(Number.isFinite(d) && d > 0 ? d : (rt.expectedDuration || 0));
      } catch (_) {
        resolve(rt.expectedDuration || 0);
      }
    });
  });
}

async function setDuration(db, rt, duration) {
  const d = finiteNonNegative(duration);
  if (!d) return;
  rt.duration = d;
  rt.segmentCount = Math.max(1, Math.ceil(d / SEG_TIME));
  rt.ready = true;
  if (rt.status !== "error") rt.status = "ready";
  try { await db.prepare("UPDATE stream_sessions SET duration=?, status='active', last_seen=? WHERE id=?").run(d, Date.now(), rt.id); } catch (_) {}
  updateProtectedWindow(rt, rt.currentSeg);
}

async function createStream(
  db,
  { magnet, torrentBuffer, title, userId, itemKey = null, startPosition = 0, durationSec = 0, wantedEpisode = 0, wantedSeason = 0 }
) {
  if (!magnet && !torrentBuffer) throw httpErr(400, "magnet or torrent file required");
  if (magnet && !/^magnet:\?xt=urn:btih:/i.test(String(magnet).trim())) throw httpErr(400, "invalid magnet link");
  if (runtime.size >= MAX_SESSIONS) {
    // Free a slot instead of 429ing a refresh. A page refresh leaves the old
    // stream lingering until the 30s sweep, so two refreshes used to fill
    // every slot and lock the user out. Prefer evicting this user's oldest
    // idle stream, then any stream idle for a while; only a genuinely busy
    // server turns a new stream away.
    const now = Date.now();
    let victim = null;
    for (const other of runtime.values()) {
      if (other.destroyed || other.runningJob || (other.jobs && other.jobs.size > 0)) continue;
      const idleFor = now - (other.lastSeen || 0);
      if (userId && other.userId === userId) {
        if (!victim || (other.lastSeen || 0) < (victim.lastSeen || 0)) victim = other;
      } else if (!victim && idleFor > 15000) {
        victim = other;
      }
    }
    if (victim) await destroyStream(db, victim.id);
    else throw httpErr(429, "server is busy, try again shortly");
  }
  const c = getClient();
  const id = crypto.randomBytes(12).toString("hex");
  const token = crypto.randomBytes(32).toString("base64url");
  const dir = path.join(TMP_ROOT, id);
  const segDir = path.join(dir, "segments");
  fs.mkdirSync(segDir, { recursive: true, mode: 0o700 });
  const keyBin = path.join(dir, "key.bin");
  const ivHex = crypto.randomBytes(16).toString("hex");
  const keyInfo = path.join(dir, "keyinfo.txt");
  fs.writeFileSync(keyBin, crypto.randomBytes(16), { mode: 0o600 });
  fs.writeFileSync(keyInfo, `/api/stream/${id}/hls/key?t=${token}\n${keyBin}\n${ivHex}\n`, { mode: 0o600 });
  const now = Date.now();
  const startPos = finiteNonNegative(startPosition);
  const expectedDuration = finiteNonNegative(durationSec);
  const currentSeg = Math.floor(startPos / SEG_TIME);
  const magnetHash = magnet ? sha256(String(magnet)) : sha256(torrentBuffer || id);
  await db.prepare("INSERT INTO stream_sessions(id,token_hash,user_id,title,magnet_hash,item_key,status,position_seg,position,duration,created_at,last_seen) VALUES(?,?,?,?,?,?,'active',?,?,?,?,?)")
    .run(
    id,
    sha256(token),
    userId || null,
    title || "Custom stream",
    magnetHash,
    itemKey || null,
    currentSeg,
    startPos,
    expectedDuration,
    now,
    now
  );
  const rt = {
    id,
    dir,
    segDir,
    keyInfo,
    ivHex,
    token,
    userId: userId || null,
    torrent: null,
    wantedEpisode: Number(wantedEpisode) || 0,
    wantedSeason: Number(wantedSeason) || 0,
    file: null,
    fileIndex: -1,
    fileName: null,
    localServer: null,
    localPort: 0,
    sourceUrl: "",
    status: "waiting",
    error: null,
    ready: false,
    duration: 0,
    expectedDuration,
    segmentCount: 0,
    segmentDurations: new Map(),
    currentPosition: startPos,
    currentSeg,
    paused: false,
    lastSeen: now,
    createdAt: now,
    jobs: new Map(),
    legacyJobs: new Map(),
    legacyTail: Promise.resolve(),
    runningJob: null,
    processing: false,
    activeFfmpeg: null,
    activeGenerationIdx: null,
    activeGenerationPieces: null,
    cancelledGenerationIdx: null,
    protectedPieces: new Set(),
    chunkStore: null,
    destroyed: false,
    rate: new Map(),
  };
  runtime.set(id, rt);
  const input = torrentBuffer || String(magnet).trim();
  let torrent;
  try {
    torrent = c.add(input, {
      store: BoundedChunkStore,
      storeOpts: {
        maxBytes: SOURCE_CACHE_BYTES,
        getProtected: () => rt.protectedPieces,
        onEvict: (pieceIndex) => resetTorrentPiece(rt, pieceIndex),
        onStore: (store) => { rt.chunkStore = store; },
      },
      storeCacheSlots: 0,
      strategy: "sequential",
      // Extra public trackers on top of the magnet's own: faster peer
      // discovery (metadata is the usual cold-start bottleneck).
      announce: [
        "udp://tracker.opentrackr.org:1337/announce",
        "udp://open.stealth.si:80/announce",
        "udp://tracker.torrent.eu.org:451/announce",
        "udp://tracker.dler.org:6969/announce",
        "udp://open.demonii.com:1337/announce",
        "udp://exodus.desync.com:6969/announce",
        "udp://tracker.openbittorrent.com:80/announce",
        "udp://tracker.leechers-paradise.org:6969/announce",
        "udp://p4p.arenabg.com:1337/announce",
        "udp://tracker.acgnx.se/announce",
      ],
    });
  } catch (e) {
    runtime.delete(id);
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) {}
    throw httpErr(400, "could not start playback");
  }
  rt.torrent = torrent;
  torrent.on("error", safeEventListener(async (e) => {
    if (!rt.destroyed) await failStream(db, rt, e.message);
  }, "Torrent error"));
  const metaTimer = setTimeout(safeEventListener(async () => {
    if (!rt.destroyed && !rt.ready && rt.status === "waiting") {
      await failStream(db, rt, "timed out waiting for peers/metadata");
      await destroyStream(db, id, true);
    }
  }, "Stream metadata timeout"), 60000);

  torrent.on("metadata", safeEventListener(async () => {
    clearTimeout(metaTimer);
    if (rt.destroyed || torrent.destroyed) return;
    try {
      try { torrent.deselect(0, Math.max(0, torrent.pieces.length - 1), false); } catch (_) {}
      // Multi-episode packs: pick the file for the requested episode when
      // the torrent carries one; otherwise fall back to the largest file.
      const file = pickTorrentFile(torrent.files, rt.wantedEpisode, rt.wantedSeason);
      if (!file) {
        await failStream(db, rt, "no playable video file in torrent");
        return;
      }
      rt.file = file;
      rt.fileIndex = torrent.files.indexOf(file);
      rt.fileName = file.name;
      rt.protectedPieces = new Set(indexPieces(rt));
      const server = torrent.createServer();
      rt.localServer = server;
      await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", resolve);
      });
      if (rt.destroyed || torrent.destroyed) return;
      const addr = server.address();
      rt.localPort = addr && addr.port;
      rt.sourceUrl = `http://127.0.0.1:${rt.localPort}/${rt.fileIndex}/${encodeURIComponent(file.path)}`;
      rt.status = "probing";
      updateProtectedWindow(rt, rt.currentSeg);
      // Pull the opening window (index + first segments) at high priority so
      // probing/first playback don't wait on sequential piece arrival.
      try { for (const p of rt.protectedPieces) torrent.select(p, p, true); } catch (_) {}
      const probed = await probeSource(rt);
      if (rt.destroyed || torrent.destroyed) return;
      const dur = probed || expectedDuration || 0;
      if (dur > 0) {
        await setDuration(db, rt, dur);
      } else {
        rt.status = "ready";
        rt.ready = false;
      }
      scheduleSegment(db, rt, rt.currentSeg).catch(() => {});
      await schedulePrefetch(db, rt);
    } catch (e) {
      if (!rt.destroyed) await failStream(db, rt, e.message);
    }
  }, "Torrent metadata"));
  return { id, token, status: rt.status };
}

async function validateToken(db, id, token) {
  if (!id || !token) return null;
  const row = await db.prepare("SELECT * FROM stream_sessions WHERE id=?").get(id);
  if (!row || row.status === "ended") return null;
  if (sha256(token) !== row.token_hash) return null;
  return row;
}

async function heartbeat(db, id, position, duration, segmentIndex, paused) {
  const rt = runtime.get(id);
  const pos = finiteNonNegative(position);
  const dur = finiteNonNegative(duration);
  let seg = Number.isFinite(Number(segmentIndex)) && Number(segmentIndex) >= 0
    ? Math.floor(Number(segmentIndex))
    : Math.floor(pos / SEG_TIME);
  if (rt) {
    rt.lastSeen = Date.now();
    rt.currentPosition = pos;
    rt.currentSeg = rt.segmentCount > 0 ? Math.min(seg, rt.segmentCount - 1) : seg;
    seg = rt.currentSeg;
    if (paused !== undefined) rt.paused = !!paused;
    if (dur > 0 && !rt.duration) await setDuration(db, rt, dur);
    updateProtectedWindow(rt, seg);
    cancelOutOfWindowJobs(rt, seg, rt.paused ? 1 : 4);
    pruneSegments(rt);
    await schedulePrefetch(db, rt);
  }
  try {
    await db.prepare("UPDATE stream_sessions SET position_seg=?, position=?, duration=?, last_seen=? WHERE id=?")
      .run(seg, pos, dur || (rt ? rt.duration : 0), Date.now(), id);
  } catch (_) {}
}

async function seek(db, id, position, paused) {
  const rt = runtime.get(id);
  await heartbeat(
    db,
    id,
    position,
    rt ? rt.duration : 0,
    Math.floor(finiteNonNegative(position) / SEG_TIME),
    paused
  );
}

// Liveness-only keepalive: refreshes the "last seen" clock so the 30s sweep
// does not kill a stream while the tab is backgrounded, but never touches the
// saved position/duration/segment. Position stays accurate because the main
// thread and segment-serving update it; the worker only proves the client is
// still there. This is what keeps backgrounded tabs from stalling.
async function touch(db, id) {
  const now = Date.now();
  const rt = runtime.get(id);
  if (rt && !rt.destroyed) rt.lastSeen = now;
  try {
    await db.prepare("UPDATE stream_sessions SET last_seen=? WHERE id=?").run(now, id);
  } catch (_) {}
}

async function noteSegmentServed(db, id, idx) {
  const rt = runtime.get(id);
  if (!rt || rt.destroyed) return;
  // Serving a segment only proves the client is still watching. It must NOT
  // move the playback window: HLS clients fetch several segments ahead of the
  // playhead, so treating a prefetched segment as the current position shifts
  // the protected/kept range forward, evicts the torrent pieces the active
  // ffmpeg read is streaming from, and the read stalls until it times out.
  // That is the "freezes halfway through and never recovers" bug. The real
  // position comes from heartbeat/seek, which reflect what is on screen.
  await markSeen(db, rt, id);
  rt.lastServedSeg = idx;
  await schedulePrefetch(db, rt);
}

// Refresh both the in-memory and the persisted last_seen. Segment serving and
// generation are proof the client is still there, so they must count toward
// liveness; otherwise the 30s sweep can destroy a stream that is busy encoding
// a slow segment but hasn't sent a heartbeat yet (which looks exactly like a
// freeze mid-playback). Throttled so a burst of segment requests is one write.
async function markSeen(db, rt, id) {
  const now = Date.now();
  rt.lastSeen = now;
  if (rt.lastDbSeen && now - rt.lastDbSeen < 3000) return;
  rt.lastDbSeen = now;
  try { await db.prepare("UPDATE stream_sessions SET last_seen=? WHERE id=?").run(now, id); } catch (_) {}
}

async function ensureSegment(db, id, idx) {
  const rt = runtime.get(id);
  if (!rt || rt.destroyed) {
    const e = new Error("stream not found");
    e.status = 404;
    throw e;
  }
  if (!Number.isInteger(idx) || idx < 0) {
    const e = new Error("invalid segment");
    e.status = 400;
    throw e;
  }
  if (rt.segmentCount > 0 && idx >= rt.segmentCount) {
    const e = new Error("segment out of range");
    e.status = 404;
    throw e;
  }
  if (rt.status === "error") {
    const e = new Error("stream failed");
    e.status = 502;
    throw e;
  }
  await markSeen(db, rt, id);
  // Keep the eviction window centred on the actual playhead (set by
  // heartbeat/seek), not on this request: the browser requests ahead of the
  // playhead while buffering. The segment being generated is protected
  // separately by beginGenerationWindow's activeGenerationPieces.
  updateProtectedWindow(rt, rt.currentSeg);
  cancelOutOfWindowJobs(rt, rt.currentSeg, KEEP_AHEAD_SEGMENTS);
  pruneSegments(rt);
  return await scheduleSegment(db, rt, idx, false);
}

// WSS/MSE consumes MPEG-TS, while the on-disk HLS segments are AES-128-CBC
// encrypted. Decrypt only after the same stream token/Kids Mode checks used by
// the HTTP segment route; the HLS key never leaves the server for WSS clients.
async function readDecryptedSegment(db, id, idx) {
  const info = await ensureSegment(db, id, idx);
  const rt = runtime.get(id);
  if (!rt || rt.destroyed) throw httpErr(404, "stream not found");
  const keyPath = path.join(rt.dir, "key.bin");
  const [key, encrypted] = await Promise.all([
    fs.promises.readFile(keyPath),
    fs.promises.readFile(info.path),
  ]);
  const iv = Buffer.from(rt.ivHex, "hex");
  if (key.length !== 16 || iv.length !== 16) throw httpErr(500, "invalid stream encryption state");
  if (!encrypted.length || encrypted.length > MAX_SEGMENT_BYTES) throw httpErr(502, "invalid encrypted segment size");
  const decipher = crypto.createDecipheriv("aes-128-cbc", key, iv);
  const data = Buffer.concat([decipher.update(encrypted), decipher.final()]);
  await noteSegmentServed(db, id, idx);
  return {
    index: idx,
    duration: info.duration || rt.segmentDurations.get(idx) || SEG_TIME,
    data,
  };
}

function buildPlaylist(db, id, token) {
  const rt = runtime.get(id);
  if (!rt || rt.destroyed) return null;
  const segUrl = (i) => `/api/stream/${id}/seg/${segmentFileName(i)}?t=${encodeURIComponent(token)}`;
  const keyLine = `#EXT-X-KEY:METHOD=AES-128,URI="/api/stream/${id}/hls/key?t=${encodeURIComponent(token)}",IV=0x${rt.ivHex}`;
  const lines = [
    "#EXTM3U",
    "#EXT-X-VERSION:3",
    "#EXT-X-INDEPENDENT-SEGMENTS",
    keyLine,
  ];
  if (rt.duration > 0 && rt.segmentCount > 0) {
    lines.push(`#EXT-X-TARGETDURATION:${SEG_TIME + 1}`, "#EXT-X-MEDIA-SEQUENCE:0", "#EXT-X-PLAYLIST-TYPE:VOD");
    for (let i = 0; i < rt.segmentCount; i++) {
      const nominal = Math.min(SEG_TIME, rt.duration - i * SEG_TIME);
      const dur = rt.segmentDurations.get(i) || nominal;
      lines.push(`#EXTINF:${dur.toFixed(3)},`, segUrl(i));
    }
    lines.push("#EXT-X-ENDLIST");
  } else {
    let names = [];
    try { names = fs.readdirSync(rt.segDir); } catch (_) {}
    const segs = names
      .map((name) => {
        const m = name.match(/^seg(\d{5})\.ts$/);
        return m ? Number(m[1]) : null;
      })
      .filter((x) => x !== null)
      .sort((a, b) => a - b);
    lines.push(`#EXT-X-TARGETDURATION:${SEG_TIME + 1}`, `#EXT-X-MEDIA-SEQUENCE:${segs.length ? segs[0] : 0}`, "#EXT-X-PLAYLIST-TYPE:EVENT");
    for (const i of segs) {
      const dur = rt.segmentDurations.get(i) || SEG_TIME;
      lines.push(`#EXTINF:${Number(dur).toFixed(3)},`, segUrl(i));
    }
  }
  return lines.join("\n") + "\n";
}

function publicStreamError(err) {
  if (!err) return null;
  const s = String(err);
  // Never forward internal details (tools, local paths, torrent mechanics
  // like peers/metadata) to the browser.
  if (/ffmpeg|127\.0\.0\.1|keyinfo|segments\/gen-|\.(mkv|mp4|ts)\b|yts|eztv|nyaa|peer|metadata|torrent/i.test(s)) return "playback failed";
  return s;
}
async function statusOf(db, id) {
  const rt = runtime.get(id);
  const row = await db.prepare("SELECT * FROM stream_sessions WHERE id=?").get(id);
  if (!row) return null;
  // A status poll is the client saying "I am still here"; count it so the
  // sweep never reaps a stream whose tab is open but momentarily buffering.
  if (rt && !rt.destroyed) await markSeen(db, rt, id);
  // Client-safe subset only: playback state, no torrent internals
  // (peer counts, downloaded bytes, cache sizes, file info stay server-side).
  return {
    status: rt ? rt.status : row.status,
    ready: !!(rt && rt.ready),
    error: rt ? publicStreamError(rt.error) : null,
    duration: rt && rt.duration ? rt.duration : (Number(row.duration) || 0),
    segmentTime: SEG_TIME,
    paused: rt ? !!rt.paused : false,
  };
}

async function destroyStream(db, id, keepRow) {
  const rt = runtime.get(id);
  if (rt) {
    rt.destroyed = true;
    for (const job of rt.jobs.values()) job.reject(cancelledError());
    rt.jobs.clear();
    if (rt.activeFfmpeg) {
      rt.cancelledGenerationIdx = rt.activeGenerationIdx;
      try { rt.activeFfmpeg.kill("SIGKILL"); } catch (_) {}
    }
    if (rt.legacyChild) {
      try { rt.legacyChild.kill("SIGKILL"); } catch (_) {}
      rt.legacyChild = null;
    }
    try { if (rt.torrent) rt.torrent.destroy(); } catch (_) {}
    runtime.delete(id);
  }
  try { fs.rmSync(path.join(TMP_ROOT, id), { recursive: true, force: true }); } catch (_) {}
  try { await db.prepare("UPDATE stream_sessions SET status='ended', last_seen=? WHERE id=?").run(Date.now(), id); } catch (_) {}
  if (keepRow === false) {
    try { await db.prepare("DELETE FROM stream_sessions WHERE id=?").run(id); } catch (_) {}
  }
}

async function sweep(db) {
  const cutoff = Date.now() - 30000;
  let rows = [];
  try { rows = await db.prepare("SELECT id FROM stream_sessions WHERE status='active' AND last_seen<?").all(cutoff); } catch (_) {}
  for (const r of rows) {
    const rt = runtime.get(r.id);
    // A stream that is actively encoding a segment, has queued work, or was
    // touched in memory recently is alive even if the persisted last_seen looks
    // stale. Reaping it here is what turned a slow mid-file segment into a
    // permanent freeze. Refresh the clock and keep it.
    if (rt && !rt.destroyed) {
      const busy = rt.jobs.size > 0 || (rt.legacyJobs && rt.legacyJobs.size > 0) || rt.runningJob || (Date.now() - (rt.lastSeen || 0) < 30000);
      if (busy) {
        // Refresh the persisted clock only. Do not touch rt.lastSeen here, or a
        // stream that is merely alive-in-DB would keep re-arming itself forever
        // and never be reaped after the client actually leaves.
        try { await db.prepare("UPDATE stream_sessions SET last_seen=? WHERE id=?").run(Date.now(), r.id); } catch (_) {}
        continue;
      }
    }
    await destroyStream(db, r.id);
  }
  let errRows = [];
  try { errRows = await db.prepare("SELECT id FROM stream_sessions WHERE status='error' AND last_seen<?").all(Date.now() - 600000); } catch (_) {}
  for (const r of errRows) await destroyStream(db, r.id);
}

async function cleanupOrphans(db) {
  fs.mkdirSync(TMP_ROOT, { recursive: true });
  for (const name of fs.readdirSync(TMP_ROOT)) {
    if (!runtime.has(name)) fs.rmSync(path.join(TMP_ROOT, name), { recursive: true, force: true });
  }
  await db.prepare("UPDATE stream_sessions SET status='ended' WHERE status='active'").run();
}

async function shutdown(db) {
  const ids = [...runtime.keys()];
  await Promise.all(ids.map((id) => destroyStream(db, id)));
  await db.prepare("UPDATE stream_sessions SET status='ended', last_seen=? WHERE status='active'").run(Date.now());

  if (client) {
    const torrentClient = client;
    client = null;
    await new Promise((resolve) => torrentClient.destroy(resolve));
  }
}

async function generateLegacyChunk(db, rt, idx) {
  const existing = legacyChunkInfo(rt, idx);
  if (existing) return existing;
  if (rt.destroyed) throw cancelledError();
  if (!rt.sourceUrl) {
    const e = new Error("source not ready");
    e.status = 503;
    throw e;
  }
  const startSec = idx * SEG_TIME;
  let chunkDur = SEG_TIME;
  if (rt.duration > 0) {
    chunkDur = Math.min(SEG_TIME, rt.duration - startSec);
    if (chunkDur <= 0) {
      const e = new Error("chunk out of range");
      e.status = 404;
      throw e;
    }
  }
  beginGenerationWindow(rt, idx);
  const workDir = path.join(rt.dir, `legacy-gen-${idx}-${process.pid}-${Date.now()}`);
  const legacyDir = path.join(rt.dir, "legacy");
  const finalPath = legacyChunkPath(rt, idx);
  try {
    fs.mkdirSync(workDir, { recursive: true, mode: 0o700 });
    fs.mkdirSync(legacyDir, { recursive: true, mode: 0o700 });
    const tmpFinal = path.join(workDir, `part-${String(idx).padStart(5, "0")}.mp4`);
    // Baseline profile + AAC-LC + faststart moov: the combination IE9-11
    // era HTML5 video accepts. Fragmented MP4 (empty_moov/moof boxes) is
    // what made IE report "unsupported video type or invalid file path".
    const args = [
      "-hide_banner", "-loglevel", "warning",
      "-ss", String(startSec),
      "-i", rt.sourceUrl,
      "-t", String(chunkDur),
      "-map", "0:v:0", "-map", "0:a:0?",
      "-sn", "-dn",
      "-vf", "scale=min(854\\,iw):-2,fps=30,format=yuv420p,setfield=prog",
      "-force_key_frames", `expr:gte(t,n_forced*${SEG_TIME})`,
      "-c:v", "libx264", "-preset", "ultrafast", "-threads", "2",
      "-profile:v", "baseline", "-level", "4.0", "-pix_fmt", "yuv420p", "-r", "30",
      "-crf", "26", "-maxrate", "1200k", "-bufsize", "2400k",
      "-c:a", "aac", "-b:a", "96k", "-ac", "2", "-ar", "48000",
      "-avoid_negative_ts", "make_zero",
      "-movflags", "+faststart",
      "-f", "mp4", tmpFinal,
    ];
    await runFfmpegSegment(rt, idx, args, { workDir, stallMs: 45000, maxMs: 180000 });
    if (rt.destroyed || rt.cancelledGenerationIdx === idx) throw cancelledError();
    fs.renameSync(tmpFinal, finalPath);
    pruneLegacyChunks(rt, idx);
    return legacyChunkInfo(rt, idx) || { index: idx, path: finalPath, size: 0, duration: chunkDur };
  } catch (e) {
    throw e;
  } finally {
    endGenerationWindow(rt, idx);
    try { fs.rmSync(workDir, { recursive: true, force: true }); } catch (_) {}
    if (rt.cancelledGenerationIdx === idx) rt.cancelledGenerationIdx = null;
  }
}

async function ensureLegacyChunk(db, id, idx) {
  const rt = runtime.get(id);
  if (!rt || rt.destroyed) {
    const e = new Error("stream not found");
    e.status = 404;
    throw e;
  }
  if (!Number.isInteger(idx) || idx < 0) {
    const e = new Error("invalid chunk");
    e.status = 400;
    throw e;
  }
  if (rt.segmentCount > 0 && idx >= rt.segmentCount) {
    const e = new Error("chunk out of range");
    e.status = 404;
    throw e;
  }
  if (rt.status === "error") {
    const e = new Error("stream failed");
    e.status = 502;
    throw e;
  }
  await markSeen(db, rt, id);
  rt.currentSeg = idx;
  rt.currentPosition = idx * SEG_TIME;
  updateProtectedWindow(rt, idx);
  cancelOutOfWindowJobs(rt, idx, KEEP_AHEAD_SEGMENTS);
  pruneSegments(rt);
  const existing = legacyChunkInfo(rt, idx);
  if (existing) return Promise.resolve(existing);
  if (!rt.legacyJobs) rt.legacyJobs = new Map();
  if (rt.legacyJobs.has(idx)) return rt.legacyJobs.get(idx);
  if (!rt.legacyTail) rt.legacyTail = Promise.resolve();
  // Serialize legacy generation per stream: beginGenerationWindow tracks a
  // single active slice, so parallel chunk encodes would fight over the
  // protected-piece window. Requests arrive sequentially in practice.
  const task = rt.legacyTail.then(async () => {
    if (rt.destroyed) throw cancelledError();
    const done = legacyChunkInfo(rt, idx);
    if (done) return done;
    await waitForGenerationSlot(rt);
    try {
      return await generateLegacyChunk(db, rt, idx);
    } finally {
      releaseGenerationSlot();
    }
  });
  rt.legacyTail = task.catch(() => {});
  rt.legacyJobs.set(idx, task);
  task.catch(() => {}).finally(() => {
    if (rt.legacyJobs.get(idx) === task) rt.legacyJobs.delete(idx);
  });
  return task;
}
function checkRate(id, key) {
  const rt = runtime.get(id);
  if (!rt) return true;
  const now = Date.now();
  const arr = (rt.rate.get(key) || []).filter((t) => now - t < 1000);
  arr.push(now);
  rt.rate.set(key, arr);
  return arr.length <= 20;
}

function setLimits(maxSessions, maxEncodes) {
  const ms = parseInt(maxSessions, 10);
  if (Number.isFinite(ms)) MAX_SESSIONS = Math.min(32, Math.max(1, ms));
  const me = parseInt(maxEncodes, 10);
  if (Number.isFinite(me)) MAX_ENCODES = Math.min(8, Math.max(1, me));
}
module.exports = {
  createStream,
  destroyStream,
  validateToken,
  heartbeat,
  seek,
  touch,
  touchPosition: heartbeat,
  noteSegmentServed,
  ensureSegment,
  readDecryptedSegment,
  buildPlaylist,
  pruneSegments,
  statusOf,
  sweep,
  cleanupOrphans,
  shutdown,
  checkRate,
  setLimits,
  ensureLegacyChunk,
  legacyChunkInfo,
  runtime,
  TMP_ROOT,
  SEG_TIME,
  BoundedChunkStore,
  pickTorrentFile,
  parseFileEpisode,
};