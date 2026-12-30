/* SPDX-License-Identifier: GPL-3.0-or-later */

import os from "node:os";
import { normalizeDiscordInviteUrl } from "../utils/discordInvite.js";

export default function registerAdminRoutes(app, context) {
  const { adminGuards, adminPublicUser, adminSettingsPayload, adminUserRow, applyRuntimeSettings, catalog, db, destroyUserStreams, hashPassword, invalidateAllKidsMode, ipMatchesBlock, isAdminUser, logActivity, normalizePartyCode, parseCookies, partyEnd, partyGet, sessionDays, setSetting, sha256, streams } = context;

app.get("/api/admin/overview", ...adminGuards, async (req, res) => {
  const one = async (sql, ...params) => { try { const r = await db.prepare(sql).get(...params); return r ? Number(r.c) || 0 : 0; } catch (_) { return 0; } };
  const now = Date.now();
  res.json({
    users: await one("SELECT COUNT(*) AS c FROM users"),
    admins: await one("SELECT COUNT(*) AS c FROM users WHERE is_admin=1"),
    banned: await one(
      "SELECT COUNT(*) AS c FROM users WHERE banned_until IS NOT NULL AND banned_until>?",
      now
    ),
    sessions: await one("SELECT COUNT(*) AS c FROM auth_sessions WHERE expires_at>?", now),
    activeStreams: streams.runtime.size,
    ipBlocks: await one("SELECT COUNT(*) AS c FROM ip_blocks"),
    suppressions: await one("SELECT COUNT(*) AS c FROM dmca_suppressions"),
    catalogItems: await one("SELECT COUNT(*) AS c FROM catalog_cache"),
    activity24h: await one(
      "SELECT COUNT(*) AS c FROM activity_log WHERE created_at>?",
      now - 86400000
    ),
    uptimeSec: Math.floor(process.uptime()),
    memoryMb: Math.round(process.memoryUsage().rss / 1048576),
    load1m: Math.round((os.loadavg()[0] || 0) * 100) / 100,
    memFreeMb: Math.round(os.freemem() / 1048576),
    memTotalMb: Math.round(os.totalmem() / 1048576),
  });
});

app.get("/api/admin/users", ...adminGuards, async (req, res) => {
  const q = String(req.query.q || "").trim();
  const limit = Math.min(100, Math.max(1, parseInt(req.query.limit || "50", 10) || 50));
  const offset = Math.max(0, parseInt(req.query.offset || "0", 10) || 0);
  const sel = "SELECT u.*, (SELECT MAX(created_at) FROM activity_log a WHERE a.user_id=u.id) AS last_active, (SELECT COUNT(*) FROM auth_sessions s WHERE s.user_id=u.id AND s.expires_at>?) AS sess FROM users u";
  let rows;
  if (q) {
    const like = `%${q.replace(/[%_]/g, "")}%`;
    rows = await db.prepare(`${sel} WHERE u.username LIKE ? OR u.email LIKE ? ORDER BY u.created_at DESC LIMIT ? OFFSET ?`).all(Date.now(), like, like, limit, offset);
  } else {
    rows = await db.prepare(`${sel} ORDER BY u.created_at DESC LIMIT ? OFFSET ?`).all(Date.now(), limit, offset);
  }
  res.json({
    users: rows.map((r) => ({ ...adminPublicUser(r), lastActive: r.last_active || null, sessions: Number(r.sess) || 0 })),
  });
});

app.get("/api/admin/users/:id", ...adminGuards, async (req, res) => {
  const u = await adminUserRow(req.params.id);
  if (!u) return res.status(404).json({ error: "User not found" });
  const cnt = async (sql, ...p) => { try { const r = await db.prepare(sql).get(...p); return r ? Number(r.c) || 0 : 0; } catch (_) { return 0; } };
  const sessions = await db.prepare("SELECT created_at,expires_at,ip,ua FROM auth_sessions WHERE user_id=? ORDER BY created_at DESC LIMIT 20").all(u.id);
  const activity = await db.prepare("SELECT id,type,title,ip,created_at FROM activity_log WHERE user_id=? ORDER BY created_at DESC LIMIT 20").all(u.id);
  res.json({
    user: adminPublicUser(u),
    stats: {
      history: await cnt("SELECT COUNT(*) AS c FROM history WHERE user_id=?", u.id),
      favorites: await cnt("SELECT COUNT(*) AS c FROM favorites WHERE user_id=?", u.id),
      watchlist: await cnt("SELECT COUNT(*) AS c FROM watchlist WHERE user_id=?", u.id),
      reactions: await cnt("SELECT COUNT(*) AS c FROM reactions WHERE user_id=?", u.id),
      watchSeconds: await cnt("SELECT total_seconds AS c FROM watch_stats WHERE user_id=?", u.id),
    },
    sessions: sessions.map((s) => ({ createdAt: s.created_at, expiresAt: s.expires_at, ip: s.ip || "", ua: s.ua || "" })),
    activity: activity.map((a) => ({ id: a.id, type: a.type, title: a.title || "", ip: a.ip || "", createdAt: a.created_at })),
  });
});

app.post("/api/admin/users/:id/ban", ...adminGuards, async (req, res) => {
  const u = await adminUserRow(req.params.id);
  if (!u) return res.status(404).json({ error: "User not found" });
  if (u.id === req.user.id) return res.status(400).json({ error: "You cannot ban yourself" });
  if (isAdminUser(u)) return res.status(400).json({ error: "Cannot ban an admin" });
  const b = req.body || {};
  const days = parseInt(b.days, 10);
  const until = Number.isFinite(days) && days > 0 ? Date.now() + days * 86400000 : 4102444800000;
  const reason = String(b.reason || "").trim().slice(0, 300);
  await db.prepare("UPDATE users SET banned_until=?, ban_reason=? WHERE id=?").run(until, reason || null, u.id);
  await db.prepare("DELETE FROM auth_sessions WHERE user_id=?").run(u.id);
  await destroyUserStreams(u.id);
  await logActivity(
    req.user.id,
    "admin.banUser",
    { targetId: u.id, username: u.username, days: Number.isFinite(days) && days > 0 ? days : 0 },
    req
  );
  res.json({ user: { ...adminPublicUser(u), bannedUntil: until, banReason: reason, banned: true } });
});

app.post("/api/admin/users/:id/unban", ...adminGuards, async (req, res) => {
  const u = await adminUserRow(req.params.id);
  if (!u) return res.status(404).json({ error: "User not found" });
  await db.prepare("UPDATE users SET banned_until=NULL, ban_reason=NULL WHERE id=?").run(u.id);
  await logActivity(
    req.user.id,
    "admin.unbanUser",
    { targetId: u.id, username: u.username },
    req
  );
  res.json({ user: adminPublicUser({ ...u, banned_until: null, ban_reason: null }) });
});

app.post("/api/admin/users/:id/admin", ...adminGuards, async (req, res) => {
  const u = await adminUserRow(req.params.id);
  if (!u) return res.status(404).json({ error: "User not found" });
  const want = !!(req.body || {}).isAdmin;
  if (u.id === req.user.id && !want) return res.status(400).json({ error: "You cannot remove your own admin access" });
  await db.prepare("UPDATE users SET is_admin=? WHERE id=?").run(want ? 1 : 0, u.id);
  await logActivity(
    req.user.id,
    "admin.setAdmin",
    { targetId: u.id, username: u.username, isAdmin: want },
    req
  );
  res.json({ user: adminPublicUser({ ...u, is_admin: want ? 1 : 0 }) });
});

app.post("/api/admin/users/:id/password", ...adminGuards, async (req, res) => {
  const u = await adminUserRow(req.params.id);
  if (!u) return res.status(404).json({ error: "User not found" });
  if (u.id === req.user.id) return res.status(400).json({ error: "Use account settings to change your own password" });
  const password = String((req.body || {}).password || "");
  if (password.length < 8 || password.length > 200) return res.status(400).json({ error: "Password must be 8+ characters" });
  await db.prepare("UPDATE users SET pass_hash=? WHERE id=?").run(hashPassword(password), u.id);
  await db.prepare("DELETE FROM auth_sessions WHERE user_id=?").run(u.id);
  await logActivity(
    req.user.id,
    "admin.resetPassword",
    { targetId: u.id, username: u.username },
    req
  );
  res.json({ ok: true });
});

app.delete("/api/admin/users/:id", ...adminGuards, async (req, res) => {
  const u = await adminUserRow(req.params.id);
  if (!u) return res.status(404).json({ error: "User not found" });
  if (u.id === req.user.id) return res.status(400).json({ error: "You cannot delete yourself" });
  if (isAdminUser(u)) return res.status(400).json({ error: "Cannot delete an admin account" });
  await destroyUserStreams(u.id);
  // Child rows (sessions, history, favorites, reactions, watchlist,
  // friendships, suggestions, activity, parties) cascade via FK.
  await db.prepare("DELETE FROM users WHERE id=?").run(u.id);
  await logActivity(
    req.user.id,
    "admin.deleteUser",
    { targetId: u.id, username: u.username },
    req
  );
  res.json({ ok: true });
});

app.get("/api/admin/ip-blocks", ...adminGuards, async (req, res) => {
  const rows = await db.prepare("SELECT b.value,b.reason,b.created_by,b.created_at,b.expires_at,u.username AS created_by_name FROM ip_blocks b LEFT JOIN users u ON u.id=b.created_by ORDER BY b.created_at DESC LIMIT 500").all();
  res.json({
    blocks: rows.map((r) => ({ value: r.value, reason: r.reason || "", createdBy: r.created_by_name || "", createdAt: r.created_at, expiresAt: r.expires_at || null })),
  });
});

app.post("/api/admin/ip-blocks", ...adminGuards, async (req, res) => {
  const b = req.body || {};
  const value = String(b.value || "").trim().slice(0, 60);
  const isV4 = /^\d{1,3}(?:\.\d{1,3}){3}(?:\/\d{1,2})?$/.test(value);
  const isV6 = /^[0-9a-fA-F:]+$/.test(value) && value.includes(":");
  if (!isV4 && !isV6) return res.status(400).json({ error: "Invalid IP address or CIDR" });
  // Lockout guard: never block the IP this admin request came from.
  if (ipMatchesBlock(req.ip, value)) return res.status(400).json({ error: "Refusing to block your own current IP" });
  const days = parseInt(b.days, 10);
  const expires = Number.isFinite(days) && days > 0 ? Date.now() + days * 86400000 : null;
  const reason = String(b.reason || "").trim().slice(0, 300);
  await db.prepare("INSERT INTO ip_blocks(value,reason,created_by,created_at,expires_at) VALUES(?,?,?,?,?) ON CONFLICT(value) DO UPDATE SET reason=excluded.reason, created_by=excluded.created_by, created_at=excluded.created_at, expires_at=excluded.expires_at")
    .run(value, reason || null, req.user.id, Date.now(), expires);
  await logActivity(
    req.user.id,
    "admin.ipBlock",
    { value, days: Number.isFinite(days) && days > 0 ? days : 0 },
    req
  );
  res.json({ ok: true, value });
});

app.delete("/api/admin/ip-blocks/:value", ...adminGuards, async (req, res) => {
  const value = String(req.params.value || "");
  await db.prepare("DELETE FROM ip_blocks WHERE value=?").run(value);
  await logActivity(req.user.id, "admin.ipUnblock", { value }, req);
  res.json({ ok: true });
});

app.get("/api/admin/dmca", ...adminGuards, async (req, res) => {
  const rows = await db.prepare("SELECT match_text,note,created_at FROM dmca_suppressions ORDER BY created_at DESC LIMIT 500").all();
  res.json({ suppressions: rows.map((r) => ({ matchText: r.match_text, note: r.note || "", createdAt: r.created_at })) });
});

app.post("/api/admin/dmca", ...adminGuards, async (req, res) => {
  const b = req.body || {};
  const matchText = String(b.matchText || "").trim().slice(0, 200);
  if (!matchText) return res.status(400).json({ error: "Title is required" });
  const note = String(b.note || "").trim().slice(0, 300);
  await db.prepare("INSERT OR IGNORE INTO dmca_suppressions(match_text,note,created_at) VALUES(?,?,?)").run(matchText, note || null, Date.now());
  await logActivity(req.user.id, "admin.suppress", { matchText }, req);
  res.json({ ok: true });
});

app.delete("/api/admin/dmca/:matchText", ...adminGuards, async (req, res) => {
  const matchText = String(req.params.matchText || "");
  await db.prepare("DELETE FROM dmca_suppressions WHERE match_text=?").run(matchText);
  await logActivity(req.user.id, "admin.unsuppress", { matchText }, req);
  res.json({ ok: true });
});

app.get("/api/admin/settings", ...adminGuards, async (req, res) => {
  res.json(await adminSettingsPayload());
});

app.post("/api/admin/settings", ...adminGuards, async (req, res) => {
  const b = req.body || {};
  const discordInviteUrl = "discordInviteUrl" in b ? normalizeDiscordInviteUrl(b.discordInviteUrl) : undefined;
  if (discordInviteUrl === null) return res.status(400).json({ error: "Use a valid HTTPS Discord invite URL (discord.gg/... or discord.com/invite/...). Leave it blank to disable the redirect." });
  if ("maintenance" in b) await setSetting("maintenance", b.maintenance ? "1" : "0");
  if ("registrationsOpen" in b) await setSetting("registrations_open", b.registrationsOpen ? "1" : "0");
  if ("customTorrentsOpen" in b) await setSetting("custom_torrents_open", b.customTorrentsOpen ? "1" : "0");
  if ("trailersOpen" in b) await setSetting("trailers_open", b.trailersOpen ? "1" : "0");
  if ("kidsModeEnforced" in b) await setSetting("kids_mode_enforced", b.kidsModeEnforced ? "1" : "0");
  if ("kidsModeEnforced" in b && invalidateAllKidsMode) invalidateAllKidsMode();
  if ("announcement" in b) await setSetting("announcement", String(b.announcement || "").slice(0, 500));
  if (discordInviteUrl !== undefined) await setSetting("discord_invite_url", discordInviteUrl);
  if ("maxSessions" in b) { const v = parseInt(b.maxSessions, 10); if (Number.isFinite(v)) await setSetting("max_sessions", String(Math.min(16, Math.max(1, v)))); }
  if ("maxEncodes" in b) { const v = parseInt(b.maxEncodes, 10); if (Number.isFinite(v)) await setSetting("max_encodes", String(Math.min(4, Math.max(1, v)))); }
  if ("sessionDays" in b) { const v = parseInt(b.sessionDays, 10); if (Number.isFinite(v)) await setSetting("session_days", String(Math.min(365, Math.max(1, v)))); }
  await applyRuntimeSettings();
  await logActivity(req.user.id, "admin.settings", { keys: Object.keys(b) }, req);
  res.json(await adminSettingsPayload());
});

app.get("/api/admin/streams", ...adminGuards, (req, res) => {
  const list = [...streams.runtime.values()].map((rt) => ({
    id: rt.id,
    title: rt.title || "",
    status: rt.status || "",
    userId: rt.userId || null,
    position: Math.round(Number(rt.currentPosition) || 0),
    duration: Math.round(Number(rt.duration) || 0),
    createdAt: rt.createdAt || 0,
    lastSeen: rt.lastSeen || 0,
  }));
  res.json({ streams: list });
});

app.delete("/api/admin/streams/:id", ...adminGuards, async (req, res) => {
  if (!streams.runtime.has(req.params.id)) return res.status(404).json({ error: "Stream not found" });
  await streams.destroyStream(db, req.params.id);
  await logActivity(req.user.id, "admin.killStream", { streamId: req.params.id }, req);
  res.json({ ok: true });
});

app.get("/api/admin/activity", ...adminGuards, async (req, res) => {
  const limit = Math.min(200, Math.max(1, parseInt(req.query.limit || "100", 10) || 100));
  const rows = await db.prepare("SELECT a.id,a.type,a.title,a.meta,a.ip,a.created_at,u.username FROM activity_log a LEFT JOIN users u ON u.id=a.user_id ORDER BY a.created_at DESC LIMIT ?").all(limit);
  res.json({
    activity: rows.map((r) => {
      let meta = {};
      try { meta = JSON.parse(r.meta || "{}"); } catch (_) {}
      return { id: r.id, type: r.type, title: r.title || "", meta, username: r.username || "", ip: r.ip || "", createdAt: r.created_at };
    }),
  });
});

app.get("/api/admin/sessions", ...adminGuards, async (req, res) => {
  const rows = await db.prepare("SELECT s.token_hash,s.user_id,u.username,s.created_at,s.expires_at,s.ip,s.ua FROM auth_sessions s JOIN users u ON u.id=s.user_id WHERE s.expires_at>? ORDER BY s.created_at DESC LIMIT 200").all(Date.now());
  res.json({
    sessions: rows.map((r) => ({ id: r.token_hash, userId: r.user_id, username: r.username, ip: r.ip || "", ua: r.ua || "", createdAt: r.created_at, expiresAt: r.expires_at })),
  });
});

app.delete("/api/admin/sessions/:id", ...adminGuards, async (req, res) => {
  const id = String(req.params.id || "");
  const cur = parseCookies(req).jetsam_session || "";
  if (cur && sha256(cur) === id) return res.status(400).json({ error: "Use sign out to end your own session" });
  const info = await db.prepare("DELETE FROM auth_sessions WHERE token_hash=?").run(id);
  await logActivity(req.user.id, "admin.revokeSession", { session: id.slice(0, 12) }, req);
  res.json({ ok: true, removed: info.changes || 0 });
});

app.post("/api/admin/users", ...adminGuards, async (req, res) => {
  const b = req.body || {};
  const username = String(b.username || "").trim();
  const email = String(b.email || "").trim().toLowerCase();
  const password = String(b.password || "");
  if (!/^[a-zA-Z0-9_.-]{3,32}$/.test(username)) return res.status(400).json({ error: "Username must be 3-32 chars: letters, numbers, _ . -" });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return res.status(400).json({ error: "Valid email required" });
  if (password.length < 8 || password.length > 200) return res.status(400).json({ error: "Password must be 8+ characters" });
  const exists = await db.prepare("SELECT id FROM users WHERE username=? COLLATE NOCASE OR email=? COLLATE NOCASE").get(username, email);
  if (exists) return res.status(409).json({ error: "Username or email already taken" });
  const info = await db.prepare("INSERT INTO users(username,email,pass_hash,created_at) VALUES(?,?,?,?)").run(username, email, hashPassword(password), Date.now());
  const u = await adminUserRow(info.lastInsertRowid);
  await logActivity(req.user.id, "admin.createUser", { targetId: u.id, username }, req);
  res.status(201).json({ user: adminPublicUser(u) });
});

app.post("/api/admin/users/:id/edit", ...adminGuards, async (req, res) => {
  const u = await adminUserRow(req.params.id);
  if (!u) return res.status(404).json({ error: "User not found" });
  const b = req.body || {};
  const username = b.username != null ? String(b.username).trim() : u.username;
  const email = b.email != null ? String(b.email).trim().toLowerCase() : u.email;
  if (!/^[a-zA-Z0-9_.-]{3,32}$/.test(username)) return res.status(400).json({ error: "Username must be 3-32 chars: letters, numbers, _ . -" });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return res.status(400).json({ error: "Valid email required" });
  const clash = await db.prepare("SELECT id FROM users WHERE (username=? COLLATE NOCASE OR email=? COLLATE NOCASE) AND id<>?").get(username, email, u.id);
  if (clash) return res.status(409).json({ error: "Username or email already taken" });
  await db.prepare("UPDATE users SET username=?, email=? WHERE id=?").run(username, email, u.id);
  await logActivity(req.user.id, "admin.editUser", { targetId: u.id }, req);
  res.json({ user: adminPublicUser(await adminUserRow(u.id)) });
});

app.post("/api/admin/users/:id/logout", ...adminGuards, async (req, res) => {
  const u = await adminUserRow(req.params.id);
  if (!u) return res.status(404).json({ error: "User not found" });
  if (u.id === req.user.id) return res.status(400).json({ error: "Use sign out to end your own session" });
  await db.prepare("DELETE FROM auth_sessions WHERE user_id=?").run(u.id);
  await logActivity(
    req.user.id,
    "admin.forceLogout",
    { targetId: u.id, username: u.username },
    req
  );
  res.json({ ok: true });
});

app.get("/api/admin/users/:id/history", ...adminGuards, async (req, res) => {
  const u = await adminUserRow(req.params.id);
  if (!u) return res.status(404).json({ error: "User not found" });
  const rows = await db.prepare("SELECT item_key,kind,title,progress,duration,updated_at FROM history WHERE user_id=? ORDER BY updated_at DESC LIMIT 50").all(u.id);
  res.json({
    history: rows.map((r) => ({ itemKey: r.item_key, kind: r.kind || "", title: r.title || "", progress: r.progress, duration: r.duration, updatedAt: r.updated_at })),
  });
});

app.get("/api/admin/parties", ...adminGuards, async (req, res) => {
  const rows = await db.prepare("SELECT p.code,p.host_id,u.username AS host_name,p.title,p.kind,p.updated_at,p.created_at,(SELECT COUNT(*) FROM party_participants pp WHERE pp.code=p.code) AS members FROM parties p LEFT JOIN users u ON u.id=p.host_id WHERE p.status='active' ORDER BY p.updated_at DESC LIMIT 200").all();
  res.json({
    parties: rows.map((r) => ({ code: r.code, hostId: r.host_id, host: r.host_name || "", title: r.title || "", kind: r.kind || "", members: Number(r.members) || 0, updatedAt: r.updated_at, createdAt: r.created_at })),
  });
});

app.delete("/api/admin/parties/:code", ...adminGuards, async (req, res) => {
  const raw = String(req.params.code || "");
  const code = typeof normalizePartyCode === "function" ? normalizePartyCode(raw) : raw.trim().toUpperCase();
  if (!(await partyGet(code))) return res.status(404).json({ error: "Party not found" });
  await partyEnd(code);
  await logActivity(req.user.id, "admin.endParty", { code }, req);
  res.json({ ok: true });
});

app.get("/api/admin/catalog", ...adminGuards, async (req, res) => {
  const q = String(req.query.q || "").trim();
  const kind = String(req.query.kind || "").trim();
  const limit = Math.min(100, Math.max(1, parseInt(req.query.limit || "50", 10) || 50));
  const cols = "public_id,key,title,kind,source,year,rating,updated_at";
  let rows;
  if (q) {
    const like = `%${q.replace(/[%_]/g, "")}%`;
    rows = kind
      ? await db.prepare(`SELECT ${cols} FROM catalog_cache WHERE title LIKE ? AND kind=? ORDER BY updated_at DESC LIMIT ?`).all(like, kind, limit)
      : await db.prepare(`SELECT ${cols} FROM catalog_cache WHERE title LIKE ? ORDER BY updated_at DESC LIMIT ?`).all(like, limit);
  } else {
    rows = kind
      ? await db.prepare(`SELECT ${cols} FROM catalog_cache WHERE kind=? ORDER BY updated_at DESC LIMIT ?`).all(kind, limit)
      : await db.prepare(`SELECT ${cols} FROM catalog_cache ORDER BY updated_at DESC LIMIT ?`).all(limit);
  }
  res.json({
    items: rows.map((r) => ({ publicId: r.public_id || "", key: r.key, title: r.title, kind: r.kind, source: r.source, year: r.year, rating: r.rating, updatedAt: r.updated_at })),
  });
});

app.delete("/api/admin/catalog/:id", ...adminGuards, async (req, res) => {
  const id = String(req.params.id || "");
  const info = await db.prepare("DELETE FROM catalog_cache WHERE public_id=? OR key=?").run(id, id);
  if (!info.changes) return res.status(404).json({ error: "Item not found" });
  await logActivity(req.user.id, "admin.deleteCatalogItem", { id }, req);
  res.json({ ok: true });
});
};
