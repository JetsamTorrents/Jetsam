/* SPDX-License-Identifier: GPL-3.0-or-later */

import express from "express";
import customSources, { putCustomSource } from "../services/customSources.js";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { prepareSafeTorrentInput } from "../services/stream/webSeeds.js";
import { createTrailerResolveProvider } from "../services/catalog/providers/trailerResolve.js";

async function defaultFetchJson(url, { timeout = 12000 } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: { accept: "application/json", "user-agent": "Jetsam/1.0" },
    });
    if (!res.ok) return null;
    return await res.json();
  } catch (_) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

const trailerResolve = createTrailerResolveProvider({ fetchJson: defaultFetchJson });
const { resolveTrailerCandidates, downloadDirectTrailer } = trailerResolve;

export default function registerMediaRoutes(app, context) {
  const {
    catalog,
    config,
    db,
    getSetting,
    isKidsSafePublicId,
    isKidsSafeTrailer,
    kidsModeAllowsPublicId,
    kidsModeEnabled,
    kidsModeGuard,
    optionalAuth,
    rateLimit,
    requireAuth,
    requireAdmin,
    requireHttpsForAuth,
    retryAfterSec,
    streamRateKey,
    streams,
    subtitles,
    streamToken,
  } = context;
  const CUSTOM_TTL_MS = 3 * 60 * 60 * 1000;
  const customSweeper = setInterval(() => {
    const now = Date.now();
    for (const [id, c] of customSources) {
      if (now - (c.lastUsed || c.createdAt) > CUSTOM_TTL_MS) customSources.delete(id);
    }
  }, 5 * 60 * 1000);
  if (customSweeper.unref) customSweeper.unref();
  
  function customPut({ magnet, torrentBuffer, webSeeds = [], title, kind, ownerId }) {
    const name = String(title || "").trim();
    return putCustomSource({
      magnet: magnet ? String(magnet).trim() : "",
      torrentBuffer: torrentBuffer && torrentBuffer.length ? torrentBuffer : null,
      webSeeds,
      title: name || "Custom torrent",
      kind: kind || "movie",
      ownerId,
      createdAt: Date.now(),
      lastUsed: Date.now(),
    });
  }
  function customPublic(c) {
    return { id: c.id, title: c.title, kind: c.kind };
  }
  
  app.post("/api/custom", requireAuth, kidsModeGuard, async (req, res) => {
    if (req.kidsModeEnabled) return res.status(403).json({ error: "Custom torrents are unavailable in Kids Mode" });
    if ((await getSetting("custom_torrents_open", "1")) !== "1") return res.status(403).json({ error: "Custom torrents are disabled" });
    if (!(await rateLimit("custom:u" + req.user.id, 12, 60000))) return res.status(429).json({ error: "Too many custom torrents" });
    const magnet = String((req.body || {}).magnet || "").trim();
    try {
      const prepared = await prepareSafeTorrentInput({ magnet });
      const c = customPut({ ...prepared, title: req.body.title, kind: req.body.kind, ownerId: req.user.id });
      res.status(201).json({ source: customPublic(c) });
    } catch (e) { res.status(e.status || 400).json({ error: e.message || "could not accept torrent" }); }
  });
  app.post("/api/custom/torrent", requireAuth, kidsModeGuard, express.raw({ type: "*/*", limit: "10mb" }), async (req, res) => {
    if (req.kidsModeEnabled) return res.status(403).json({ error: "Custom torrents are unavailable in Kids Mode" });
    if ((await getSetting("custom_torrents_open", "1")) !== "1") return res.status(403).json({ error: "Custom torrents are disabled" });
    if (!(await rateLimit("custom:u" + req.user.id, 12, 60000))) return res.status(429).json({ error: "Too many custom torrents" });
    const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (!buf.length) return res.status(400).json({ error: "empty torrent file" });
    try {
      const prepared = await prepareSafeTorrentInput({ torrentBuffer: buf });
      const title = req.query.title ? String(req.query.title).slice(0, 200) : (prepared.name || "Custom torrent");
      const c = customPut({ ...prepared, title, kind: req.query.kind, ownerId: req.user.id });
      res.status(201).json({ source: customPublic(c) });
    } catch (e) { res.status(e.status || 400).json({ error: e.message || "not a torrent file" }); }
  });
  app.get("/api/custom/:id", requireAuth, kidsModeGuard, async (req, res) => {
    if (req.kidsModeEnabled) return res.status(403).json({ error: "Custom torrents are unavailable in Kids Mode" });
    if ((await getSetting("custom_torrents_open", "1")) !== "1") return res.status(403).json({ error: "Custom torrents are disabled" });
    const c = customSources.get(String(req.params.id || ""));
    if (!c) return res.status(404).json({ error: "custom source expired" });
    if (c.ownerId != null && c.ownerId !== req.user.id && !req.user.is_admin) {
      return res.status(403).json({ error: "Not authorized to use this custom source" });
    }
    c.lastUsed = Date.now();
    res.json({ source: customPublic(c) });
  });
  app.delete("/api/custom/:id", requireAuth, (req, res) => {
    const id = String(req.params.id || "");
    const c = customSources.get(id);
    if (!c) return res.status(404).json({ error: "custom source expired" });
    if (c.ownerId != null && c.ownerId !== req.user.id && !req.user.is_admin) {
      return res.status(403).json({ error: "Not authorized to delete this custom source" });
    }
    customSources.delete(id);
    res.json({ ok: true });
  });
  
  // ---------------------------------------------------------------------------
  // Trailers: the browser asks for a YouTube id, the server temporarily
  // downloads that one video (720p max) into a scratch dir and serves it back
  // for playback in our own player. Files expire on a sweep; nothing is kept
  // long-term. This replaces the fragile YouTube iframe embed (Error 153).
  const TRAILER_DIR = config.paths.trailers;
  const trailerJobs = new Map();
  const MAX_TRAILER_JOBS = 200;
  const MAX_ACTIVE_TRAILER_JOBS = 4;
  try { fs.mkdirSync(TRAILER_DIR, { recursive: true }); } catch (_) {}
  function trailerFilePath(id) {
    for (const ext of ["mp4", "webm", "mkv"]) {
      const p = path.join(TRAILER_DIR, `${id}.${ext}`);
      try { if (fs.existsSync(p) && fs.statSync(p).size > 10000) return p; } catch (_) {}
    }
    return null;
  }
  function sweepTrailers() {
    try {
      const now = Date.now();
      for (const f of fs.readdirSync(TRAILER_DIR)) {
        const p = path.join(TRAILER_DIR, f);
        try {
          const st = fs.statSync(p);
          if (now - st.mtimeMs > 2 * 3600000) fs.unlinkSync(p);
        } catch (_) {}
      }
      // Hard size cap: evict oldest files beyond ~3 GiB total.
      const files = fs.readdirSync(TRAILER_DIR)
        .map((f) => { try { const p = path.join(TRAILER_DIR, f); const st = fs.statSync(p); return { p, m: st.mtimeMs, s: st.size }; } catch (_) { return null; } })
        .filter(Boolean).sort((a, b) => a.m - b.m);
      let total = files.reduce((a, f) => a + f.s, 0);
      for (const f of files) {
        if (total <= 3 * 1024 * 1024 * 1024) break;
        try { fs.unlinkSync(f.p); total -= f.s; } catch (_) {}
      }
    } catch (_) {}
  }
  const trailerSweeper = setInterval(sweepTrailers, 10 * 60000);
  if (trailerSweeper.unref) trailerSweeper.unref();
  function startTrailerJob(id, meta = {}) {
    if (trailerJobs.has(id)) return true;
    const activeJobs = [...trailerJobs.values()].filter((job) => job.status === "downloading").length;
    if (activeJobs >= MAX_ACTIVE_TRAILER_JOBS) return false;
    if (trailerJobs.size >= MAX_TRAILER_JOBS) {
      for (const [jobId, job] of trailerJobs) {
        if (job.status !== "downloading") trailerJobs.delete(jobId);
        if (trailerJobs.size < MAX_TRAILER_JOBS) break;
      }
    }
    if (trailerJobs.size >= MAX_TRAILER_JOBS) return false;
    const job = { status: "downloading", startedAt: Date.now(), error: null };
    trailerJobs.set(id, job);

    const finishError = () => {
      job.status = "error"; job.error = "could not load trailer";
      setTimeout(() => { if (trailerJobs.get(id) === job) trailerJobs.delete(id); }, 60000);
    };
    const finishReady = () => {
      job.status = "ready";
      setTimeout(() => { if (trailerJobs.get(id) === job) trailerJobs.delete(id); }, 10 * 60000);
    };

    const tryYtDlp = (youtubeId) => new Promise((resolve) => {
      try {
        const child = spawn(config.paths.ytDlp, [
          "--no-playlist", "--no-warnings", "-q",
          "-f", "bv*[height<=720][ext=mp4]+ba[ext=m4a]/b[ext=mp4][height<=720]/b[height<=720]",
          "--merge-output-format", "mp4",
          "-o", path.join(TRAILER_DIR, `${id}.%(ext)s`),
          `https://www.youtube.com/watch?v=${youtubeId}`,
        ], { stdio: ["ignore", "ignore", "pipe"] });
        const killTimer = setTimeout(() => { try { child.kill("SIGKILL"); } catch (_) {} }, 180000);
        child.on("error", () => { clearTimeout(killTimer); resolve(false); });
        child.on("close", (code) => {
          clearTimeout(killTimer);
          resolve(code === 0 && !!trailerFilePath(id));
        });
      } catch (_) {
        resolve(false);
      }
    });

    (async () => {
      try {
        const { candidates, archive } = await resolveTrailerCandidates({
          title: meta.title,
          year: meta.year,
          imdbId: meta.imdbId,
          tmdbId: meta.tmdbId,
          youtubeId: id,
          kind: meta.kind,
        });
        // Prefer Archive.org direct MP4 when YouTube is bot-blocked from this host.
        if (archive?.downloadUrl) {
          const dest = path.join(TRAILER_DIR, `${id}.mp4`);
          const ok = await downloadDirectTrailer(archive.downloadUrl, dest);
          if (ok && trailerFilePath(id)) return finishReady();
          try { fs.unlinkSync(dest); } catch (_) {}
        }
        for (const c of candidates) {
          const yid = c.youtubeId || id;
          if (await tryYtDlp(yid)) return finishReady();
        }
        finishError();
      } catch (_) {
        finishError();
      }
    })();
    return true;
  }
  app.post("/api/trailer", optionalAuth, kidsModeGuard, async (req, res) => {
    if ((await getSetting("trailers_open", "1")) !== "1") return res.status(403).json({ error: "Trailers are disabled" });
    if (!(await rateLimit("trailer:" + (req.user ? "u" + req.user.id : req.ip), 24, 60000))) { res.setHeader("Retry-After", String(await retryAfterSec("trailer:" + (req.user ? "u" + req.user.id : req.ip), 60000))); return res.status(429).json({ error: "Too many trailer requests" }); }
    const raw = String((req.body || {}).id || (req.body || {}).url || "");
    const m = raw.match(/(?:[?&]v=|youtu\.be\/|embed\/)([A-Za-z0-9_-]{6,20})/) || raw.match(/^([A-Za-z0-9_-]{6,20})$/);
    const id = m ? m[1] : "";
    if (!id) return res.status(400).json({ error: "bad trailer id" });
    const publicId = String((req.body || {}).publicId || "");
    if (req.kidsModeEnabled && !(await isKidsSafeTrailer(publicId, id))) return res.status(403).json({ error: "Trailer unavailable in Kids Mode" });
    if (trailerFilePath(id)) return res.json({ id, status: "ready", url: `/api/trailer/${id}/file${publicId ? `?publicId=${encodeURIComponent(publicId)}` : ""}` });
    let meta = {
      title: String((req.body || {}).title || "").trim() || undefined,
      year: Number((req.body || {}).year) || undefined,
      imdbId: String((req.body || {}).imdbId || "").trim() || undefined,
      tmdbId: Number((req.body || {}).tmdbId) || undefined,
      kind: String((req.body || {}).kind || "movie"),
    };
    if (publicId && catalog?.getItemByPublicId) {
      try {
        const item = await catalog.getItemByPublicId(db, publicId);
        if (item) {
          meta = {
            title: meta.title || item.title,
            year: meta.year || item.year,
            imdbId: meta.imdbId || item.imdbId,
            tmdbId: meta.tmdbId || item.tmdbId,
            kind: item.kind || meta.kind,
          };
        }
      } catch (_) {}
    }
    if (!startTrailerJob(id, meta)) return res.status(503).json({ error: "Trailer service is busy" });
    res.status(202).json({ id, status: "downloading" });
  });
  app.get("/api/trailer/:id/status", kidsModeGuard, async (req, res) => {
    const id = String(req.params.id || "");
    if (!/^[A-Za-z0-9_-]{6,20}$/.test(id)) return res.status(400).json({ error: "bad trailer id" });
    const publicId = String(req.query.publicId || "");
    if (req.kidsModeEnabled && !(await isKidsSafeTrailer(publicId, id))) return res.status(404).json({ error: "Trailer not found" });
    if (trailerFilePath(id)) return res.json({ id, status: "ready", url: `/api/trailer/${id}/file${publicId ? `?publicId=${encodeURIComponent(publicId)}` : ""}` });
    const job = trailerJobs.get(id);
    if (job) return res.json({ id, status: job.status, error: job.error || null });
    return res.json({ id, status: "idle" });
  });
  app.get("/api/trailer/:id/file", kidsModeGuard, async (req, res) => {
    const id = String(req.params.id || "");
    if (!/^[A-Za-z0-9_-]{6,20}$/.test(id)) return res.status(400).json({ error: "bad trailer id" });
    const publicId = String(req.query.publicId || "");
    if (req.kidsModeEnabled && !(await isKidsSafeTrailer(publicId, id))) return res.status(404).end();
    const file = trailerFilePath(id);
    if (!file) return res.status(404).json({ error: "trailer not ready" });
    res.sendFile(file, { headers: { "Cache-Control": "public, max-age=3600" } });
  });
  
  app.post("/api/stream", optionalAuth, kidsModeGuard, async (req, res) => {
    const requestedKey = String((req.body || {}).publicId || (req.body || {}).itemKey || (req.body || {}).key || (req.body || {}).id || "");
    const streamItemKey = requestedKey.includes(":")
      ? (await catalog.resolveKeyToPublicId(db, requestedKey)) || ""
      : requestedKey;
    const customId = String((req.body || {}).customId || "").trim();
    if (customId && !req.user) return res.status(401).json({ error: "Login required" });
    if (customId && (await getSetting("custom_torrents_open", "1")) !== "1") return res.status(403).json({ error: "Custom torrents are disabled" });
    const sk = streamRateKey(req);
    if (req.kidsModeEnabled && (String((req.body || {}).customId || "").trim() || !streamItemKey || !(await isKidsSafePublicId(streamItemKey)))) return res.status(403).json({ error: "This title is not available in Kids Mode" });
    if (!(await rateLimit(sk, 25, 60000))) { res.setHeader("Retry-After", String(await retryAfterSec(sk, 60000))); return res.status(429).json({ error: "Too many stream starts" }); }
    try {
      const startPosition = Math.max(0, Number(req.body.startPosition ?? req.body.position) || 0);
      const durationSec = Math.max(0, Number(req.body.durationSec ?? req.body.duration) || 0);
      // The browser sends an item key and a source id, never a magnet. A custom
      // torrent is addressed by the opaque id the upload returned.
      let magnet = "";
      let torrentBuffer = null;
      let wantedEpisode = 0;
      let wantedSeason = 0;
      let title = String(req.body.title || "").trim();
      let webSeeds = [];
      if (customId) {
        const c = customSources.get(customId);
        if (!c) return res.status(404).json({ error: "custom source expired" });
        if (c.ownerId != null && c.ownerId !== req.user.id && !req.user.is_admin) {
          return res.status(403).json({ error: "Not authorized to use this custom source" });
        }
        c.lastUsed = Date.now();
        magnet = c.magnet || "";
        torrentBuffer = c.torrentBuffer || null;
        webSeeds = c.webSeeds || [];
        if (!title) title = c.title;
      }
      if (!magnet && !torrentBuffer) {
        try {
          const info = await catalog.resolveStreamInfo(db, req.body);
          magnet = info.magnet || "";
          wantedEpisode = info.wantedEpisode || 0;
          wantedSeason = info.wantedSeason || 0;
        } catch (error) {
          if (error && error.status === 409) return res.status(409).json({ error: error.message });
          console.error("Stream source resolution failed:", error && error.message ? error.message : error);
          return res.status(500).json({ error: "Could not resolve the selected source" });
        }
      }
      if (!magnet && !torrentBuffer) return res.status(404).json({ error: "no playable source for this title" });
      const s = await streams.createStream(db, {
        magnet: magnet || undefined,
        torrentBuffer: torrentBuffer || undefined,
        webSeeds,
        title,
        userId: req.user ? req.user.id : null,
        itemKey: streamItemKey || null,
        startPosition,
        durationSec,
        wantedEpisode,
        wantedSeason,
        clientCapabilities: req.body.clientCapabilities,
      });
      res.status(201).json({
        sessionId: s.id,
        token: s.token,
        playlistUrl: `/api/stream/${s.id}/hls/playlist.m3u8?t=${s.token}`,
        statusUrl: `/api/stream/${s.id}/status?t=${s.token}`,
        seekUrl: `/api/stream/${s.id}/seek?t=${s.token}`,
        keepAliveUrl: `/api/stream/${s.id}/ws?t=${s.token}`,
        startPosition,
        segmentTime: streams.SEG_TIME,
      });
    } catch (e) { res.status(e.status || 500).json({ error: e.message }); }
  });
  app.post("/api/stream/torrent", requireAuth, kidsModeGuard, express.raw({ type: "*/*", limit: "5mb" }), async (req, res) => {
    if (req.kidsModeEnabled) return res.status(403).json({ error: "Custom torrents are unavailable in Kids Mode" });
    if ((await getSetting("custom_torrents_open", "1")) !== "1") return res.status(403).json({ error: "Custom torrents are disabled" });
    const sk = streamRateKey(req);
    if (!(await rateLimit(sk, 25, 60000))) { res.setHeader("Retry-After", String(await retryAfterSec(sk, 60000))); return res.status(429).json({ error: "Too many stream starts" }); }
    try {
      const startPosition = Math.max(0, Number(req.query.startPosition) || 0);
      const durationSec = Math.max(0, Number(req.query.durationSec) || 0);
      const s = await streams.createStream(db, {
        torrentBuffer: req.body,
        title: req.query.title || "Uploaded torrent",
        userId: req.user.id,
        startPosition,
        durationSec,
      });
      res.status(201).json({
        sessionId: s.id,
        token: s.token,
        playlistUrl: `/api/stream/${s.id}/hls/playlist.m3u8?t=${s.token}`,
        statusUrl: `/api/stream/${s.id}/status?t=${s.token}`,
        seekUrl: `/api/stream/${s.id}/seek?t=${s.token}`,
        keepAliveUrl: `/api/stream/${s.id}/ws?t=${s.token}`,
        startPosition,
        segmentTime: streams.SEG_TIME,
      });
    } catch (e) { res.status(e.status || 500).json({ error: e.message }); }
  });
  
  async function validateStream(req, res) {
    const row = await streams.validateToken(db, req.params.id, streamToken(req));
    if (!row) { res.status(403).json({ error: "invalid or expired stream token" }); return null; }
    if (await kidsModeEnabled(req) && (!row.item_key || !(await isKidsSafePublicId(row.item_key)))) {
      await streams.destroyStream(db, req.params.id);
      res.status(403).json({ error: "This stream is not available in Kids Mode" });
      return null;
    }
    return row;
  }
  
  app.get("/api/stream/:id/status", async (req, res) => {
    if (!(await validateStream(req, res))) return;
    const st = await streams.statusOf(db, req.params.id);
    if (!st) return res.status(404).json({ error: "stream not found" });
    res.json(st);
  });
  app.post("/api/stream/:id/heartbeat", async (req, res) => {
    if (!(await validateStream(req, res))) return;
    const b = req.body || {};
    // Liveness-only ping from the background keepalive worker: proves the client
    // is still there so the 30s sweep does not kill a backgrounded tab's stream,
    // without regressing the saved position (position/duration stay owned by the
    // main thread and segment-serving).
    if (b.type === "alive") {
      await streams.touch(db, req.params.id);
      return res.json({ ok: true, serverTime: Date.now() });
    }
    const position = Math.max(0, Number(b.position ?? b.positionSeg) || 0);
    const duration = Math.max(0, Number(b.duration) || 0);
    const segmentIndex = b.segmentIndex !== undefined ? Math.max(0, Math.floor(Number(b.segmentIndex) || 0)) : Math.floor(position / streams.SEG_TIME);
    await streams.heartbeat(db, req.params.id, position, duration, segmentIndex, b.paused);
    res.json({ ok: true, serverTime: Date.now() });
  });
  app.post("/api/stream/:id/seek", async (req, res) => {
    if (!(await validateStream(req, res))) return;
    const b = req.body || {};
    const position = Math.max(0, Number(b.position) || 0);
    await streams.seek(db, req.params.id, position, b.paused);
    res.json(await streams.statusOf(db, req.params.id));
  });
  app.get("/api/stream/:id/hls/playlist.m3u8", async (req, res) => {
    if (!(await validateStream(req, res))) return;
    const st = await streams.statusOf(db, req.params.id);
    if (st && st.status === "error") return res.status(503).json({ error: st.error || "stream failed" });
    const playlist = streams.buildPlaylist(db, req.params.id, streamToken(req));
    if (!playlist) return res.status(404).json({ error: "stream not found" });
    res.setHeader("Content-Type", "application/vnd.apple.mpegurl");
    res.send(playlist);
  });
  app.get("/api/stream/:id/hls/key", async (req, res) => {
    if (!(await validateStream(req, res))) return;
    const keyPath = path.join(streams.TMP_ROOT, req.params.id, "key.bin");
    res.setHeader("Content-Type", "application/octet-stream");
    res.sendFile(keyPath, (err) => { if (err && !res.headersSent) res.status(404).json({ error: "key not ready" }); });
  });
  app.get("/api/stream/:id/seg/:name", async (req, res) => {
    if (!(await validateStream(req, res))) return;
    if (!/^seg\d{5}\.ts$/.test(req.params.name)) return res.status(404).json({ error: "no such segment" });
    if (!streams.checkRate(req.params.id, "seg:" + sha256(streamToken(req)))) return res.status(429).json({ error: "rate limited" });
    const seq = parseInt(req.params.name.slice(3, 8), 10);
    let info;
    try {
      info = await streams.ensureSegment(db, req.params.id, seq);
    } catch (e) {
      // Surface the reason: an opaque 503 is indistinguishable from a dead source
      // and makes mid-playback stalls impossible to diagnose from the browser.
      console.error(`seg ${seq} ${req.params.id}: ${e.status || 503} ${e.message}`);
      return res.status(e.status || 503).json({ error: "segment not ready", reason: String(e.message || "").slice(0, 200) });
    }
    res.setHeader("Content-Type", "video/mp2t");
    res.setHeader("Content-Length", info.size);
    res.sendFile(info.path, async err => {
      await streams.noteSegmentServed(db, req.params.id, seq);
      if (err && !res.headersSent) res.status(404).json({ error: "segment not ready" });
    });
  });
  app.delete("/api/stream/:id", async (req, res) => {
    if (!(await validateStream(req, res))) return;
    await streams.destroyStream(db, req.params.id);
    res.json({ ok: true });
  });
  
  // No-JS catalogue for very old browsers (IE, old PlayStation browser, etc.)
  // that cannot run the SPA. Plain HTML, proxied posters, public IDs only.
  // Shared shell for the no-JS pages. Deliberately IE6-era markup: real
  // tables for layout, hex colors only, no flexbox/grid/rgba/webfonts, so
  // IE, old console browsers (PS4/3DS) and text browsers all render it.
  app.get("/api/subtitles/search", kidsModeGuard, async (req, res) => {
    if (req.kidsModeEnabled && !(await kidsModeAllowsPublicId(req, String(req.query.publicId || "")))) return res.status(403).json({ error: "Subtitles unavailable in Kids Mode", results: [] });
    try {
      const results = await subtitles.searchSubtitles({
        title: String(req.query.title || ""),
        imdbId: String(req.query.imdb || ""),
        year: String(req.query.year || ""),
        season: req.query.season ? Number(req.query.season) : null,
        episode: req.query.episode ? Number(req.query.episode) : null,
        language: String(req.query.lang || ""),
        pref: String(req.query.pref || ""),
      });
      res.setHeader("Cache-Control", "private, max-age=300");
      res.json({ results });
    } catch (_) {
      res.status(502).json({ error: "subtitle search unavailable", results: [] });
    }
  });
  app.get("/api/subtitles/:id.vtt", kidsModeGuard, async (req, res) => {
    if (req.kidsModeEnabled && !(await kidsModeAllowsPublicId(req, String(req.query.publicId || "")))) return res.status(404).end();
    try {
      const vtt = await subtitles.getSubtitleVtt(req.params.id);
      res.setHeader("Content-Type", "text/vtt; charset=utf-8");
      res.setHeader("Cache-Control", "private, max-age=3600");
      res.send(vtt);
    } catch (_) {
      res.status(502).json({ error: "subtitle unavailable" });
    }
  });
  
  // ---------------------------------------------------------------------------
  // Admin panel API. Every route requires an admin session over HTTPS.
  // Admin access is controlled by the database-backed users.is_admin flag.
  const adminGuards = [requireHttpsForAuth, requireAuth, requireAdmin];
  
};