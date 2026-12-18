/* SPDX-License-Identifier: GPL-3.0-or-later */
"use strict";

module.exports = function registerLibraryRoutes(app, context) {
  const { addWatchSeconds, catalog, db, isKidsSafePublicId, kidsModeEnabled, logActivity, optionalAuth, publicItems, reactionTotals, recommendIds, requireAuth, resolvePublicItemKey, streamToken, streams } = context;

app.get("/api/history", requireAuth, (req, res) => {
  let rows = db.prepare("SELECT user_id,item_key,kind,title,poster,progress,duration,updated_at FROM history WHERE user_id=? ORDER BY updated_at DESC LIMIT 100").all(req.user.id);
  if (kidsModeEnabled(req)) rows = rows.filter((r) => isKidsSafePublicId(r.item_key));
  // Prefer the catalogue's current clean title/poster over the snapshot taken
  // when the row was written (older rows can carry raw release names).
  const lookup = db.prepare("SELECT kind,title,poster FROM catalog_cache WHERE public_id=?");
  for (const r of rows) {
    try {
      const c = lookup.get(r.item_key);
      if (c) { r.kind = c.kind || r.kind; r.title = c.title || r.title; r.poster = c.poster ? `/api/image?id=${encodeURIComponent(r.item_key)}` : (r.poster || null); }
    } catch (_) {}
  }
  catalog.enrichHistory(db, rows);
  res.json({ history: rows });
});

app.post("/api/history", requireAuth, (req, res) => {
  const b = req.body || {};
  const itemKey = resolvePublicItemKey(b.itemKey || b.publicId || b.key);
  if (!itemKey) return res.status(400).json({ error: "itemKey required" });
  if (kidsModeEnabled(req) && !isKidsSafePublicId(itemKey)) return res.status(403).json({ error: "Title unavailable in Kids Mode" });
  const progress = Math.max(0, Number(b.progress) || 0);
  const duration = Math.max(0, Number(b.duration) || 0);
  // Ignore nonsensical heartbeats rather than overwriting a good position.
  if (duration > 0 && progress > duration + 5) return res.json({ ok: true, ignored: true });
  const now = Date.now();
  let historyExisted = false;
  try { historyExisted = !!db.prepare("SELECT 1 FROM history WHERE user_id=? AND item_key=?").get(req.user.id, itemKey); } catch (_) {}
  // The source link is deliberately not stored: playback resolves it from the
  // item key. Keeping it here meant every /api/history read returned a working
  // magnet link to the browser (and to anything that could read the reply).
  db.prepare(`INSERT INTO history(user_id,item_key,kind,title,poster,progress,duration,updated_at) VALUES(?,?,?,?,?,?,?,?)
    ON CONFLICT(user_id,item_key) DO UPDATE SET kind=excluded.kind,title=excluded.title,poster=excluded.poster,progress=excluded.progress,duration=excluded.duration,updated_at=excluded.updated_at`)
    .run(req.user.id, itemKey, b.kind || null, b.title || "", b.poster || null, progress, duration, now);
  // Watch-time accrual for the leaderboard. Only counts when the player
  // proves it is actually streaming right now: the heartbeat must carry a
  // valid stream token for a session owned by this user whose server-side
  // keepalive (last_seen, fed by pings/heartbeats/segment serves) is fresh.
  // Custom torrents never reach this route (no item key), so they never
  // count. Delta is clamped to one heartbeat interval's worth.
  const delta = Math.floor(Number(b.watchedDelta) || 0);
  if (delta > 0 && !b.custom) {
    let live = false;
    try {
      const srow = streams.validateToken(db, String(b.streamId || ""), String(b.streamToken || ""));
      live = !!(srow && srow.user_id === req.user.id && now - Number(srow.last_seen || 0) < 25000);
    } catch (_) { live = false; }
    if (live) addWatchSeconds(req.user.id, Math.min(delta, 20));
  }
  if (!historyExisted) logActivity(req.user.id, "watch.start", { itemKey, title: b.title || "" }, req);
  res.json({ ok: true });
});

app.delete("/api/history/:itemKey", requireAuth, (req, res) => {
  db.prepare("DELETE FROM history WHERE user_id=? AND item_key=?").run(req.user.id, req.params.itemKey);
  res.json({ ok: true });
});

app.delete("/api/history", requireAuth, (req, res) => {
  db.prepare("DELETE FROM history WHERE user_id=?").run(req.user.id);
  res.json({ ok: true });
});

app.get("/api/favorites", requireAuth, (req, res) => {
  let rows = db.prepare("SELECT user_id,item_key,kind,title,poster,created_at FROM favorites WHERE user_id=? ORDER BY created_at DESC").all(req.user.id);
  if (kidsModeEnabled(req)) rows = rows.filter((r) => isKidsSafePublicId(r.item_key));
  const lookup = db.prepare("SELECT kind,title,poster FROM catalog_cache WHERE public_id=?");
  for (const r of rows) {
    try {
      const c = lookup.get(r.item_key);
      if (c) { r.kind = c.kind || r.kind; r.title = c.title || r.title; r.poster = c.poster ? `/api/image?id=${encodeURIComponent(r.item_key)}` : (r.poster && String(r.poster).includes("/api/image?") ? r.poster : null); }
    } catch (_) {}
  }
  res.json({ favorites: rows });
});

app.post("/api/favorites", requireAuth, (req, res) => {
  const b = req.body || {};
  const itemKey = resolvePublicItemKey(b.itemKey || b.publicId || b.key);
  if (!itemKey) return res.status(400).json({ error: "itemKey required" });
  if (kidsModeEnabled(req) && !isKidsSafePublicId(itemKey)) return res.status(403).json({ error: "Title unavailable in Kids Mode" });
  db.prepare(`INSERT INTO favorites(user_id,item_key,kind,title,poster,created_at) VALUES(?,?,?,?,?,?)
    ON CONFLICT(user_id,item_key) DO UPDATE SET title=excluded.title,poster=excluded.poster`)
    .run(req.user.id, itemKey, b.kind || null, b.title || "", b.poster || null, Date.now());
  logActivity(req.user.id, "favorite.add", { itemKey, title: b.title || "" }, req);
  res.json({ ok: true });
});

app.delete("/api/favorites/:itemKey", requireAuth, (req, res) => {
  db.prepare("DELETE FROM favorites WHERE user_id=? AND item_key=?").run(req.user.id, req.params.itemKey);
  logActivity(req.user.id, "favorite.remove", { itemKey: req.params.itemKey }, req);
  res.json({ ok: true });
});

app.get("/api/watchlist", requireAuth, (req, res) => {
  let rows = db.prepare("SELECT item_key,kind,title,poster,created_at FROM watchlist WHERE user_id=? ORDER BY created_at DESC").all(req.user.id);
  if (kidsModeEnabled(req)) rows = rows.filter((r) => isKidsSafePublicId(r.item_key));
  res.json({ items: rows });
});

app.post("/api/watchlist", requireAuth, (req, res) => {
  const b = req.body || {};
  const itemKey = resolvePublicItemKey(b.itemKey || b.publicId || b.key);
  if (!itemKey) return res.status(400).json({ error: "itemKey required" });
  const row = db.prepare("SELECT public_id,kind,title,poster FROM catalog_cache WHERE public_id=?").get(itemKey);
  if (!row || (kidsModeEnabled(req) && !isKidsSafePublicId(itemKey))) return res.status(404).json({ error: "Title not found" });
  db.prepare(`INSERT INTO watchlist(user_id,item_key,kind,title,poster,created_at) VALUES(?,?,?,?,?,?)
    ON CONFLICT(user_id,item_key) DO NOTHING`)
    .run(req.user.id, itemKey, b.kind || row.kind || null, b.title || row.title || "", b.poster || (row.poster ? `/api/image?id=${encodeURIComponent(itemKey)}` : null) || null, Date.now());
  logActivity(req.user.id, (b.kind || row.kind) === "anime" ? "plan.add" : "later.add", { itemKey, kind: b.kind || row.kind || "", title: b.title || row.title || "" }, req);
  res.json({ ok: true, planned: true });
});

app.delete("/api/watchlist/:itemKey", requireAuth, (req, res) => {
  let kind = "";
  try { kind = (db.prepare("SELECT kind FROM watchlist WHERE user_id=? AND item_key=?").get(req.user.id, req.params.itemKey) || {}).kind || ""; } catch (_) {}
  db.prepare("DELETE FROM watchlist WHERE user_id=? AND item_key=?").run(req.user.id, req.params.itemKey);
  logActivity(req.user.id, kind === "anime" ? "plan.remove" : "later.remove", { itemKey: req.params.itemKey, kind }, req);
  res.json({ ok: true, planned: false });
});

app.get("/api/reactions", optionalAuth, (req, res) => {
  const itemKey = resolvePublicItemKey(req.query.itemKey || req.query.id || "");
  const mine = {};
  if (req.user) {
    try {
      for (const r of db.prepare("SELECT item_key,value FROM reactions WHERE user_id=?").all(req.user.id)) mine[r.item_key] = r.value;
    } catch (_) {}
  }
  if (!itemKey) return res.json({ mine, totals: {} });
  if (kidsModeEnabled(req) && !isKidsSafePublicId(itemKey)) return res.status(404).json({ error: "Title not found" });
  res.json({ mine, itemKey, totals: reactionTotals(itemKey), you: mine[itemKey] || 0 });
});

app.post("/api/reactions", requireAuth, (req, res) => {
  const b = req.body || {};
  const itemKey = resolvePublicItemKey(b.itemKey || b.publicId || b.key);
  if (!itemKey) return res.status(400).json({ error: "itemKey required" });
  if (kidsModeEnabled(req) && !isKidsSafePublicId(itemKey)) return res.status(403).json({ error: "Title unavailable in Kids Mode" });
  const value = Math.max(-1, Math.min(1, Math.trunc(Number(b.value) || 0)));
  try {
    if (value === 0) db.prepare("DELETE FROM reactions WHERE user_id=? AND item_key=?").run(req.user.id, itemKey);
    else db.prepare(`INSERT INTO reactions(user_id,item_key,kind,value,created_at) VALUES(?,?,?,?,?)
      ON CONFLICT(user_id,item_key) DO UPDATE SET value=excluded.value,kind=excluded.kind`)
      .run(req.user.id, itemKey, b.kind || null, value, Date.now());
  } catch (e) { return res.status(500).json({ error: "could not save reaction" }); }
  logActivity(req.user.id, value > 0 ? "reaction.like" : value < 0 ? "reaction.dislike" : "reaction.clear", { itemKey }, req);
  res.json({ ok: true, value, totals: reactionTotals(itemKey) });
});

app.get("/api/recommendations", optionalAuth, (req, res) => {
  if (!req.user) return res.json({ items: [], personalised: false });
  try {
    const ids = recommendIds(db, req.user.id);
    const items = catalog.cachedByIds(db, ids);
    const visible = kidsModeEnabled(req) ? items.filter((item) => isKidsSafePublicId(item.publicId)) : items;
    res.json({ items: publicItems(visible), personalised: visible.length > 0 });
  } catch (_) { res.json({ items: [], personalised: false }); }
});

app.get("/api/activity", requireAuth, (req, res) => {
  const limit = Math.min(100, Math.max(1, Math.floor(Number(req.query.limit) || 50)));
  const rows = db.prepare("SELECT id,type,title,meta,ip,created_at FROM activity_log WHERE user_id=? ORDER BY created_at DESC, id DESC LIMIT ?").all(req.user.id, limit);
  let activity = rows.map((r) => {
    let meta = {};
    try { meta = JSON.parse(r.meta || "{}"); } catch (_) {}
    return { id: r.id, type: r.type, title: r.title || "", meta, ip: r.ip || "", createdAt: r.created_at };
  });
  if (kidsModeEnabled(req)) activity = activity.filter((a) => {
    if (["party.create", "party.join"].includes(a.type) && !a.meta.itemKey) return false;
    return !a.meta.itemKey || isKidsSafePublicId(a.meta.itemKey);
  });
  res.json({ activity });
});

app.get("/api/leaderboard", optionalAuth, (req, res) => {
  try {
    const rows = db.prepare(`SELECT u.id, u.username, COALESCE(ws.total_seconds,0) AS seconds
      FROM users u LEFT JOIN watch_stats ws ON ws.user_id=u.id
      ORDER BY seconds DESC, u.username COLLATE NOCASE ASC`).all();
    const ranked = rows.map((r, i) => ({ rank: i + 1, userId: r.id, username: r.username, seconds: Number(r.seconds) || 0 }));
    const leaders = ranked.filter((r) => r.seconds > 0).slice(0, 25);
    let you = null;
    if (req.user) {
      const mine = ranked.find((r) => r.userId === req.user.id) || { rank: ranked.length + 1, seconds: 0, username: req.user.username };
      const above = ranked[mine.rank - 2] || null;
      you = {
        rank: mine.rank, seconds: mine.seconds,
        behindUsername: above && above.seconds > mine.seconds ? above.username : null,
        behindSeconds: above ? Math.max(0, above.seconds - mine.seconds) : 0,
      };
      if (!leaders.some((r) => r.userId === req.user.id) && mine.seconds > 0) leaders.push({ rank: mine.rank, userId: req.user.id, username: req.user.username, seconds: mine.seconds });
    }
    res.json({ leaders, you });
  } catch (_) { res.json({ leaders: [], you: null }); }
});
};
