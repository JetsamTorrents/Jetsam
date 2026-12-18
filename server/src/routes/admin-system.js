/* SPDX-License-Identifier: GPL-3.0-or-later */
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFile } = require('node:child_process');

module.exports = function registerAdminSystemRoutes(app, {
  adminGuards,
  config,
  db,
  imageDir,
  logActivity,
  subtitles,
  streams,
}) {
  app.post("/api/admin/purge-images", ...adminGuards, async (req, res) => {
    let removed = 0;
    let bytes = 0;
    try {
      for (const name of fs.readdirSync(imageDir)) {
        if (!/\.(bin|ct|jpg)$/.test(name) && !name.includes(".tmp-")) continue;
        const p = path.join(imageDir, name);
        try {
          const st = fs.statSync(p);
          if (st.isFile()) { fs.unlinkSync(p); removed++; bytes += st.size; }
        } catch (_) {}
      }
    } catch (_) {}
    await logActivity(req.user.id, "admin.purgeImages", { removed }, req);
    res.json({ ok: true, removed, bytes });
  });
  app.get("/api/admin/system", ...adminGuards, async (req, res) => {
    let diskFree = null;
    let diskTotal = null;
    try {
      const st = fs.statfsSync(config.paths.storageRoot);
      diskTotal = Number(st.blocks) * Number(st.bsize);
      diskFree = Number(st.bfree) * Number(st.bsize);
    } catch (_) {}
    let imgFiles = 0;
    let imgBytes = 0;
    try {
      for (const n of fs.readdirSync(imageDir)) {
        try {
          const s = fs.statSync(path.join(imageDir, n));
          if (s.isFile()) { imgFiles++; imgBytes += s.size; }
        } catch (_) {}
      }
    } catch (_) {}
    let integrity = "unknown";
    try { integrity = await db.quickCheck(); }
    catch (e) { integrity = String(e.message || "error"); }
    res.json({
      loadAvg: os.loadavg().map((x) => Math.round(x * 100) / 100),
      memTotalMb: Math.round(os.totalmem() / 1048576),
      memFreeMb: Math.round(os.freemem() / 1048576),
      diskFreeBytes: diskFree,
      diskTotalBytes: diskTotal,
      imgcacheFiles: imgFiles,
      imgcacheBytes: imgBytes,
      integrity,
      uptimeSec: Math.floor(process.uptime()),
      nodeVersion: process.version,
    });
  });
  app.post("/api/admin/system/vacuum", ...adminGuards, async (req, res) => {
    try { await db.vacuum(); } catch (e) { return res.status(500).json({ error: "Vacuum failed" }); }
    await logActivity(req.user.id, "admin.vacuum", {}, req);
    res.json({ ok: true });
  });
  app.get("/api/admin/backup", ...adminGuards, async (req, res) => {
    if (db.provider !== "sqlite") return res.status(501).json({ error: "Remote database backups are not configured on this installation" });
    const dbPath = config.paths.database;
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const out = path.join(os.tmpdir(), "jetsam-backup-" + stamp + ".db");
    await logActivity(req.user.id, "admin.backup", {}, req);
    execFile("sqlite3", [dbPath, `.backup ${out}`], (err) => {
      if (err) return res.status(500).json({ error: "Backup failed" });
      res.download(out, `jetsam-backup-${stamp}.db`, () => { try { fs.unlinkSync(out); } catch (_) {} });
    });
  });
  app.get("/api/admin/subtitles-status", ...adminGuards, (req, res) => {
    res.json({
      opensubtitlesKey: !!config.integrations.openSubtitlesApiKey,
      opensubtitlesUser: !!(config.integrations.openSubtitlesUsername && config.integrations.openSubtitlesPassword),
      subdlKey: !!config.integrations.subdlApiKey,
      userAgent: config.integrations.openSubtitlesUserAgent,
    });
  });
  app.post("/api/admin/subtitles-test", ...adminGuards, async (req, res) => {
    const title = String((req.body || {}).title || "Avengers Infinity War").trim().slice(0, 120);
    try {
      const results = await subtitles.searchSubtitles({ title, language: "en", pref: "en" });
      const bySource = {};
      for (const r of results || []) bySource[r.source] = (bySource[r.source] || 0) + 1;
      res.json({
        title,
        total: (results || []).length,
        bySource,
        sample: (results || []).slice(0, 5).map((r) => ({ id: r.id, source: r.source, language: r.language })),
      });
    } catch (e) {
      res.status(500).json({ error: String(e.message || "failed") });
    }
  });
  app.get("/api/admin/stream-errors", ...adminGuards, async (req, res) => {
    const rows = await db.prepare("SELECT id,title,user_id,created_at,last_seen FROM stream_sessions WHERE status='error' ORDER BY created_at DESC LIMIT 50").all();
    res.json({
      errors: rows.map((r) => ({ id: r.id, title: r.title || "", userId: r.user_id, createdAt: r.created_at, lastSeen: r.last_seen })),
    });
  });
  app.post("/api/admin/streams/kill-all", ...adminGuards, async (req, res) => {
    const ids = [...streams.runtime.keys()];
    for (const id of ids) { try { await streams.destroyStream(db, id); } catch (_) {} }
    await logActivity(req.user.id, "admin.killAllStreams", { count: ids.length }, req);
    res.json({ ok: true, killed: ids.length });
  });


};