const express = require("express");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const os = require("os");
const { WebSocketServer } = require("ws");
const { db } = require("./db");
const catalog = require("./catalog");
const streams = require("./streamManager");
const subtitles = require("./subtitles");

const app = express();
app.set("trust proxy", 1);
app.set("etag", false);
app.disable("x-powered-by");
const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || "127.0.0.1";
const SESSION_DAYS = 30;

function sha256(s) { return crypto.createHash("sha256").update(String(s)).digest("hex"); }
function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(pw, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$16384$8$1$${salt.toString("base64")}$${hash.toString("base64")}`;
}
function verifyPassword(pw, stored) {
  try {
    const parts = String(stored).split("$");
    if (parts[0] !== "scrypt") return false;
    const salt = Buffer.from(parts[4], "base64");
    const expect = Buffer.from(parts[5], "base64");
    const got = crypto.scryptSync(pw, salt, expect.length, { N: Number(parts[1]), r: Number(parts[2]), p: Number(parts[3]) });
    return got.length === expect.length && crypto.timingSafeEqual(got, expect);
  } catch (_) { return false; }
}
// --- TOTP two-factor auth (RFC 6238, stdlib only) ---
const B32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
function base32Encode(buf) {
  let bits = 0, value = 0, out = "";
  for (const byte of buf) {
    value = (value << 8) | byte; bits += 8;
    while (bits >= 5) { out += B32_ALPHABET[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += B32_ALPHABET[(value << (5 - bits)) & 31];
  return out;
}
function base32Decode(str) {
  const clean = String(str || "").toUpperCase().replace(/\s+/g, "").replace(/=+$/, "");
  let bits = 0, value = 0;
  const out = [];
  for (const ch of clean) {
    const idx = B32_ALPHABET.indexOf(ch);
    if (idx < 0) throw new Error("bad base32");
    value = (value << 5) | idx; bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 0xff); bits -= 8; }
  }
  return Buffer.from(out);
}
function totpCodeFor(secretB32, counter) {
  const key = base32Decode(secretB32);
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const hash = crypto.createHmac("sha1", key).update(msg).digest();
  const off = hash[19] & 0x0f;
  const code = ((hash[off] & 0x7f) << 24) | ((hash[off + 1] & 0xff) << 16) | ((hash[off + 2] & 0xff) << 8) | (hash[off + 3] & 0xff);
  return String(code % 1000000).padStart(6, "0");
}
function verifyTotp(secretB32, code) {
  const c = String(code || "").replace(/[\s-]/g, "");
  if (!secretB32 || !/^\d{6}$/.test(c)) return false;
  const counter = Math.floor(Date.now() / 30000);
  for (const d of [-1, 0, 1]) if (totpCodeFor(secretB32, counter + d) === c) return true;
  return false;
}
function normalizeRecoveryCode(code) {
  return String(code || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}
function makeRecoveryCodes() {
  const codes = [];
  for (let i = 0; i < 8; i++) {
    const hex = crypto.randomBytes(4).toString("hex").toUpperCase();
    codes.push(hex.slice(0, 4) + "-" + hex.slice(4));
  }
  return codes;
}
function storeRecoveryCodes(userId, codes) {
  db.prepare("DELETE FROM totp_recovery WHERE user_id=?").run(userId);
  const stmt = db.prepare("INSERT INTO totp_recovery(user_id,code_hash,created_at) VALUES(?,?,?)");
  const now = Date.now();
  for (const c of codes) stmt.run(userId, sha256(normalizeRecoveryCode(c)), now);
}
function consumeRecoveryCode(userId, code) {
  const norm = normalizeRecoveryCode(code);
  if (norm.length < 8) return false;
  const hash = sha256(norm);
  const row = db.prepare("SELECT rowid FROM totp_recovery WHERE user_id=? AND code_hash=? AND used_at IS NULL").get(userId, hash);
  if (!row) return false;
  db.prepare("UPDATE totp_recovery SET used_at=? WHERE rowid=?").run(Date.now(), row.rowid);
  return true;
}
// Pending second-factor challenges after correct password, before session.
const loginChallenges = new Map();
function parseCookies(req) {
  const out = {};
  const h = req.headers.cookie || "";
  for (const part of h.split(";")) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
function publicUser(u) { return u ? { id: u.id, username: u.username, email: u.email, createdAt: u.created_at, isAdmin: !!u.is_admin || String(u.username || "").toLowerCase() === "thempguy" } : null; }

// The browser never receives internal catalog keys, upstream source names,
// upstream ids, or upstream poster URLs. It only receives an opaque public
// ID plus /api/image?id=<publicId>; the server resolves everything itself.
function normalizeRating(r) {
  const n = Number(r);
  if (!Number.isFinite(n) || n <= 0) return null;
  // Legacy TV rows stored TVMaze's 0-10 score divided by 10. Values <=1 in
  // the public API are that legacy scale; real catalogue ratings are 0-10.
  const v = n <= 1 ? n * 10 : n;
  return Math.round(v * 10) / 10;
}
function normalizeAgeRating(age, kind) {
  let s = String(age || "").trim();
  if (!s || /^(not rated|unrated|n\/a|none)$/i.test(s)) return null;
  // Some movie sources return TV ratings in the certificate field. Map
  // those to the closest film classification instead of showing TV-14 etc.
  // on a movie card.
  if (kind === "movie" && /^tv-/i.test(s)) {
    const map = { "TV-Y": "G", "TV-Y7": "PG", "TV-PG": "PG", "TV-14": "PG-13", "TV-MA": "R" };
    s = map[s.toUpperCase()] || s;
  }
  return s.length <= 12 ? s : null;
}
function cleanTitle(title) {
  const t = String(title || "").trim();
  // Some upstream TV rails append their own brand to release-style titles.
  // Keep the display title clean; internal catalog rows are unchanged.
  return t.replace(/\s*\[?(?:eztvx\.to|eztv|yts(?:\.(?:am|pw|ag|gg|lt|rs))?|nyaa(?:\.si)?)\]?\s*$/i, "").trim() || t;
}
function cleanMagnet(magnet, title) {
  // Kept for internal builds of display strings only. No route sends a magnet
  // to the client any more.
  const m = String(magnet || "");
  if (!m.startsWith("magnet:?")) return m;
  const parts = m.slice("magnet:?".length).split("&").filter((p) => p && !p.startsWith("dn="));
  parts.push(`dn=${encodeURIComponent(cleanTitle(title) || "Jetsam")}`);
  return `magnet:?${parts.join("&")}`;
}
function publicItem(item, includeMagnets = true) {
  if (!item) return item;
  const publicId = item.publicId || null;
  const title = cleanTitle(item.title || "");
  return {
    publicId,
    kind: item.kind || null,
    title,
    year: item.year || null,
    poster: publicId && item.poster ? `/api/image?id=${encodeURIComponent(publicId)}` : null,
    backdrop: publicId && item.backdrop ? `/api/image?id=${encodeURIComponent(publicId)}&type=backdrop` : null,
    ageRating: normalizeAgeRating(item.ageRating, item.kind),
    format: item.format || null,
    imdbId: /^tt\d{7,10}$/i.test(String(item.imdbId || "")) ? String(item.imdbId) : null,
    trailerUrl: /^https:\/\/(www\.)?youtube\.com\/watch\?v=[A-Za-z0-9_-]{6,20}$/.test(String(item.trailerUrl || "")) ? String(item.trailerUrl) : null,
    season: Number.isFinite(Number(item.season)) && item.season !== null && item.season !== undefined ? Math.floor(Number(item.season)) : null,
    episode: Number.isFinite(Number(item.episode)) && item.episode !== null && item.episode !== undefined ? Math.floor(Number(item.episode)) : null,
    overview: item.overview || "",
    rating: normalizeRating(item.rating),
    genres: item.genres || [],
    runtime: item.runtime ?? null,
    duration: item.duration ?? null,
    episodes: item.episodes || null,
    seasonsCount: item.seasonsCount && Number(item.seasonsCount) > 1 ? Math.floor(Number(item.seasonsCount)) : null,
    episodeList: (item.episodeList || [])
      .map((ep) => ({
        publicId: ep.publicId || null,
        season: ep.season ?? null,
        episode: ep.episode ?? null,
        special: ep.episode == null,
        fileEpisode: ep.fileEpisode != null && Number.isFinite(Number(ep.fileEpisode)) ? Math.floor(Number(ep.fileEpisode)) : null,
        code: ep.code || null,
        label: ep.label || ep.code || null,
        title: cleanTitle(ep.title || ""),
        poster: ep.publicId && ep.poster ? `/api/image?id=${encodeURIComponent(ep.publicId)}` : null,
      }))
      .filter((ep) => ep.publicId),
    nextEpisode: item.nextEpisode && item.nextEpisode.publicId ? {
      publicId: item.nextEpisode.publicId,
      season: item.nextEpisode.season ?? null,
      episode: item.nextEpisode.episode ?? null,
      fileEpisode: item.nextEpisode.fileEpisode != null && Number.isFinite(Number(item.nextEpisode.fileEpisode)) ? Math.floor(Number(item.nextEpisode.fileEpisode)) : null,
      label: item.nextEpisode.label || null,
      title: cleanTitle(item.nextEpisode.title || ""),
    } : null,
    rangeFrom: item.rangeFrom != null && Number.isFinite(Number(item.rangeFrom)) ? Math.floor(Number(item.rangeFrom)) : null,
    rangeTo: item.rangeTo != null && Number.isFinite(Number(item.rangeTo)) ? Math.floor(Number(item.rangeTo)) : null,
    // Only display metadata crosses the wire, ordered best-first server-side
    // (by seed health, which itself never leaves the server). The source id
    // is the index into the server's own magnet list, resolved at play time.
    sources: (item.magnets || [])
      .map((m, i) => (m && m.magnet ? { m, i } : null))
      .filter(Boolean)
      .sort((a, b) => (Number(b.m.seeds) || 0) - (Number(a.m.seeds) || 0))
      .map(({ m, i }) => catalog.sourceEntry(m, i)),
  };
}
function resolvePublicItemKey(value) {
  const v = String(value || "").trim();
  if (!v) return "";
  if (v.includes(":")) {
    try {
      const row = db.prepare("SELECT public_id FROM catalog_cache WHERE key=?").get(v);
      if (row && row.public_id) return row.public_id;
    } catch (_) {}
  }
  return v;
}
function publicItems(list, includeMagnets = false) { return (list || []).map((i) => publicItem(i, includeMagnets)); }

function currentUser(req) {
  const token = parseCookies(req).jetsam_session;
  if (!token) return null;
  const row = db.prepare("SELECT u.* FROM auth_sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>?").get(sha256(token), Date.now());
  if (!row) return null;
  // A banned account's existing sessions stop working immediately.
  if (isBannedUser(row)) return null;
  return row;
}
function isBannedUser(u) { return !!u && u.banned_until != null && Number(u.banned_until) > Date.now(); }
function isAdminUser(u) { return !!u && (!!u.is_admin || String(u.username || "").toLowerCase() === "thempguy"); }
function sessionDays() {
  const d = parseInt(getSetting("session_days", "30"), 10);
  return Number.isFinite(d) ? Math.min(365, Math.max(1, d)) : 30;
}
function applyRuntimeSettings() {
  try {
    const ms = parseInt(getSetting("max_sessions", "4"), 10);
    const me = parseInt(getSetting("max_encodes", "2"), 10);
    if (streams.setLimits) streams.setLimits(ms, me);
  } catch (_) {}
}
function requireAdmin(req, res, next) {
  if (!isAdminUser(req.user)) return res.status(403).json({ error: "Admin required" });
  next();
}
function getSetting(key, fallback) {
  try {
    const r = db.prepare("SELECT value FROM site_settings WHERE key=?").get(key);
    return r ? r.value : fallback;
  } catch (_) { return fallback; }
}
function setSetting(key, value) {
  db.prepare("INSERT INTO site_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(key, String(value ?? ""));
}
function ipMatchesBlock(ip, value) {
  const clean = (s) => String(s || "").replace(/^::ffff:/, "").trim();
  const v = clean(value);
  const ipC = clean(ip);
  if (v === ipC) return true;
  const m = v.match(/^(\d{1,3}(?:\.\d{1,3}){3})\/(\d{1,2})$/);
  if (m && /^\d{1,3}(?:\.\d{1,3}){3}$/.test(ipC)) {
    const bits = parseInt(m[2], 10);
    if (bits < 0 || bits > 32) return false;
    const toInt = (s) => s.split(".").reduce((a, o) => ((a << 8) | parseInt(o, 10)) >>> 0, 0);
    const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
    return (toInt(m[1]) & mask) === (toInt(ipC) & mask);
  }
  return false;
}
function ipBlocked(ip) {
  try {
    const now = Date.now();
    const rows = db.prepare("SELECT value,expires_at FROM ip_blocks").all();
    return rows.some((r) => (r.expires_at == null || Number(r.expires_at) > now) && ipMatchesBlock(ip, r.value));
  } catch (_) { return false; }
}
function setSessionCookie(req, res, token) {
  const secure = req.secure || req.headers["x-forwarded-proto"] === "https" || String(req.headers.host || "").includes("jetsam.of.to");
  res.setHeader("Set-Cookie", `jetsam_session=${encodeURIComponent(token)}; HttpOnly; Path=/; Max-Age=${sessionDays() * 86400}; SameSite=Lax${secure ? "; Secure" : ""}`);
}
function clearSessionCookie(req, res) {
  const secure = req.secure || req.headers["x-forwarded-proto"] === "https";
  res.setHeader("Set-Cookie", `jetsam_session=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax${secure ? "; Secure" : ""}`);
}
function makeSession(req, userId) {
  const token = crypto.randomBytes(32).toString("base64url");
  const now = Date.now();
  db.prepare("INSERT INTO auth_sessions(token_hash,user_id,created_at,expires_at,ip,ua) VALUES(?,?,?,?,?,?)")
    .run(sha256(token), userId, now, now + sessionDays() * 86400000, req.ip || "", String(req.headers["user-agent"] || "").slice(0, 200));
  return token;
}
function requireAuth(req, res, next) { req.user = currentUser(req); if (!req.user) return res.status(401).json({ error: "Login required" }); next(); }
function optionalAuth(req, res, next) { req.user = currentUser(req); next(); }

const rateMap = new Map();
function rateLimit(key, max, windowMs) {
  const now = Date.now();
  const arr = (rateMap.get(key) || []).filter((t) => now - t < windowMs);
  // Rejected attempts are not recorded: counting them would let a client
  // (or a refresh loop) extend its own lockout forever.
  if (arr.length >= max) { rateMap.set(key, arr); return false; }
  arr.push(now);
  rateMap.set(key, arr);
  return true;
}
function retryAfterSec(key, windowMs) {
  const arr = rateMap.get(key) || [];
  if (!arr.length) return 1;
  const oldest = Math.min(...arr);
  return Math.max(1, Math.ceil((oldest + windowMs - Date.now()) / 1000));
}
// Stream starts are limited per account when signed in (refreshing the
// player page recreates streams legitimately), per IP when anonymous.
function streamRateKey(req) { return req.user ? "stream:u" + req.user.id : "stream:" + req.ip; }

app.use((req, res, next) => {
  const origin = req.headers.origin || "";
  const allowed = ["https://jetsam.of.to", "https://api.jetsam.of.to", "http://localhost:5173", "http://127.0.0.1:5173"];
  if (allowed.includes(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Access-Control-Allow-Credentials", "true");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Stream-Token");
    res.setHeader("Access-Control-Allow-Methods", "GET,POST,PATCH,DELETE,OPTIONS");
    res.setHeader("Access-Control-Expose-Headers", "Content-Range, Accept-Ranges, Content-Length");
  }
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});

// Stream status, heartbeats, playlists and segments must never be served
// from an HTTP cache: they are live session state, not static assets.
app.use((req, res, next) => {
  if (req.path.startsWith("/api/stream")) {
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0");
    res.setHeader("Pragma", "no-cache");
    res.setHeader("Expires", "0");
  }
  next();
});
// IP blocks (admin panel): exact IPs and IPv4 CIDRs, optional expiry.
// Health stays reachable for monitoring; everything else is denied.
app.use((req, res, next) => {
  if (req.path === "/api/health") return next();
  if (ipBlocked(req.ip)) return res.status(403).json({ error: "Access denied" });
  next();
});
// Maintenance mode (admin panel): API returns 503 for non-admins. Auth
// endpoints stay reachable so an admin can sign in and turn it off.
app.use((req, res, next) => {
  if (!req.path.startsWith("/api/")) return next();
  if (req.path.startsWith("/api/admin") || req.path.startsWith("/api/auth/") || req.path === "/api/health" || req.path === "/api/site-settings") return next();
  if (getSetting("maintenance", "0") === "1") {
    if (!isAdminUser(currentUser(req))) return res.status(503).json({ error: "Site is under maintenance", maintenance: true });
  }
  next();
});
app.use(express.json({ limit: "2mb" }));

// Block auth writes and me on plain HTTP — only allow HTTPS for account actions.
function isRequestHttps(req) {
  return (req.headers["x-forwarded-proto"] || req.protocol || "http").startsWith("https");
}
function requireHttpsForAuth(req, res, next) {
  if (!isRequestHttps(req)) return res.status(403).json({ error: "Auth requires HTTPS. Please use the secure version." });
  next();
}
// Red banner for the no-JS legacy pages when they are reached over plain HTTP.
function httpBanner(req) {
  if (isRequestHttps(req)) return "";
  return `<div style="background:#b91c1c;color:#fff;padding:12px 16px;border-radius:8px;margin-bottom:18px;font-size:14px;line-height:1.5">
<strong>Unsecure connection.</strong> You are using HTTP, so anyone on your network may be able to see what you watch and your session can be tracked. Login and signup are disabled over HTTP. If your device supports it, use the secure version: <a href="https://jetsam.of.to" style="color:#fff;text-decoration:underline">https://jetsam.of.to</a></div>`;
}

app.get("/api/health", (req, res) => res.json({ ok: true, time: Date.now() }));

// Public site settings for the frontend (announcement banner, maintenance
// notice, registration state). Values are admin-controlled toggles/text.
app.get("/api/site-settings", (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.json({
    maintenance: getSetting("maintenance", "0") === "1",
    registrationsOpen: getSetting("registrations_open", "1") === "1",
    customTorrentsOpen: getSetting("custom_torrents_open", "1") === "1",
    trailersOpen: getSetting("trailers_open", "1") === "1",
    announcement: getSetting("announcement", ""),
  });
});

app.post("/api/auth/register", requireHttpsForAuth, (req, res) => {
  if (getSetting("registrations_open", "1") !== "1") return res.status(403).json({ error: "Registrations are closed" });
  if (!rateLimit("reg:" + req.ip, 10, 60000)) return res.status(429).json({ error: "Too many attempts" });
  const username = String(req.body.username || "").trim();
  const email = String(req.body.email || "").trim().toLowerCase();
  const password = String(req.body.password || "");
  if (!/^[a-zA-Z0-9_.-]{3,32}$/.test(username)) return res.status(400).json({ error: "Username must be 3-32 chars: letters, numbers, _ . -" });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return res.status(400).json({ error: "Valid email required" });
  if (password.length < 8 || password.length > 200) return res.status(400).json({ error: "Password must be 8+ characters" });
  const exists = db.prepare("SELECT id FROM users WHERE username=? COLLATE NOCASE OR email=? COLLATE NOCASE").get(username, email);
  if (exists) return res.status(409).json({ error: "Username or email already taken" });
  const info = db.prepare("INSERT INTO users(username,email,pass_hash,created_at) VALUES(?,?,?,?)").run(username, email, hashPassword(password), Date.now());
  const user = db.prepare("SELECT * FROM users WHERE id=?").get(info.lastInsertRowid);
  setSessionCookie(req, res, makeSession(req, user.id));
  logActivity(user.id, "auth.register", {}, req);
  res.status(201).json({ user: publicUser(user) });
});
app.post("/api/auth/login", requireHttpsForAuth, (req, res) => {
  if (!rateLimit("login:" + req.ip, 30, 60000)) return res.status(429).json({ error: "Too many attempts" });
  const idf = String(req.body.identifier || req.body.email || req.body.username || "").trim().toLowerCase();
  const password = String(req.body.password || "");
  if (!idf || !password) return res.status(400).json({ error: "Email/username and password required" });
  const user = db.prepare("SELECT * FROM users WHERE email=? COLLATE NOCASE OR username=? COLLATE NOCASE").get(idf, idf);
  if (!user || !verifyPassword(password, user.pass_hash)) return res.status(401).json({ error: "Invalid credentials" });
  if (isBannedUser(user)) return res.status(403).json({ error: "This account is suspended", bannedUntil: user.banned_until, banReason: user.ban_reason || "" });
  if (user.totp_enabled && user.totp_secret) {
    const challenge = crypto.randomBytes(32).toString("base64url");
    loginChallenges.set(challenge, { userId: user.id, expiresAt: Date.now() + 10 * 60000, attempts: 0 });
    return res.json({ requires2fa: true, challenge });
  }
  setSessionCookie(req, res, makeSession(req, user.id));
  logActivity(user.id, "auth.login", {}, req);
  res.json({ user: publicUser(user) });
});
app.post("/api/auth/logout", requireHttpsForAuth, (req, res) => {
  const cur = currentUser(req);
  if (cur) logActivity(cur.id, "auth.logout", {}, req);
  const token = parseCookies(req).jetsam_session;
  if (token) db.prepare("DELETE FROM auth_sessions WHERE token_hash=?").run(sha256(token));
  clearSessionCookie(req, res);
  res.json({ ok: true });
});
app.get("/api/auth/me", requireHttpsForAuth, (req, res) => res.json({ user: publicUser(currentUser(req)) }));

// Account settings: sessions, credentials, deletion. All HTTPS-auth-gated.
function currentTokenHash(req) {
  const token = parseCookies(req).jetsam_session;
  return token ? sha256(token) : "";
}
app.get("/api/auth/sessions", requireHttpsForAuth, requireAuth, (req, res) => {
  const mine = currentTokenHash(req);
  const rows = db.prepare("SELECT token_hash,created_at,expires_at,ip,ua FROM auth_sessions WHERE user_id=? AND expires_at>? ORDER BY created_at DESC")
    .all(req.user.id, Date.now());
  res.json({ sessions: rows.map((r) => ({
    id: r.token_hash, createdAt: r.created_at, expiresAt: r.expires_at,
    ip: r.ip || "", ua: r.ua || "", current: r.token_hash === mine,
  })) });
});
app.post("/api/auth/sessions/revoke", requireHttpsForAuth, requireAuth, (req, res) => {
  const id = String((req.body || {}).id || "");
  if (!id || id === currentTokenHash(req)) return res.status(400).json({ error: "Cannot revoke the current session here" });
  const info = db.prepare("DELETE FROM auth_sessions WHERE token_hash=? AND user_id=?").run(id, req.user.id);
  if (!info.changes) return res.status(404).json({ error: "Session not found" });
  logActivity(req.user.id, "auth.sessionRevoke", {}, req);
  res.json({ ok: true });
});
app.post("/api/auth/sessions/revoke-all", requireHttpsForAuth, requireAuth, (req, res) => {
  db.prepare("DELETE FROM auth_sessions WHERE user_id=? AND token_hash<>?").run(req.user.id, currentTokenHash(req));
  logActivity(req.user.id, "auth.sessionsRevokeAll", {}, req);
  res.json({ ok: true });
});
app.post("/api/auth/change-password", requireHttpsForAuth, requireAuth, (req, res) => {
  const b = req.body || {};
  const user = db.prepare("SELECT * FROM users WHERE id=?").get(req.user.id);
  if (!user || !verifyPassword(String(b.currentPassword || ""), user.pass_hash)) {
    return res.status(401).json({ error: "Current password is incorrect" });
  }
  const next = String(b.newPassword || "");
  if (next.length < 8 || next.length > 200) return res.status(400).json({ error: "Password must be 8+ characters" });
  db.prepare("UPDATE users SET pass_hash=? WHERE id=?").run(hashPassword(next), req.user.id);
  db.prepare("DELETE FROM auth_sessions WHERE user_id=? AND token_hash<>?").run(req.user.id, currentTokenHash(req));
  logActivity(req.user.id, "auth.password", {}, req);
  res.json({ ok: true });
});
app.post("/api/auth/change-email", requireHttpsForAuth, requireAuth, (req, res) => {
  const b = req.body || {};
  const email = String(b.email || "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return res.status(400).json({ error: "Valid email required" });
  const user = db.prepare("SELECT * FROM users WHERE id=?").get(req.user.id);
  if (!user || !verifyPassword(String(b.password || ""), user.pass_hash)) {
    return res.status(401).json({ error: "Current password is incorrect" });
  }
  const exists = db.prepare("SELECT id FROM users WHERE email=? COLLATE NOCASE AND id<>?").get(email, req.user.id);
  if (exists) return res.status(409).json({ error: "Email already taken" });
  db.prepare("UPDATE users SET email=? WHERE id=?").run(email, req.user.id);
  logActivity(req.user.id, "auth.email", {}, req);
  res.json({ ok: true, user: publicUser(db.prepare("SELECT * FROM users WHERE id=?").get(req.user.id)) });
});
app.delete("/api/auth/account", requireHttpsForAuth, requireAuth, (req, res) => {
  const user = db.prepare("SELECT * FROM users WHERE id=?").get(req.user.id);
  if (!user || !verifyPassword(String((req.body || {}).password || ""), user.pass_hash)) {
    return res.status(401).json({ error: "Current password is incorrect" });
  }
  db.prepare("DELETE FROM auth_sessions WHERE user_id=?").run(req.user.id);
  db.prepare("DELETE FROM users WHERE id=?").run(req.user.id);
  clearSessionCookie(req, res);
  res.json({ ok: true });
});

// --- Two-factor authentication (TOTP + recovery codes) ---
app.get("/api/auth/2fa/status", requireHttpsForAuth, requireAuth, (req, res) => {
  const user = db.prepare("SELECT totp_enabled FROM users WHERE id=?").get(req.user.id);
  res.json({ enabled: !!(user && user.totp_enabled) });
});
app.post("/api/auth/2fa/setup", requireHttpsForAuth, requireAuth, (req, res) => {
  const user = db.prepare("SELECT * FROM users WHERE id=?").get(req.user.id);
  if (!user) return res.status(404).json({ error: "User not found" });
  if (user.totp_enabled) return res.status(409).json({ error: "2FA already enabled" });
  const secret = base32Encode(crypto.randomBytes(20));
  db.prepare("UPDATE users SET totp_secret=? WHERE id=?").run(secret, req.user.id);
  const otpauth = `otpauth://totp/${encodeURIComponent("Jetsam:" + user.username)}?secret=${secret}&issuer=Jetsam&algorithm=SHA1&digits=6&period=30`;
  res.json({ secret, otpauthUrl: otpauth });
});
app.post("/api/auth/2fa/enable", requireHttpsForAuth, requireAuth, (req, res) => {
  const b = req.body || {};
  const user = db.prepare("SELECT * FROM users WHERE id=?").get(req.user.id);
  if (!user || !verifyPassword(String(b.password || ""), user.pass_hash)) {
    return res.status(401).json({ error: "Current password is incorrect" });
  }
  if (!user.totp_secret) return res.status(400).json({ error: "Run setup first" });
  if (!verifyTotp(user.totp_secret, b.code)) return res.status(401).json({ error: "Invalid code" });
  db.prepare("UPDATE users SET totp_enabled=1 WHERE id=?").run(req.user.id);
  const codes = makeRecoveryCodes();
  storeRecoveryCodes(req.user.id, codes);
  logActivity(req.user.id, "auth.2faEnable", {}, req);
  res.json({ ok: true, recoveryCodes: codes });
});
app.post("/api/auth/2fa/disable", requireHttpsForAuth, requireAuth, (req, res) => {
  const b = req.body || {};
  const user = db.prepare("SELECT * FROM users WHERE id=?").get(req.user.id);
  if (!user || !verifyPassword(String(b.password || ""), user.pass_hash)) {
    return res.status(401).json({ error: "Current password is incorrect" });
  }
  if (user.totp_enabled && user.totp_secret && !verifyTotp(user.totp_secret, b.code) && !consumeRecoveryCode(req.user.id, b.code)) {
    return res.status(401).json({ error: "Invalid code" });
  }
  db.prepare("UPDATE users SET totp_enabled=0, totp_secret=NULL WHERE id=?").run(req.user.id);
  db.prepare("DELETE FROM totp_recovery WHERE user_id=?").run(req.user.id);
  logActivity(req.user.id, "auth.2faDisable", {}, req);
  res.json({ ok: true });
});
app.post("/api/auth/2fa/recovery/regenerate", requireHttpsForAuth, requireAuth, (req, res) => {
  const b = req.body || {};
  const user = db.prepare("SELECT * FROM users WHERE id=?").get(req.user.id);
  if (!user || !user.totp_enabled) return res.status(400).json({ error: "2FA is not enabled" });
  if (!verifyPassword(String(b.password || ""), user.pass_hash)) {
    return res.status(401).json({ error: "Current password is incorrect" });
  }
  const codes = makeRecoveryCodes();
  storeRecoveryCodes(req.user.id, codes);
  res.json({ ok: true, recoveryCodes: codes });
});
app.post("/api/auth/2fa/verify", requireHttpsForAuth, (req, res) => {
  if (!rateLimit("2falogin:" + req.ip, 10, 60000)) return res.status(429).json({ error: "Too many attempts" });
  const b = req.body || {};
  const challenge = String(b.challenge || "");
  const entry = loginChallenges.get(challenge);
  if (!entry || entry.expiresAt < Date.now() || entry.attempts >= 5) {
    loginChallenges.delete(challenge);
    return res.status(401).json({ error: "Code expired, sign in again" });
  }
  const user = db.prepare("SELECT * FROM users WHERE id=?").get(entry.userId);
  if (!user || !user.totp_enabled || !user.totp_secret) {
    loginChallenges.delete(challenge);
    return res.status(401).json({ error: "Code expired, sign in again" });
  }
  entry.attempts++;
  const ok = verifyTotp(user.totp_secret, b.code) || consumeRecoveryCode(user.id, b.code || "");
  if (!ok) return res.status(401).json({ error: "Invalid code" });
  loginChallenges.delete(challenge);
  setSessionCookie(req, res, makeSession(req, user.id));
  logActivity(user.id, "auth.login", { via2fa: true }, req);
  res.json({ user: publicUser(user) });
});
app.post("/api/auth/change-username", requireHttpsForAuth, requireAuth, (req, res) => {
  const b = req.body || {};
  const username = String(b.username || "").trim();
  if (!/^[a-zA-Z0-9_.-]{3,32}$/.test(username)) return res.status(400).json({ error: "Username must be 3-32 chars: letters, numbers, _ . -" });
  const user = db.prepare("SELECT * FROM users WHERE id=?").get(req.user.id);
  if (!user || !verifyPassword(String(b.password || ""), user.pass_hash)) {
    return res.status(401).json({ error: "Current password is incorrect" });
  }
  const exists = db.prepare("SELECT id FROM users WHERE username=? COLLATE NOCASE AND id<>?").get(username, req.user.id);
  if (exists) return res.status(409).json({ error: "Username already taken" });
  db.prepare("UPDATE users SET username=? WHERE id=?").run(username, req.user.id);
  logActivity(req.user.id, "auth.username", {}, req);
  res.json({ ok: true, user: publicUser(db.prepare("SELECT * FROM users WHERE id=?").get(req.user.id)) });
});
app.get("/api/auth/export", requireHttpsForAuth, requireAuth, (req, res) => {
  const user = db.prepare("SELECT id,username,email,created_at FROM users WHERE id=?").get(req.user.id);
  const get = (sql, ...args) => { try { return db.prepare(sql).all(...args); } catch (_) { return []; } };
  const data = {
    exportedAt: new Date().toISOString(),
    profile: user,
    history: get("SELECT item_key,kind,title,poster,progress,duration,updated_at FROM history WHERE user_id=? ORDER BY updated_at DESC LIMIT 1000", req.user.id),
    favorites: get("SELECT item_key,kind,title,poster,created_at FROM favorites WHERE user_id=? ORDER BY created_at DESC", req.user.id),
    watchlist: get("SELECT item_key,kind,title,poster,created_at FROM watchlist WHERE user_id=? ORDER BY created_at DESC", req.user.id),
    reactions: get("SELECT item_key,kind,value,created_at FROM reactions WHERE user_id=? ORDER BY created_at DESC", req.user.id),
    friends: get("SELECT u.username,u.id FROM friendships f JOIN users u ON u.id=CASE WHEN f.requester_id=? THEN f.addressee_id ELSE f.requester_id END WHERE (f.requester_id=? OR f.addressee_id=?) AND f.status='accepted'", req.user.id, req.user.id, req.user.id),
    activity: get("SELECT type,title,meta,ip,created_at FROM activity_log WHERE user_id=? ORDER BY created_at DESC LIMIT 500", req.user.id),
    watchStats: get("SELECT total_seconds,updated_at FROM watch_stats WHERE user_id=?", req.user.id),
  };
  logActivity(req.user.id, "auth.export", {}, req);
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Content-Disposition", 'attachment; filename="jetsam-export.json"');
  res.send(JSON.stringify(data, null, 2));
});

app.get("/api/catalog/home", async (req, res) => {
  try {
    const home = await catalog.getHome(db);
    // Deliberately do not forward upstream error strings: they can contain
    // internal/blocked host names. The client only needs the three rails.
    res.json({ movies: publicItems(home.movies), tv: publicItems(home.tv), anime: publicItems(home.anime), generatedAt: home.generatedAt });
    warmHomeImages(home);
  } catch (e) {
    res.status(502).json({ error: "catalog unavailable", movies: [], tv: [], anime: [] });
  }
});
// Browse-all pages behind Home's "View all" links: one upstream page per call.
app.get("/api/catalog/browse", async (req, res) => {
  const kindRaw = String(req.query.kind || "").toLowerCase();
  const kind = kindRaw === "movies" || kindRaw === "movie" ? "movie" : kindRaw === "tv" ? "tv" : kindRaw === "anime" ? "anime" : "";
  if (!kind) return res.status(400).json({ error: "kind movie|tv|anime required" });
  try {
    const r = await catalog.browseCatalog(db, kind, req.query.page, req.query.limit);
    res.json({ kind: r.kind, page: r.page, hasMore: r.hasMore, items: publicItems(r.items) });
  } catch (e) {
    res.status(502).json({ error: "catalog unavailable", items: [], hasMore: false });
  }
});
app.get("/api/search", async (req, res) => {
  const q = String(req.query.q || "").trim();
  const kind = String(req.query.kind || "all").toLowerCase();
  if (!q) return res.status(400).json({ error: "q required" });
  try {
    const found = await catalog.searchAll(db, q, kind);
    res.json({ q, kind, movie: publicItems(found.movie), tv: publicItems(found.tv), anime: publicItems(found.anime) });
  } catch (e) { res.status(502).json({ error: "search unavailable" }); }
});
// Legacy-bookmark redirect helper: accepts an old internal key in the JSON
// body (never in the URL) and returns only the opaque public ID.
app.post("/api/item/resolve", (req, res) => {
  const publicId = catalog.resolveKeyToPublicId(db, (req.body || {}).key || (req.body || {}).itemKey || "");
  if (!publicId) return res.status(404).json({ error: "Title not found" });
  res.json({ publicId });
});
app.get("/api/seo/:publicId", async (req, res) => {
  const publicId = String(req.params.publicId || "").trim();
  if (!/^[A-Za-z0-9_-]{16,80}$/.test(publicId)) return res.status(400).json({ error: "invalid item id" });
  try {
    const item = await catalog.getItemByPublicId(db, publicId);
    if (!item) return res.status(404).json({ error: "Title not found" });
    const pub = publicItem(item, false);
    const base = "https://jetsam.of.to";
    const url = `${base}/watch/${encodeURIComponent(publicId)}`;
    const ld = {
      "@context": "https://schema.org",
      "@type": pub.kind === "anime" ? "TVSeries" : pub.kind === "tv" ? "TVSeries" : "Movie",
      name: pub.title,
      description: pub.overview || undefined,
      image: pub.poster ? `${base}${pub.poster}` : undefined,
      url,
      genre: pub.genres && pub.genres.length ? pub.genres : undefined,
      datePublished: pub.year ? String(pub.year) : undefined,
      aggregateRating: pub.rating ? { "@type": "AggregateRating", ratingValue: pub.rating, reviewCount: 1 } : undefined,
      numberOfEpisodes: pub.episodeList && pub.episodeList.length ? pub.episodeList.length : undefined,
    };
    res.json({ item: pub, jsonLd: ld, canonical: url, llms: `${base}/llms.txt`, llmsFull: `${base}/llms-full.txt` });
  } catch (e) { res.status(502).json({ error: "catalog unavailable" }); }
});
app.get("/api/item/:publicId", async (req, res) => {
  const publicId = String(req.params.publicId || "").trim();
  if (!/^[A-Za-z0-9_-]{16,80}$/.test(publicId)) return res.status(400).json({ error: "invalid item id" });
  try {
    const item = await catalog.getItemByPublicId(db, publicId, Math.floor(Number(req.query.ep) || 0) || undefined);
    if (!item) return res.status(404).json({ error: "Title not found" });
    let out = item;
    // Grouped anime: merge sibling season entries into one detail page,
    // with episodes tagged by their season (Season 1 / Season 2 parts).
    if (item.kind === "anime" && catalog.withAnimeSiblings) {
      try {
        const merged = await catalog.withAnimeSiblings(db, item);
        if (merged) out = { ...item, episodeList: merged.episodeList, seasonsCount: merged.seasonsCount, episodes: merged.episodeList.length };
      } catch (_) {}
    }
    res.json({ item: publicItem(out) });
  } catch (e) { res.status(502).json({ error: "catalog unavailable" }); }
});

// Image proxy with a persistent compressed disk cache: upstream artwork is
// fetched once, resized + WebP-compressed with ffmpeg into /opt/jetsam/imgcache
// (one .bin file per image), and served from there forever after. The old
// in-memory cache lost everything on restart and served full-size originals.
const IMG_DIR = process.env.JETSAM_IMG_DIR || "/opt/jetsam/imgcache";
const IMAGE_MAX_AGE = 86400;
const IMAGE_MAX_BYTES = 8 * 1024 * 1024;
const imageInFlight = new Map();
let imageMissCount = 0;
try { fs.mkdirSync(IMG_DIR, { recursive: true }); } catch (_) {}
function compressImage(buf, isBackdrop) {
  return new Promise((resolve) => {
    try {
      const { spawn } = require("child_process");
      const width = isBackdrop ? 960 : 320;
      const child = spawn("/usr/bin/ffmpeg", [
        "-hide_banner", "-loglevel", "error", "-i", "pipe:0",
        "-vf", `scale=min(${width}\\,iw):-2`,
        "-c:v", "libwebp", "-quality", "72", "-f", "webp", "pipe:1",
      ], { stdio: ["pipe", "pipe", "ignore"] });
      const chunks = [];
      let done = false;
      const finish = (v) => { if (!done) { done = true; resolve(v); } };
      const timer = setTimeout(() => { try { child.kill("SIGKILL"); } catch (_) {} finish(null); }, 8000);
      child.stdout.on("data", (c) => chunks.push(c));
      child.on("error", () => { clearTimeout(timer); finish(null); });
      child.on("close", (code) => {
        clearTimeout(timer);
        if (code !== 0) return finish(null);
        const out = Buffer.concat(chunks);
        finish(out.length ? out : null);
      });
      child.stdin.on("error", () => {});
      child.stdin.end(buf);
    } catch (_) { resolve(null); }
  });
}
// JPEG variant of a cached WebP poster, for browsers too old for WebP
// (IE-era, old console browsers). Transcoded once, then served from disk.
function jpegVariant(key, webpBuf) {
  return new Promise((resolve) => {
    try {
      const cached = path.join(IMG_DIR, key + ".jpg");
      try { return resolve(fs.readFileSync(cached)); } catch (_) {}
      const { spawn } = require("child_process");
      const child = spawn("/usr/bin/ffmpeg", [
        "-hide_banner", "-loglevel", "error", "-i", "pipe:0",
        "-frames:v", "1", "-c:v", "mjpeg", "-q:v", "3", "-f", "image2", "pipe:1",
      ], { stdio: ["pipe", "pipe", "ignore"] });
      const chunks = [];
      let done = false;
      const finish = (v) => { if (!done) { done = true; resolve(v); } };
      const timer = setTimeout(() => { try { child.kill("SIGKILL"); } catch (_) {} finish(null); }, 8000);
      child.stdout.on("data", (c) => chunks.push(c));
      child.on("error", () => { clearTimeout(timer); finish(null); });
      child.on("close", (code) => {
        clearTimeout(timer);
        if (code !== 0) return finish(null);
        const out = Buffer.concat(chunks);
        if (!out.length) return finish(null);
        try {
          const tmp = cached + ".tmp-" + process.pid;
          fs.writeFileSync(tmp, out);
          fs.renameSync(tmp, cached);
        } catch (_) {}
        finish(out);
      });
      child.stdin.on("error", () => {});
      child.stdin.end(webpBuf);
    } catch (_) { resolve(null); }
  });
}
function pruneImageCache() {
  try {
    const files = fs.readdirSync(IMG_DIR).filter((f) => f.endsWith(".bin") || f.endsWith(".ct"));
    if (files.length < 3000) return;
    const withTimes = files
      .map((f) => { try { return { f, m: fs.statSync(path.join(IMG_DIR, f)).mtimeMs }; } catch (_) { return null; } })
      .filter(Boolean)
      .sort((a, b) => a.m - b.m)
      .slice(0, 500);
    for (const { f } of withTimes) { try { fs.unlinkSync(path.join(IMG_DIR, f)); } catch (_) {} }
  } catch (_) {}
}
async function imageFromDisk(key, isBackdrop) {
  const binPath = path.join(IMG_DIR, key + ".bin");
  const ctPath = path.join(IMG_DIR, key + ".ct");
  try {
    const buf = fs.readFileSync(binPath);
    let ct = "image/webp";
    try { ct = fs.readFileSync(ctPath, "utf8").trim() || ct; } catch (_) {}
    return { buf, ct };
  } catch (_) { return null; }
}
async function fetchAndStoreImage(key, url, isBackdrop) {
  const r = await fetch(url, { headers: { "User-Agent": "Jetsam/1.0", Accept: "image/*" }, redirect: "follow" });
  if (!r.ok) throw new Error("upstream " + r.status);
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.byteLength > IMAGE_MAX_BYTES) throw new Error("image too large");
  const upType = (r.headers.get("content-type") || "image/jpeg").split(";")[0].trim() || "image/jpeg";
  const compressed = await compressImage(buf, isBackdrop);
  const finalBuf = compressed || buf;
  const finalType = compressed ? "image/webp" : upType;
  try {
    const tmp = path.join(IMG_DIR, key + ".tmp-" + process.pid);
    fs.writeFileSync(tmp, finalBuf);
    fs.renameSync(tmp, path.join(IMG_DIR, key + ".bin"));
    fs.writeFileSync(path.join(IMG_DIR, key + ".ct"), finalType);
  } catch (_) {}
  if (++imageMissCount % 100 === 0) pruneImageCache();
  return { buf: finalBuf, ct: finalType };
}
// Warm the disk cache for the home rails in the background so first paint
// after a restart doesn't pay upstream fetch latency for every poster.
let homeWarmInFlight = false;
async function warmHomeImages(home) {
  if (homeWarmInFlight || !home) return;
  homeWarmInFlight = true;
  try {
    const picks = [
      ...(home.movies || []).slice(0, 48),
      ...(home.tv || []).slice(0, 36),
      ...(home.anime || []).slice(0, 48),
    ].filter((i) => i && i.publicId && i.poster);
    for (let i = 0; i < picks.length; i += 8) {
      await Promise.allSettled(picks.slice(i, i + 8).map(async (it) => {
        const key = sha256(`${it.publicId}:poster`);
        if (await imageFromDisk(key, false)) return;
        if (imageInFlight.has(key)) return;
        const p = fetchAndStoreImage(key, String(it.poster), false);
        imageInFlight.set(key, p);
        try { await p; } catch (_) {}
        finally { imageInFlight.delete(key); }
      }));
    }
  } catch (_) {}
  finally { homeWarmInFlight = false; }
}
app.get("/api/image", async (req, res) => {
  const publicId = String(req.query.id || "").trim();
  const imageKind = String(req.query.type || "").trim() === "backdrop" ? "backdrop" : "poster";
  if (!/^[A-Za-z0-9_-]{16,80}$/.test(publicId)) return res.status(400).json({ error: "id required" });
  const key = sha256(`${publicId}:${imageKind}`);
  const wantJpg = String(req.query.format || "") === "jpg";
  const hit = await imageFromDisk(key, imageKind === "backdrop");
  if (hit) {
    if (wantJpg && hit.ct === "image/webp") {
      const jpg = await jpegVariant(key, hit.buf);
      if (jpg) {
        res.setHeader("Content-Type", "image/jpeg");
        res.setHeader("Cache-Control", `public, max-age=${IMAGE_MAX_AGE}`);
        res.setHeader("Content-Length", jpg.length);
        return res.send(jpg);
      }
    }
    res.setHeader("Content-Type", hit.ct);
    res.setHeader("Cache-Control", `public, max-age=${IMAGE_MAX_AGE}`);
    res.setHeader("Content-Length", hit.buf.length);
    return res.send(hit.buf);
  }
  let pending = imageInFlight.get(key);
  if (!pending) {
    pending = (async () => {
      const row = db.prepare("SELECT poster, meta FROM catalog_cache WHERE public_id=?").get(publicId);
      let url = row && row.poster ? String(row.poster) : "";
      if (imageKind === "backdrop") {
        try {
          const meta = row && row.meta ? JSON.parse(row.meta) : {};
          if (meta.backdrop) url = String(meta.backdrop);
        } catch (_) {}
      }
      if (!url) throw new Error("no image for id");
      return fetchAndStoreImage(key, url, imageKind === "backdrop");
    })();
    imageInFlight.set(key, pending);
    pending.catch(() => {}).finally(() => imageInFlight.delete(key));
  }
  try {
    const { buf, ct } = await pending;
    if (wantJpg && ct === "image/webp") {
      const jpg = await jpegVariant(key, buf);
      if (jpg) {
        res.setHeader("Content-Type", "image/jpeg");
        res.setHeader("Cache-Control", `public, max-age=${IMAGE_MAX_AGE}`);
        res.setHeader("Content-Length", jpg.length);
        return res.send(jpg);
      }
    }
    res.setHeader("Content-Type", ct);
    res.setHeader("Cache-Control", `public, max-age=${IMAGE_MAX_AGE}`);
    res.setHeader("Content-Length", buf.length);
    res.send(buf);
  } catch (_) {
    res.status(404).json({ error: "image fetch failed" });
  }
});

app.get("/api/history", requireAuth, (req, res) => {
  const rows = db.prepare("SELECT user_id,item_key,kind,title,poster,progress,duration,updated_at FROM history WHERE user_id=? ORDER BY updated_at DESC LIMIT 100").all(req.user.id);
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
  const rows = db.prepare("SELECT user_id,item_key,kind,title,poster,created_at FROM favorites WHERE user_id=? ORDER BY created_at DESC").all(req.user.id);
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

// ---------------------------------------------------------------------------
// Plan to watch (watchlist). Registered accounts only: the star on an anime
// card/detail toggles a row here, and Home renders the list above Continue
// watching. The title must exist in the catalogue so stale ids cannot pile up.
app.get("/api/watchlist", requireAuth, (req, res) => {
  const rows = db.prepare("SELECT item_key,kind,title,poster,created_at FROM watchlist WHERE user_id=? ORDER BY created_at DESC").all(req.user.id);
  res.json({ items: rows });
});
app.post("/api/watchlist", requireAuth, (req, res) => {
  const b = req.body || {};
  const itemKey = resolvePublicItemKey(b.itemKey || b.publicId || b.key);
  if (!itemKey) return res.status(400).json({ error: "itemKey required" });
  const row = db.prepare("SELECT public_id,kind,title,poster FROM catalog_cache WHERE public_id=?").get(itemKey);
  if (!row) return res.status(404).json({ error: "Title not found" });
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

// ---------------------------------------------------------------------------
// Reactions (like / dislike) and taste-based recommendations
function reactionTotals(itemKey) {
  const row = db.prepare("SELECT SUM(CASE WHEN value>0 THEN 1 ELSE 0 END) AS likes, SUM(CASE WHEN value<0 THEN 1 ELSE 0 END) AS dislikes FROM reactions WHERE item_key=?").get(itemKey) || {};
  return { likes: Number(row.likes) || 0, dislikes: Number(row.dislikes) || 0 };
}
app.get("/api/reactions", optionalAuth, (req, res) => {
  const itemKey = resolvePublicItemKey(req.query.itemKey || req.query.id || "");
  const mine = {};
  if (req.user) {
    try {
      for (const r of db.prepare("SELECT item_key,value FROM reactions WHERE user_id=?").all(req.user.id)) mine[r.item_key] = r.value;
    } catch (_) {}
  }
  if (!itemKey) return res.json({ mine, totals: {} });
  res.json({ mine, itemKey, totals: reactionTotals(itemKey), you: mine[itemKey] || 0 });
});
app.post("/api/reactions", requireAuth, (req, res) => {
  const b = req.body || {};
  const itemKey = resolvePublicItemKey(b.itemKey || b.publicId || b.key);
  if (!itemKey) return res.status(400).json({ error: "itemKey required" });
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

// Rank cached titles by how much of the user's own genre/kind profile they
// match. Seeds are explicit likes plus anything actually watched. Pure local
// query: no upstream call, so the row renders instantly.
function recommendIds(db, userId, limit = 24) {
  const liked = [], watched = [];
  try { liked.push(...db.prepare("SELECT item_key FROM reactions WHERE user_id=? AND value>0").all(userId).map((r) => r.item_key)); } catch (_) {}
  try { watched.push(...db.prepare("SELECT item_key FROM history WHERE user_id=? AND progress>=60 ORDER BY updated_at DESC LIMIT 60").all(userId).map((r) => r.item_key)); } catch (_) {}
  if (!liked.length && !watched.length) return [];
  const seen = new Set([...liked, ...watched]);
  let rows = [];
  try { rows = db.prepare("SELECT public_id,kind,genres,rating FROM catalog_cache WHERE public_id IS NOT NULL AND kind IN ('movie','tv','anime') AND source IN ('yts','show','anilist','nyaa-show')").all(); } catch (_) { return []; }
  const byId = new Map(rows.map((r) => [r.public_id, r]));
  const likedSet = new Set(liked);
  const genreWeight = new Map(), kindWeight = new Map();
  for (const key of [...liked, ...watched]) {
    const r = byId.get(key);
    if (!r) continue;
    const boost = likedSet.has(key) ? 2.5 : 1;
    let genres = [];
    try { genres = JSON.parse(r.genres || "[]"); } catch (_) {}
    for (const g of genres) genreWeight.set(g, (genreWeight.get(g) || 0) + boost);
    kindWeight.set(r.kind, (kindWeight.get(r.kind) || 0) + boost * 0.5);
  }
  const scored = [];
  for (const r of rows) {
    if (seen.has(r.public_id)) continue;
    let genres = [];
    try { genres = JSON.parse(r.genres || "[]"); } catch (_) {}
    let score = (Number(r.rating) || 0) / 10 + (kindWeight.get(r.kind) || 0);
    for (const g of genres) score += genreWeight.get(g) || 0;
    if (score > 0.5) scored.push({ id: r.public_id, score });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((x) => x.id);
}
app.get("/api/recommendations", optionalAuth, (req, res) => {
  if (!req.user) return res.json({ items: [], personalised: false });
  try {
    const ids = recommendIds(db, req.user.id);
    res.json({ items: publicItems(catalog.cachedByIds(db, ids)), personalised: ids.length > 0 });
  } catch (_) { res.json({ items: [], personalised: false }); }
});

// ---------------------------------------------------------------------------
// Watch time + leaderboard. total_seconds only ever grows via addWatchSeconds
// from the history heartbeat (clamped per call, catalogue items only), plus
// the one-time history seed in db.js. The board is real accounts only — no
// invented entries — the motivation comes from the gap to the person above.
function addWatchSeconds(userId, seconds) {
  const s = Math.max(0, Math.floor(Number(seconds) || 0));
  if (!userId || !s) return;
  try {
    db.prepare(`INSERT INTO watch_stats(user_id,total_seconds,updated_at) VALUES(?,?,?)
      ON CONFLICT(user_id) DO UPDATE SET total_seconds=total_seconds+excluded.total_seconds, updated_at=excluded.updated_at`)
      .run(userId, s, Date.now());
  } catch (_) {}
}
// Per-account activity log: one row per meaningful action, rendered by the
// client from (type, meta) so it localizes properly.
function logActivity(userId, type, meta, req) {
  if (!userId || !type) return;
  try {
    let title = (meta && meta.title) || "";
    if (!title && meta && meta.itemKey) {
      const r = db.prepare("SELECT title FROM catalog_cache WHERE public_id=?").get(meta.itemKey);
      if (r) title = r.title || "";
    }
    db.prepare("INSERT INTO activity_log(user_id,type,title,meta,ip,created_at) VALUES(?,?,?,?,?,?)")
      .run(userId, type, title || null, JSON.stringify(meta || {}), req ? String(req.ip || "").slice(0, 64) : null, Date.now());
  } catch (_) {}
}
app.get("/api/activity", requireAuth, (req, res) => {
  const limit = Math.min(100, Math.max(1, Math.floor(Number(req.query.limit) || 50)));
  const rows = db.prepare("SELECT id,type,title,meta,ip,created_at FROM activity_log WHERE user_id=? ORDER BY created_at DESC, id DESC LIMIT ?").all(req.user.id, limit);
  res.json({ activity: rows.map((r) => {
    let meta = {};
    try { meta = JSON.parse(r.meta || "{}"); } catch (_) {}
    return { id: r.id, type: r.type, title: r.title || "", meta, ip: r.ip || "", createdAt: r.created_at };
  }) });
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

// ---------------------------------------------------------------------------
// Friends, title suggestions, and party invites (all registered-only)
// A friendship is a single directed row flipped pending -> accepted; every
// lookup checks both directions so a pair can never end up double-friended.
function friendPair(a, b) {
  return db.prepare("SELECT * FROM friendships WHERE (requester_id=? AND addressee_id=?) OR (requester_id=? AND addressee_id=?)")
    .get(a, b, b, a) || null;
}
function areFriends(a, b) {
  const r = friendPair(a, b);
  return !!(r && r.status === "accepted");
}
function friendPresence(userId) {
  const now = Date.now();
  try {
    const watch = db.prepare("SELECT title FROM stream_sessions WHERE user_id=? AND status='active' AND last_seen>? ORDER BY last_seen DESC LIMIT 1")
      .get(userId, now - 90000);
    if (watch) return { online: true, watching: watch.title || null };
  } catch (_) {}
  try {
    const party = db.prepare("SELECT title FROM party_participants pp JOIN parties p ON p.code=pp.code WHERE pp.user_id=? AND pp.last_seen>? AND p.status='active' LIMIT 1")
      .get(userId, now - 25000);
    if (party) return { online: true, watching: party.title || null };
  } catch (_) {}
  return { online: false, watching: null };
}
function publicFriend(u) {
  return { id: u.id, username: u.username, ...friendPresence(u.id) };
}

app.get("/api/users", requireAuth, (req, res) => {
  const q = String(req.query.q || "").trim();
  if (q.length < 2) return res.json({ users: [] });
  const rows = db.prepare("SELECT id,username FROM users WHERE id<>? AND username LIKE ? COLLATE NOCASE ORDER BY username COLLATE NOCASE LIMIT 20")
    .all(req.user.id, `%${q.replace(/[%_]/g, "")}%`);
  res.json({ users: rows });
});
app.get("/api/friends", requireAuth, (req, res) => {
  const me = req.user.id;
  const accepted = [], incoming = [], outgoing = [];
  for (const r of db.prepare("SELECT requester_id,addressee_id,status FROM friendships WHERE requester_id=? OR addressee_id=?").all(me, me)) {
    const otherId = r.requester_id === me ? r.addressee_id : r.requester_id;
    const other = db.prepare("SELECT id,username FROM users WHERE id=?").get(otherId);
    if (!other) continue;
    if (r.status === "accepted") accepted.push(publicFriend(other));
    else if (r.addressee_id === me) incoming.push({ id: other.id, username: other.username });
    else outgoing.push({ id: other.id, username: other.username });
  }
  accepted.sort((a, b) => String(a.username).localeCompare(String(b.username)));
  res.json({ friends: accepted, incoming, outgoing });
});
app.post("/api/friends/request", requireAuth, (req, res) => {
  if (!rateLimit("friendreq:" + req.user.id, 20, 60000)) return res.status(429).json({ error: "Too many requests" });
  const b = req.body || {};
  let target = null;
  if (b.username) target = db.prepare("SELECT id,username FROM users WHERE username=? COLLATE NOCASE").get(String(b.username).trim());
  else if (b.userId) target = db.prepare("SELECT id,username FROM users WHERE id=?").get(Math.floor(Number(b.userId) || 0));
  if (!target) return res.status(404).json({ error: "User not found" });
  if (target.id === req.user.id) return res.status(400).json({ error: "That's you" });
  const existing = friendPair(req.user.id, target.id);
  if (existing) {
    if (existing.status === "accepted") return res.json({ ok: true, status: "accepted" });
    return res.status(409).json({ error: existing.requester_id === req.user.id ? "Request already sent" : "They already asked you: accept it from your inbox" });
  }
  db.prepare("INSERT INTO friendships(requester_id,addressee_id,status,created_at) VALUES(?,?, 'pending', ?)")
    .run(req.user.id, target.id, Date.now());
  logActivity(req.user.id, "friend.request", { name: target.username }, req);
  res.status(201).json({ ok: true, status: "pending", userId: target.id });
});
app.post("/api/friends/respond", requireAuth, (req, res) => {
  const b = req.body || {};
  const fromId = Math.floor(Number(b.userId) || 0);
  const row = db.prepare("SELECT * FROM friendships WHERE requester_id=? AND addressee_id=?").get(fromId, req.user.id);
  if (!row) return res.status(404).json({ error: "No such request" });
  const fromUser = db.prepare("SELECT username FROM users WHERE id=?").get(fromId);
  if (b.action === "accept") {
    db.prepare("UPDATE friendships SET status='accepted', responded_at=? WHERE requester_id=? AND addressee_id=?").run(Date.now(), fromId, req.user.id);
    logActivity(req.user.id, "friend.accept", { name: fromUser ? fromUser.username : "" }, req);
    res.json({ ok: true, status: "accepted" });
  } else if (b.action === "decline") {
    db.prepare("DELETE FROM friendships WHERE requester_id=? AND addressee_id=?").run(fromId, req.user.id);
    logActivity(req.user.id, "friend.decline", { name: fromUser ? fromUser.username : "" }, req);
    res.json({ ok: true, status: "declined" });
  } else {
    res.status(400).json({ error: "action accept|decline required" });
  }
});
app.delete("/api/friends/:userId", requireAuth, (req, res) => {
  const otherId = Math.floor(Number(req.params.userId) || 0);
  db.prepare("DELETE FROM friendships WHERE (requester_id=? AND addressee_id=?) OR (requester_id=? AND addressee_id=?)")
    .run(req.user.id, otherId, otherId, req.user.id);
  res.json({ ok: true });
});

// Title suggestions between friends: pick a catalogue title, send it with an
// optional note, the other person watches it if they want to. Nothing plays
// automatically and nothing is stored beyond the suggestion row itself.
function suggestionRow(r, mine) {
  const otherId = mine ? r.to_user : r.from_user;
  const other = db.prepare("SELECT username FROM users WHERE id=?").get(otherId);
  return {
    id: r.id, itemKey: r.item_key, kind: r.kind, title: r.title, poster: r.poster,
    note: r.note || "", status: r.status, createdAt: r.created_at,
    fromUsername: mine ? null : (other && other.username) || null,
    toUsername: mine ? (other && other.username) || null : null,
  };
}
app.get("/api/suggestions", requireAuth, (req, res) => {
  const box = String(req.query.box || "inbox") === "outbox" ? "outbox" : "inbox";
  const rows = box === "inbox"
    ? db.prepare("SELECT * FROM suggestions WHERE to_user=? ORDER BY created_at DESC LIMIT 50").all(req.user.id)
    : db.prepare("SELECT * FROM suggestions WHERE from_user=? ORDER BY created_at DESC LIMIT 50").all(req.user.id);
  res.json({ suggestions: rows.map((r) => suggestionRow(r, box === "outbox")) });
});
app.post("/api/suggestions", requireAuth, (req, res) => {
  if (!rateLimit("suggest:" + req.user.id, 30, 60000)) return res.status(429).json({ error: "Too many suggestions" });
  const b = req.body || {};
  const itemKey = resolvePublicItemKey(b.itemKey || b.publicId || b.key);
  if (!itemKey) return res.status(400).json({ error: "itemKey required" });
  const toId = Math.floor(Number(b.toUserId) || 0);
  const toUser = toId ? db.prepare("SELECT id,username FROM users WHERE id=?").get(toId) : null;
  if (!toUser) return res.status(404).json({ error: "User not found" });
  if (toUser.id === req.user.id) return res.status(400).json({ error: "Can't suggest to yourself" });
  if (!areFriends(req.user.id, toUser.id)) return res.status(403).json({ error: "Only friends can exchange suggestions — add them first" });
  const item = db.prepare("SELECT public_id,kind,title,poster FROM catalog_cache WHERE public_id=?").get(itemKey);
  if (!item) return res.status(404).json({ error: "Title not found" });
  const note = String(b.note || "").replace(/\s+/g, " ").trim().slice(0, 300);
  const info = db.prepare("INSERT INTO suggestions(from_user,to_user,item_key,kind,title,poster,note,status,created_at) VALUES(?,?,?,?,?,?,?, 'pending', ?)")
    .run(req.user.id, toUser.id, itemKey, b.kind || item.kind || null, item.title, item.poster ? `/api/image?id=${encodeURIComponent(itemKey)}` : null, note || null, Date.now());
  logActivity(req.user.id, "suggest.send", { name: toUser.username, title: item.title, itemKey }, req);
  res.status(201).json({ ok: true, id: Number(info.lastInsertRowid) });
});
app.post("/api/suggestions/:id/respond", requireAuth, (req, res) => {
  const id = Math.floor(Number(req.params.id) || 0);
  const row = db.prepare("SELECT * FROM suggestions WHERE id=?").get(id);
  if (!row) return res.status(404).json({ error: "Suggestion not found" });
  const action = String((req.body || {}).action || "");
  if (row.to_user === req.user.id) {
    if (!["accept", "decline", "watched"].includes(action)) return res.status(400).json({ error: "action accept|decline|watched required" });
    const status = action === "accept" ? "accepted" : action === "watched" ? "watched" : "declined";
    db.prepare("UPDATE suggestions SET status=?, responded_at=? WHERE id=?").run(status, Date.now(), id);
    {
      const other = db.prepare("SELECT username FROM users WHERE id=?").get(row.from_user);
      logActivity(req.user.id, `suggest.${action === "accept" ? "accept" : action === "watched" ? "watched" : "decline"}`, { name: other ? other.username : "", title: row.title, itemKey: row.item_key }, req);
    }
    res.json({ ok: true, status });
  } else if (row.from_user === req.user.id && action === "withdraw") {
    db.prepare("DELETE FROM suggestions WHERE id=?").run(id);
    res.json({ ok: true, status: "withdrawn" });
  } else {
    res.status(403).json({ error: "Not your suggestion to answer" });
  }
});

// Party invites live BEFORE /api/party/:code so "invites" is not parsed as a
// party code. Only accepted friends can be invited, and invites expire from
// the inbox after 30 minutes (the party itself may live longer).
app.get("/api/party/invites", requireAuth, (req, res) => {
  const rows = db.prepare(`SELECT pi.id, pi.code, pi.item_key, pi.custom_id, pi.title, pi.created_at, u.username AS from_username
    FROM party_invites pi JOIN users u ON u.id=pi.from_user JOIN parties p ON p.code=pi.code AND p.status='active'
    WHERE pi.to_user=? AND pi.status='pending' AND pi.created_at>? ORDER BY pi.created_at DESC LIMIT 10`)
    .all(req.user.id, Date.now() - 30 * 60000);
  res.json({ invites: rows.map((r) => ({ id: r.id, code: r.code, itemKey: r.item_key || "", customId: r.custom_id || "", title: r.title || "Watch party", fromUsername: r.from_username, createdAt: r.created_at })) });
});
app.post("/api/party/invites/:id/respond", requireAuth, (req, res) => {
  const id = Math.floor(Number(req.params.id) || 0);
  const row = db.prepare("SELECT * FROM party_invites WHERE id=?").get(id);
  if (!row || row.to_user !== req.user.id) return res.status(404).json({ error: "Invite not found" });
  const accept = String((req.body || {}).action || "") === "accept";
  db.prepare("UPDATE party_invites SET status=?, responded_at=? WHERE id=?").run(accept ? "accepted" : "declined", Date.now(), id);
  res.json({ ok: true, status: accept ? "accepted" : "declined", code: row.code });
});

// ---------------------------------------------------------------------------
// Watch party
// A party is addressed by a short code that doubles as its shareable URL
// (/party/<code>). Only registered users can create one; anyone, signed in or
// guest, can join with the code. The host owns playback state (position /
// playing / rate); it is pushed over WebSocket where possible and polled over
// HTTP otherwise. If the host stops sending liveness pings, a registered
// member is promoted (automatically, or on demand via /claim); with no
// registered member present the party ends.
// ---------------------------------------------------------------------------
const PARTY_HOST_TIMEOUT = 30000;
const PARTY_MEMBER_TIMEOUT = 25000;
const PARTY_EMPTY_TTL = 120000;
const partyRooms = new Map();

function normalizePartyCode(c) {
  return String(c || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
}
function partyGuestId(req) {
  const b = req.body || {};
  const q = req.query || {};
  const g = String(b.guestId || b.guest || q.guest || q.guestId || "").trim();
  return /^[A-Za-z0-9_-]{8,64}$/.test(g) ? g : "";
}
function partyViewer(req) {
  const u = currentUser(req);
  if (u) return { pid: "u:" + u.id, user: u };
  const g = partyGuestId(req);
  if (g) return { pid: "g:" + g, user: null, guest: g };
  return null;
}
function partyPayload(code, viewerPid) {
  const party = db.prepare("SELECT * FROM parties WHERE code=? AND status='active'").get(code);
  if (!party) return null;
  const now = Date.now();
  const participants = db.prepare("SELECT pid,user_id,name,role,joined_at,last_seen FROM party_participants WHERE code=? ORDER BY joined_at").all(code)
    .map((p) => ({
      pid: p.pid,
      userId: p.user_id,
      name: p.name,
      role: p.role,
      online: now - p.last_seen < PARTY_MEMBER_TIMEOUT,
    }));
  const messages = db.prepare("SELECT id,pid,name,body,created_at FROM party_chat WHERE code=? ORDER BY id DESC LIMIT 60").all(code).reverse()
    .map((m) => ({ id: m.id, pid: m.pid, name: m.name, body: m.body, at: m.created_at }));
  const hostPid = party.host_pid || "u:" + party.host_id;
  const hostRow = participants.find((p) => p.pid === hostPid);
  return {
    code: party.code,
    hostId: party.host_id,
    hostPid,
    hostOnline: !!hostRow && hostRow.online,
    itemKey: party.item_key || "",
    kind: party.kind || "",
    title: party.title || "Watch party",
    poster: party.poster || null,
    // A party built from a pasted torrent has no item key; members then start
    // playback with ?partyCode= and the server resolves the source, so the
    // magnet itself is never part of the party state.
    hasCustomSource: !party.item_key && !!party.magnet,
    customId: party.custom_id || "",
    position: Number(party.position) || 0,
    playing: !!party.playing,
    rate: Number(party.rate) || 1,
    version: Number(party.state_version) || 0,
    status: party.status || "active",
    updatedAt: Number(party.updated_at) || 0,
    participants,
    messages,
    you: viewerPid || null,
  };
}
function partyGet(code) {
  return db.prepare("SELECT * FROM parties WHERE code=? AND status='active'").get(code);
}
function partyTouch(code, pid) {
  db.prepare("UPDATE party_participants SET last_seen=? WHERE code=? AND pid=?").run(Date.now(), code, pid);
}
function partyPostSystem(code, body) {
  db.prepare("INSERT INTO party_chat(code,pid,name,body,created_at) VALUES(?,?,?,?,?)").run(code, "system", "Party", body, Date.now());
}
function partyJoin(code, viewer, name) {
  const party = partyGet(code);
  if (!party) return;
  const now = Date.now();
  const u = viewer.user;
  const pid = viewer.pid;
  const hostPid = party.host_pid || "u:" + party.host_id;
  const existing = db.prepare("SELECT * FROM party_participants WHERE code=? AND pid=?").get(code, pid);
  const clean = String(name || (u && u.username) || "Guest").replace(/\s+/g, " ").trim().slice(0, 40) || "Guest";
  const display = u ? u.username : clean;
  if (existing) {
    db.prepare("UPDATE party_participants SET last_seen=?, name=?, user_id=? WHERE code=? AND pid=?")
      .run(now, u ? u.username : (clean || existing.name), u ? u.id : existing.user_id, code, pid);
  } else {
    const role = pid === hostPid ? "host" : (u ? "member" : "guest");
    db.prepare("INSERT INTO party_participants(code,pid,user_id,name,role,joined_at,last_seen) VALUES(?,?,?,?,?,?,?)")
      .run(code, pid, u ? u.id : null, display, role, now, now);
    if (role === "member") partyPostSystem(code, `${display} joined.`);
  }
  if (pid === hostPid) db.prepare("UPDATE parties SET host_seen=? WHERE code=?").run(now, code);
}
function partyBroadcast(code) {
  const set = partyRooms.get(code);
  if (!set || !set.size) return;
  for (const client of set) { try { client.sendParty(code); } catch (_) {} }
}
function partyPromote(code, preferredUserId) {
  const party = partyGet(code);
  if (!party) return false;
  const now = Date.now();
  let cand;
  if (preferredUserId) {
    cand = db.prepare("SELECT pid,user_id,name FROM party_participants WHERE code=? AND user_id=? AND last_seen>?")
      .get(code, preferredUserId, now - PARTY_MEMBER_TIMEOUT);
  }
  if (!cand) {
    cand = db.prepare("SELECT pid,user_id,name FROM party_participants WHERE code=? AND user_id IS NOT NULL AND last_seen>? ORDER BY joined_at ASC LIMIT 1")
      .get(code, now - PARTY_MEMBER_TIMEOUT);
  }
  if (!cand) return false;
  db.prepare("UPDATE parties SET host_id=?, host_pid=?, host_seen=?, state_version=state_version+1, updated_at=? WHERE code=?")
    .run(cand.user_id, cand.pid, now, now, code);
  db.prepare("UPDATE party_participants SET role='host' WHERE code=? AND pid=?").run(code, cand.pid);
  db.prepare("UPDATE party_participants SET role='member' WHERE code=? AND pid<>? AND role='host'").run(code, cand.pid);
  partyPostSystem(code, `${cand.name} is now the host.`);
  partyBroadcast(code);
  return true;
}
function partyEnd(code) {
  const party = partyGet(code);
  // Drop the server-side source with the party: a ended custom party must not
  // keep a member's pasted magnet around, and catalogue parties resolve by key.
  try { db.prepare("UPDATE parties SET status='ended', magnet=NULL, custom_id=NULL WHERE code=?").run(code); } catch (_) {}
  if (party && party.custom_id && typeof customSources !== "undefined") {
    try { customSources.delete(party.custom_id); } catch (_) {}
  }
  db.prepare("DELETE FROM party_participants WHERE code=?").run(code);
  db.prepare("DELETE FROM party_chat WHERE code=?").run(code);
  const set = partyRooms.get(code);
  if (set) {
    for (const client of set) { try { client.sendEnded(); } catch (_) {} }
  }
  partyRooms.delete(code);
}
function partySweep() {
  const now = Date.now();
  const parties = db.prepare("SELECT * FROM parties WHERE status='active'").all();
  for (const party of parties) {
    const code = party.code;
    const participants = db.prepare("SELECT * FROM party_participants WHERE code=?").all(code);
    for (const p of participants) {
      if (now - p.last_seen > 300000) db.prepare("DELETE FROM party_participants WHERE code=? AND pid=?").run(code, p.pid);
    }
    const hostPid = party.host_pid || "u:" + party.host_id;
    const host = participants.find((p) => p.pid === hostPid);
    const hostAlive = host && now - host.last_seen < PARTY_HOST_TIMEOUT;
    if (hostAlive) {
      db.prepare("UPDATE parties SET host_seen=? WHERE code=?").run(host.last_seen, code);
      continue;
    }
    // Host stopped pinging. Hand control to a present registered member, else
    // end the party (a party cannot outlive its last accountable host).
    if (partyPromote(code)) continue;
    partyEnd(code);
  }
}

app.post("/api/party", requireAuth, async (req, res) => {
  const b = req.body || {};
  const itemKey = resolvePublicItemKey(b.itemKey || b.publicId || b.key) || "";
  const customId = String(b.customId || "").trim();
  // Catalogue parties store the item key (and the host's source id) and resolve
  // the source at play time — no magnet is persisted for them. A custom
  // torrent party points at the ephemeral custom source instead; its magnet
  // lives server-side only until the party ends.
  let magnetToStore = null;
  let resolvedMagnet = "";
  if (customId) {
    let c = null;
    try { c = customSources.get(customId); } catch (_) {}
    if (!c) return res.status(404).json({ error: "custom source expired" });
    c.lastUsed = Date.now();
    magnetToStore = c.magnet || null;
    resolvedMagnet = c.magnet || "";
    if (!itemKey && !magnetToStore && !c.torrentBuffer) return res.status(400).json({ error: "itemKey or magnet required" });
  } else if (itemKey) {
    try { resolvedMagnet = (await catalog.resolveStreamSource(db, { itemKey, sourceId: b.sourceId })) || ""; } catch (_) { resolvedMagnet = ""; }
  } else if (String(b.magnet || "").trim()) {
    return res.status(400).json({ error: "paste torrents via Custom Torrent first" });
  }
  if (!itemKey && !customId) return res.status(400).json({ error: "itemKey or magnet required" });
  const alphabet = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let attempt = 0; attempt < 20 && !code; attempt++) {
    const c = Array.from(crypto.randomBytes(6)).map((x) => alphabet[x % alphabet.length]).join("");
    if (!db.prepare("SELECT code FROM parties WHERE code=?").get(c)) code = c;
  }
  if (!code) return res.status(500).json({ error: "could not allocate code" });
  const now = Date.now();
  const hostPid = "u:" + req.user.id;
  const sourceId = /^src\d+$/.test(String(b.sourceId || "")) ? String(b.sourceId) : null;
  db.prepare("INSERT INTO parties(code,host_id,item_key,kind,title,poster,magnet,custom_id,source_id,position,playing,rate,updated_by,updated_at,created_at,host_pid,host_seen,state_version,status) VALUES(?,?,?,?,?,?,?,?,?,0,0,1,?,?,?,?,?,0,'active')")
    .run(code, req.user.id, itemKey || null, b.kind || null, b.title || "Watch party", b.poster || null, magnetToStore, customId || null, sourceId, req.user.id, now, now, hostPid, now);
  db.prepare("INSERT INTO party_participants(code,pid,user_id,name,role,joined_at,last_seen) VALUES(?,?,?,?, 'host', ?, ?)")
    .run(code, hostPid, req.user.id, req.user.username, now, now);
  logActivity(req.user.id, "party.create", { title: b.title || "Watch party" }, req);
  res.status(201).json({ party: partyPayload(code, hostPid), you: hostPid });
});
app.get("/api/party/:code", (req, res) => {
  const code = normalizePartyCode(req.params.code);
  const viewer = partyViewer(req);
  const p = partyPayload(code, viewer && viewer.pid);
  if (!p) return res.status(404).json({ error: "Party not found" });
  res.json({ party: p });
});
app.post("/api/party/:code/join", (req, res) => {
  const code = normalizePartyCode(req.params.code);
  if (!partyGet(code)) return res.status(404).json({ error: "Party not found" });
  const viewer = partyViewer(req);
  if (!viewer) return res.status(400).json({ error: "guestId required" });
  partyJoin(code, viewer, req.body && req.body.name);
  if (viewer.user) logActivity(viewer.user.id, "party.join", { title: partyGet(code).title || "Watch party" }, req);
  partyBroadcast(code);
  res.json({ party: partyPayload(code, viewer.pid), you: viewer.pid });
});
app.post("/api/party/:code/sync", (req, res) => {
  const code = normalizePartyCode(req.params.code);
  const party = partyGet(code);
  if (!party) return res.status(404).json({ error: "Party not found" });
  const viewer = partyViewer(req);
  if (!viewer) return res.status(400).json({ error: "identity required" });
  const hostPid = party.host_pid || "u:" + party.host_id;
  if (viewer.pid !== hostPid) return res.status(403).json({ error: "Only the host controls playback" });
  const b = req.body || {};
  const now = Date.now();
  db.prepare("UPDATE parties SET position=?, playing=?, rate=?, updated_by=?, updated_at=?, host_seen=?, state_version=state_version+1 WHERE code=?")
    .run(Math.max(0, Number(b.position) || 0), b.playing ? 1 : 0, Number(b.rate) || 1, viewer.user ? viewer.user.id : null, now, now, code);
  partyTouch(code, viewer.pid);
  partyBroadcast(code);
  res.json({ ok: true, party: partyPayload(code, viewer.pid) });
});
app.post("/api/party/:code/chat", (req, res) => {
  const code = normalizePartyCode(req.params.code);
  if (!partyGet(code)) return res.status(404).json({ error: "Party not found" });
  const viewer = partyViewer(req);
  if (!viewer) return res.status(400).json({ error: "identity required" });
  const member = db.prepare("SELECT * FROM party_participants WHERE code=? AND pid=?").get(code, viewer.pid);
  if (!member) return res.status(403).json({ error: "Join the party first" });
  const body = String((req.body && req.body.body) || "").trim().slice(0, 500);
  if (!body) return res.status(400).json({ error: "message required" });
  db.prepare("INSERT INTO party_chat(code,pid,name,body,created_at) VALUES(?,?,?,?,?)").run(code, viewer.pid, member.name, body, Date.now());
  partyTouch(code, viewer.pid);
  partyBroadcast(code);
  res.json({ ok: true });
});
app.post("/api/party/:code/ping", (req, res) => {
  const code = normalizePartyCode(req.params.code);
  const party = partyGet(code);
  if (!party) return res.status(404).json({ error: "Party not found" });
  const viewer = partyViewer(req);
  if (!viewer) return res.status(400).json({ error: "identity required" });
  const member = db.prepare("SELECT * FROM party_participants WHERE code=? AND pid=?").get(code, viewer.pid);
  if (!member) return res.status(403).json({ error: "Join the party first" });
  partyTouch(code, viewer.pid);
  const hostPid = party.host_pid || "u:" + party.host_id;
  res.json({ ok: true, hostPid, isHost: viewer.pid === hostPid, serverTime: Date.now() });
});
app.post("/api/party/:code/claim", requireAuth, (req, res) => {
  const code = normalizePartyCode(req.params.code);
  const party = partyGet(code);
  if (!party) return res.status(404).json({ error: "Party not found" });
  const pid = "u:" + req.user.id;
  const member = db.prepare("SELECT * FROM party_participants WHERE code=? AND pid=?").get(code, pid);
  if (!member) return res.status(403).json({ error: "Join the party first" });
  const hostPid = party.host_pid || "u:" + party.host_id;
  const host = db.prepare("SELECT * FROM party_participants WHERE code=? AND pid=?").get(code, hostPid);
  if (host && Date.now() - host.last_seen < PARTY_HOST_TIMEOUT) {
    return res.status(409).json({ error: "The host is still here" });
  }
  if (!partyPromote(code, req.user.id)) return res.status(409).json({ error: "Nothing to claim" });
  res.json({ party: partyPayload(code, pid), you: pid });
});
app.post("/api/party/:code/invite", requireAuth, (req, res) => {
  const code = normalizePartyCode(req.params.code);
  const party = partyGet(code);
  if (!party) return res.status(404).json({ error: "Party not found" });
  const pid = "u:" + req.user.id;
  const member = db.prepare("SELECT * FROM party_participants WHERE code=? AND pid=?").get(code, pid);
  if (!member) return res.status(403).json({ error: "Join the party first" });
  const toId = Math.floor(Number((req.body || {}).toUserId) || 0);
  const toUser = toId ? db.prepare("SELECT id,username FROM users WHERE id=?").get(toId) : null;
  if (!toUser) return res.status(404).json({ error: "User not found" });
  if (!areFriends(req.user.id, toUser.id)) return res.status(403).json({ error: "Only friends can be invited — add them first" });
  db.prepare(`INSERT INTO party_invites(code,from_user,to_user,item_key,custom_id,title,status,created_at)
    VALUES(?,?,?,?,?,?, 'pending', ?)
    ON CONFLICT(code,to_user) DO UPDATE SET from_user=excluded.from_user, item_key=excluded.item_key, custom_id=excluded.custom_id, title=excluded.title, status='pending', created_at=excluded.created_at`)
    .run(code, req.user.id, toUser.id, party.item_key || null, party.custom_id || null, party.title || "Watch party", Date.now());
  logActivity(req.user.id, "party.invite", { name: toUser.username }, req);
  partyPostSystem(code, `${req.user.username} invited ${toUser.username}.`);
  partyTouch(code, pid);
  partyBroadcast(code);
  res.json({ ok: true, invited: toUser.username });
});
app.delete("/api/party/:code", requireAuth, (req, res) => {
  const code = normalizePartyCode(req.params.code);
  const party = partyGet(code);
  if (!party) return res.status(404).json({ error: "Party not found" });
  const hostPid = party.host_pid || "u:" + party.host_id;
  if (hostPid !== "u:" + req.user.id) return res.status(403).json({ error: "Host only" });
  partyEnd(code);
  res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// Custom torrents. A user can paste a magnet or upload a .torrent; it is held
// in this process only long enough to serve their stream, then dropped. No
// database row, no file on disk, no link in any response: the browser gets an
// opaque id and the server keeps the source.
const customSources = new Map();
const CUSTOM_TTL_MS = 3 * 60 * 60 * 1000;
const customSweeper = setInterval(() => {
  const now = Date.now();
  for (const [id, c] of customSources) {
    if (now - (c.lastUsed || c.createdAt) > CUSTOM_TTL_MS) customSources.delete(id);
  }
}, 5 * 60 * 1000);
if (customSweeper.unref) customSweeper.unref();

function customPut({ magnet, torrentBuffer, title, kind }) {
  const id = crypto.randomBytes(12).toString("hex");
  const name = String(title || "").trim();
  customSources.set(id, {
    id,
    magnet: magnet ? String(magnet).trim() : "",
    torrentBuffer: torrentBuffer && torrentBuffer.length ? torrentBuffer : null,
    title: name || "Custom torrent",
    kind: kind || "movie",
    createdAt: Date.now(),
    lastUsed: Date.now(),
  });
  return customSources.get(id);
}
function customPublic(c) {
  return { id: c.id, title: c.title, kind: c.kind };
}

app.post("/api/custom", optionalAuth, (req, res) => {
  if (getSetting("custom_torrents_open", "1") !== "1") return res.status(403).json({ error: "Custom torrents are disabled" });
  if (!rateLimit("custom:" + req.ip, 12, 60000)) return res.status(429).json({ error: "Too many custom torrents" });
  const magnet = String((req.body || {}).magnet || "").trim();
  if (!/^magnet:\?xt=urn:btih:[a-z0-9]{32,40}/i.test(magnet)) return res.status(400).json({ error: "invalid magnet link" });
  try {
    const c = customPut({ magnet, title: req.body.title, kind: req.body.kind });
    res.status(201).json({ source: customPublic(c) });
  } catch (e) { res.status(500).json({ error: "could not accept torrent" }); }
});
app.post("/api/custom/torrent", optionalAuth, express.raw({ type: "*/*", limit: "10mb" }), (req, res) => {
  if (getSetting("custom_torrents_open", "1") !== "1") return res.status(403).json({ error: "Custom torrents are disabled" });
  if (!rateLimit("custom:" + req.ip, 12, 60000)) return res.status(429).json({ error: "Too many custom torrents" });
  const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  if (!buf.length) return res.status(400).json({ error: "empty torrent file" });
  try {
    const parsed = require("parse-torrent").parse(buf);
    if (!parsed || !parsed.infoHash) return res.status(400).json({ error: "not a torrent file" });
    const title = req.query.title ? String(req.query.title).slice(0, 200) : (parsed.name || "Custom torrent");
    const c = customPut({ torrentBuffer: buf, title, kind: req.query.kind });
    res.status(201).json({ source: customPublic(c) });
  } catch (e) { res.status(400).json({ error: "not a torrent file" }); }
});
app.get("/api/custom/:id", (req, res) => {
  const c = customSources.get(String(req.params.id || ""));
  if (!c) return res.status(404).json({ error: "custom source expired" });
  c.lastUsed = Date.now();
  res.json({ source: customPublic(c) });
});
app.delete("/api/custom/:id", (req, res) => {
  customSources.delete(String(req.params.id || ""));
  res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// Trailers: the browser asks for a YouTube id, the server temporarily
// downloads that one video (720p max) into a scratch dir and serves it back
// for playback in our own player. Files expire on a sweep; nothing is kept
// long-term. This replaces the fragile YouTube iframe embed (Error 153).
const TRAILER_DIR = process.env.JETSAM_TRAILER_DIR || "/opt/jetsam/tmp/trailers";
const trailerJobs = new Map();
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
function startTrailerJob(id) {
  if (trailerJobs.has(id)) return;
  const job = { status: "downloading", startedAt: Date.now(), error: null };
  trailerJobs.set(id, job);
  try {
    const { spawn } = require("child_process");
    const child = spawn("/opt/jetsam/venv-yt/bin/yt-dlp", [
      "--no-playlist", "--no-warnings", "-q",
      "-f", "bv*[height<=720][ext=mp4]+ba[ext=m4a]/b[ext=mp4][height<=720]/b[height<=720]",
      "--merge-output-format", "mp4",
      "-o", path.join(TRAILER_DIR, "%(id)s.%(ext)s"),
      `https://www.youtube.com/watch?v=${id}`,
    ], { env: { ...process.env, PATH: `/usr/bin:${process.env.PATH || ""}` }, stdio: ["ignore", "ignore", "pipe"] });
    let errBuf = "";
    const killTimer = setTimeout(() => { try { child.kill("SIGKILL"); } catch (_) {} }, 180000);
    if (child.stderr) child.stderr.on("data", (c) => { errBuf = (errBuf + c.toString()).slice(-500); });
    child.on("error", () => {
      clearTimeout(killTimer);
      job.status = "error"; job.error = "could not load trailer";
      setTimeout(() => trailerJobs.delete(id), 60000);
    });
    child.on("close", (code) => {
      clearTimeout(killTimer);
      if (code === 0 && trailerFilePath(id)) {
        job.status = "ready";
        setTimeout(() => trailerJobs.delete(id), 10 * 60000);
      } else {
        job.status = "error"; job.error = "could not load trailer";
        setTimeout(() => trailerJobs.delete(id), 60000);
      }
    });
  } catch (_) {
    job.status = "error"; job.error = "could not load trailer";
  }
}
app.post("/api/trailer", optionalAuth, (req, res) => {
  if (getSetting("trailers_open", "1") !== "1") return res.status(403).json({ error: "Trailers are disabled" });
  if (!rateLimit("trailer:" + (req.user ? "u" + req.user.id : req.ip), 24, 60000)) { res.setHeader("Retry-After", String(retryAfterSec("trailer:" + (req.user ? "u" + req.user.id : req.ip), 60000))); return res.status(429).json({ error: "Too many trailer requests" }); }
  const raw = String((req.body || {}).id || (req.body || {}).url || "");
  const m = raw.match(/(?:[?&]v=|youtu\.be\/|embed\/)([A-Za-z0-9_-]{6,20})/) || raw.match(/^([A-Za-z0-9_-]{6,20})$/);
  const id = m ? m[1] : "";
  if (!id) return res.status(400).json({ error: "bad trailer id" });
  if (trailerFilePath(id)) return res.json({ id, status: "ready", url: `/api/trailer/${id}/file` });
  startTrailerJob(id);
  res.status(202).json({ id, status: "downloading" });
});
app.get("/api/trailer/:id/status", (req, res) => {
  const id = String(req.params.id || "");
  if (!/^[A-Za-z0-9_-]{6,20}$/.test(id)) return res.status(400).json({ error: "bad trailer id" });
  if (trailerFilePath(id)) return res.json({ id, status: "ready", url: `/api/trailer/${id}/file` });
  const job = trailerJobs.get(id);
  if (job) return res.json({ id, status: job.status, error: job.error || null });
  return res.json({ id, status: "idle" });
});
app.get("/api/trailer/:id/file", (req, res) => {
  const id = String(req.params.id || "");
  if (!/^[A-Za-z0-9_-]{6,20}$/.test(id)) return res.status(400).json({ error: "bad trailer id" });
  const file = trailerFilePath(id);
  if (!file) return res.status(404).json({ error: "trailer not ready" });
  res.sendFile(file, { headers: { "Cache-Control": "public, max-age=3600" } });
});

app.post("/api/stream", optionalAuth, async (req, res) => {
  const sk = streamRateKey(req);
  if (!rateLimit(sk, 25, 60000)) { res.setHeader("Retry-After", String(retryAfterSec(sk, 60000))); return res.status(429).json({ error: "Too many stream starts" }); }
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
    const customId = String(req.body.customId || "").trim();
    if (customId) {
      const c = customSources.get(customId);
      if (!c) return res.status(404).json({ error: "custom source expired" });
      c.lastUsed = Date.now();
      magnet = c.magnet || "";
      torrentBuffer = c.torrentBuffer || null;
      if (!title) title = c.title;
    }
    if (!magnet && !torrentBuffer) {
      try {
        const info = await catalog.resolveStreamInfo(db, req.body);
        magnet = info.magnet || "";
        wantedEpisode = info.wantedEpisode || 0;
        wantedSeason = info.wantedSeason || 0;
      } catch (_) { magnet = ""; }
    }
    if (!magnet && !torrentBuffer) return res.status(404).json({ error: "no playable source for this title" });
    const s = streams.createStream(db, {
      magnet: magnet || undefined,
      torrentBuffer: torrentBuffer || undefined,
      title,
      userId: req.user ? req.user.id : null,
      startPosition,
      durationSec,
      wantedEpisode,
      wantedSeason,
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
app.post("/api/stream/torrent", optionalAuth, express.raw({ type: "*/*", limit: "5mb" }), (req, res) => {
  const sk = streamRateKey(req);
  if (!rateLimit(sk, 25, 60000)) { res.setHeader("Retry-After", String(retryAfterSec(sk, 60000))); return res.status(429).json({ error: "Too many stream starts" }); }
  try {
    const startPosition = Math.max(0, Number(req.query.startPosition) || 0);
    const durationSec = Math.max(0, Number(req.query.durationSec) || 0);
    const s = streams.createStream(db, {
      torrentBuffer: req.body,
      title: req.query.title || "Uploaded torrent",
      userId: req.user ? req.user.id : null,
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

function streamToken(req) { return String(req.query.t || req.headers["x-stream-token"] || ""); }
function validateStream(req, res) {
  const row = streams.validateToken(db, req.params.id, streamToken(req));
  if (!row) res.status(403).json({ error: "invalid or expired stream token" });
  return row;
}

app.get("/api/stream/:id/status", (req, res) => {
  if (!validateStream(req, res)) return;
  const st = streams.statusOf(db, req.params.id);
  if (!st) return res.status(404).json({ error: "stream not found" });
  res.json(st);
});
app.post("/api/stream/:id/heartbeat", (req, res) => {
  if (!validateStream(req, res)) return;
  const b = req.body || {};
  // Liveness-only ping from the background keepalive worker: proves the client
  // is still there so the 30s sweep does not kill a backgrounded tab's stream,
  // without regressing the saved position (position/duration stay owned by the
  // main thread and segment-serving).
  if (b.type === "alive") {
    streams.touch(db, req.params.id);
    return res.json({ ok: true, serverTime: Date.now() });
  }
  const position = Math.max(0, Number(b.position ?? b.positionSeg) || 0);
  const duration = Math.max(0, Number(b.duration) || 0);
  const segmentIndex = b.segmentIndex !== undefined ? Math.max(0, Math.floor(Number(b.segmentIndex) || 0)) : Math.floor(position / streams.SEG_TIME);
  streams.heartbeat(db, req.params.id, position, duration, segmentIndex, b.paused);
  res.json({ ok: true, serverTime: Date.now() });
});
app.post("/api/stream/:id/seek", (req, res) => {
  if (!validateStream(req, res)) return;
  const b = req.body || {};
  const position = Math.max(0, Number(b.position) || 0);
  streams.seek(db, req.params.id, position, b.paused);
  res.json(streams.statusOf(db, req.params.id));
});
app.get("/api/stream/:id/hls/playlist.m3u8", (req, res) => {
  if (!validateStream(req, res)) return;
  const st = streams.statusOf(db, req.params.id);
  if (st && st.status === "error") return res.status(503).json({ error: st.error || "stream failed" });
  const playlist = streams.buildPlaylist(db, req.params.id, streamToken(req));
  if (!playlist) return res.status(404).json({ error: "stream not found" });
  res.setHeader("Content-Type", "application/vnd.apple.mpegurl");
  res.send(playlist);
});
app.get("/api/stream/:id/hls/key", (req, res) => {
  if (!validateStream(req, res)) return;
  const keyPath = path.join(streams.TMP_ROOT, req.params.id, "key.bin");
  res.setHeader("Content-Type", "application/octet-stream");
  res.sendFile(keyPath, (err) => { if (err && !res.headersSent) res.status(404).json({ error: "key not ready" }); });
});
app.get("/api/stream/:id/seg/:name", async (req, res) => {
  if (!validateStream(req, res)) return;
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
  res.sendFile(info.path, (err) => {
    streams.noteSegmentServed(db, req.params.id, seq);
    if (err && !res.headersSent) res.status(404).json({ error: "segment not ready" });
  });
});
app.delete("/api/stream/:id", (req, res) => {
  if (!validateStream(req, res)) return;
  streams.destroyStream(db, req.params.id);
  res.json({ ok: true });
});

// No-JS catalogue for very old browsers (IE, old PlayStation browser, etc.)
// that cannot run the SPA. Plain HTML, proxied posters, public IDs only.
// Shared shell for the no-JS pages. Deliberately IE6-era markup: real
// tables for layout, hex colors only, no flexbox/grid/rgba/webfonts, so
// IE, old console browsers (PS4/3DS) and text browsers all render it.
function legacyEsc(s) {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
function legacyPage(req, title, inner) {
  const css = [
    "body{font-family:Verdana,Arial,sans-serif;font-size:13px;background:#101014;color:#e8e8e8;margin:0;padding:0}",
    "a{color:#7dd3fc}",
    ".wrap{width:760px;margin:0 auto;padding:12px 10px 40px}",
    "table.hdr{width:100%;border-collapse:collapse;border-bottom:2px solid #ff2a6e;margin-bottom:14px}",
    "table.hdr td{padding:6px 4px;vertical-align:middle}",
    ".logo{font-size:22px;font-weight:bold;letter-spacing:3px;color:#fff;text-decoration:none}",
    ".nav a{margin-right:14px;font-weight:bold;text-decoration:none}",
    ".nav a.on{color:#ff2a6e;text-decoration:underline}",
    "input,button,select{font-size:14px;padding:5px 8px;background:#1c1c22;color:#eee;border:1px solid #555}",
    "button{cursor:pointer}",
    "h2{font-size:17px;border-bottom:1px solid #333;padding-bottom:5px;margin:26px 0 12px}",
    "table.grid{width:100%;border-collapse:collapse}",
    "table.grid td{width:25%;padding:8px 6px;vertical-align:top;text-align:center}",
    "table.grid .t{font-weight:bold}",
    "table.grid img{border:1px solid #333}",
    ".meta{color:#9a9aa5;font-size:11px}",
    "table.info{border-collapse:collapse;margin:10px 0 16px}",
    "table.info th{text-align:left;color:#9a9aa5;font-weight:bold;padding:3px 14px 3px 0;vertical-align:top}",
    "table.info td{padding:3px 0}",
    ".box{border:1px solid #333;background:#16161c;padding:12px;margin:14px 0}",
    "video{background:#000;border:1px solid #333}",
    "#legacy-player video{display:block}",
    "#legacy-controls{margin-top:8px}",
    "#lseek{width:280px;vertical-align:middle}",
    "#lstatus{color:#ffd24a;min-height:16px}",
    ".foot{margin-top:36px;border-top:1px solid #333;padding-top:10px;color:#9a9aa5;font-size:11px}",
    ".foot a{margin-right:16px}",
  ].join("\n");
  const q = legacyEsc(String(req.query.q || "").slice(0, 80));
  const kind = ["", "movie", "tv", "anime"].includes(String(req.query.kind || "")) ? String(req.query.kind || "") : "";
  const on = (k) => (kind === k && !q ? ' class="on"' : "");
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta http-equiv="X-UA-Compatible" content="IE=edge"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${legacyEsc(title)} - Jetsam (text version)</title>
<style>${css}</style>
</head><body>
<div class="wrap">
<table class="hdr" role="presentation"><tr>
<td><a class="logo" href="/legacy">JETSAM</a></td>
<td class="nav"><a href="/legacy"${on("")}>All</a><a href="/legacy?kind=movie"${on("movie")}>Movies</a><a href="/legacy?kind=tv"${on("tv")}>TV Shows</a><a href="/legacy?kind=anime"${on("anime")}>Anime</a></td>
<td align="right"><form method="get" action="/legacy"><input type="text" name="q" value="${q}" size="16" aria-label="Search title"><button type="submit">Search</button></form></td>
</tr></table>
${httpBanner(req)}
${inner}
<div class="foot"><a href="/legacy">Catalogue</a><a href="/">Modern site</a><a href="/terms">Terms</a><a href="/privacy">Privacy</a><a href="/dmca">DMCA</a><span>Text version for older browsers. No account needed to browse.</span></div>
</div>
</body></html>`;
}
function legacyGrid(title, rows) {
  if (!rows.length) return `<h2>${legacyEsc(title)}</h2><p>No titles found here yet.</p>`;
  let cells = "";
  rows.forEach((r, i) => {
    let meta = {};
    try { meta = JSON.parse(r.meta || "{}"); } catch (_) {}
    const rating = r.rating != null ? ` &middot; &#9733; ${Number(r.rating) <= 1 ? (Number(r.rating) * 10).toFixed(1) : Number(r.rating).toFixed(1)}` : "";
    const age = meta.ageRating ? ` &middot; ${legacyEsc(meta.ageRating)}` : "";
    const year = r.year ? ` (${legacyEsc(r.year)})` : "";
    const poster = r.poster && r.public_id
      ? `<a href="/legacy/watch/${encodeURIComponent(r.public_id)}"><img src="/api/image?id=${encodeURIComponent(r.public_id)}&amp;format=jpg" width="90" height="135" alt=""></a><br>`
      : "";
    cells += `<td>${poster}<a class="t" href="/legacy/watch/${encodeURIComponent(r.public_id)}">${legacyEsc(r.title)}</a><br><span class="meta">${legacyEsc(year.replace(/[()]/g, ""))}${rating}${age}</span></td>`;
    if (i % 4 === 3) cells += "</tr><tr>";
  });
  return `<h2>${legacyEsc(title)}</h2><table class="grid" role="presentation"><tr>${cells}</tr></table>`;
}
app.get("/legacy", (req, res) => {
  const esc = legacyEsc;
  const q = String(req.query.q || "").trim().slice(0, 80);
  const kind = ["movie", "tv", "anime"].includes(String(req.query.kind || "")) ? String(req.query.kind) : "";
  const page = Math.min(50, Math.max(1, parseInt(req.query.page || "1", 10) || 1));
  const cols = "title,year,rating,poster,public_id,meta";
  let inner = "";
  try {
    if (q) {
      const like = `%${q.replace(/[%_]/g, "")}%`;
      const rows = db.prepare(`SELECT ${cols} FROM catalog_cache WHERE public_id IS NOT NULL AND title LIKE ? ORDER BY updated_at DESC LIMIT 40`).all(like);
      inner = `<h1>Results for &quot;${esc(q)}&quot;</h1><p>Text version of the catalogue for older browsers. Pick a title to watch.</p>` + legacyGrid("Titles", rows);
    } else if (kind) {
      const names = { movie: "Movies", tv: "TV Shows", anime: "Anime" };
      const where = kind === "tv" ? "kind='tv' AND source='show'" : `kind='${kind}'`;
      const rows = db.prepare(`SELECT ${cols} FROM catalog_cache WHERE ${where} AND public_id IS NOT NULL ORDER BY updated_at DESC LIMIT 25 OFFSET ?`).all((page - 1) * 24);
      const hasNext = rows.length > 24;
      const shown = rows.slice(0, 24);
      let pager = "";
      if (page > 1) pager += `<a href="/legacy?kind=${kind}&amp;page=${page - 1}">&larr; Newer titles</a> `;
      if (hasNext) pager += `<a href="/legacy?kind=${kind}&amp;page=${page + 1}">Older titles &rarr;</a>`;
      inner = `<h1>${names[kind]}</h1>` + legacyGrid(names[kind], shown) + (pager ? `<p class="box">${pager}</p>` : "");
    } else {
      const movies = db.prepare(`SELECT ${cols} FROM catalog_cache WHERE kind='movie' AND public_id IS NOT NULL ORDER BY updated_at DESC LIMIT 24`).all();
      const shows = db.prepare(`SELECT ${cols} FROM catalog_cache WHERE kind='tv' AND source='show' AND public_id IS NOT NULL ORDER BY updated_at DESC LIMIT 24`).all();
      const anime = db.prepare(`SELECT ${cols} FROM catalog_cache WHERE kind='anime' AND public_id IS NOT NULL ORDER BY updated_at DESC LIMIT 24`).all();
      inner = `<h1>Catalogue</h1><p>Text version of Jetsam for older browsers (IE, game console browsers, text browsers). Video plays inline where the browser supports it; otherwise the MP4 file link opens it in your usual player.</p>`
        + legacyGrid("Movies", movies)
        + legacyGrid("TV Shows", shows)
        + legacyGrid("Anime", anime)
        + `<p><a href="/legacy?kind=movie">All movies &rarr;</a> &middot; <a href="/legacy?kind=tv">All TV shows &rarr;</a> &middot; <a href="/legacy?kind=anime">All anime &rarr;</a></p>`;
    }
  } catch (_) {
    inner = `<h1>Catalogue</h1><p>The catalogue could not be loaded right now. Please try again in a moment.</p>`;
  }
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.send(legacyPage(req, "Catalogue", inner));
});
// Legacy (IE-era) watch page: server-rendered HTML + native <video> fed by
// a transcoded fragmented-MP4 stream, plus a direct MP4 link for browsers
// with no HTML5 video at all. No app JS required. ?src=N picks the Nth
// source (best seeds first) so a dead source can be skipped.
app.get("/legacy/watch/:publicId", async (req, res) => {
  const escH = legacyEsc;
  const publicId = String(req.params.publicId || "").trim();
  const page = (title, inner) => legacyPage(req, title, inner);
  const back = `<p><a href="/legacy">&larr; Back to catalogue</a></p>`;
  if (!/^[A-Za-z0-9_-]{16,80}$/.test(publicId)) {
    return res.status(400).send(page("Jetsam", `<h1>Jetsam</h1><p>Invalid title link.</p>${back}`));
  }
  let item = null;
  try { item = await catalog.getItemByPublicId(db, publicId); } catch (_) {}
  if (!item) return res.status(404).send(page("Title not found", `<h1>Jetsam</h1><p>Title not found.</p>${back}`));
  const pub = publicItem(item, false);
  const magnets = [...(item.magnets || [])]
    .filter((m) => m && /^magnet:\?/i.test(String(m.magnet || "")))
    .sort((a, b) => (b.seeds || 0) - (a.seeds || 0));
  const srcIdx = Math.min(Math.max(0, parseInt(req.query.src || "0", 10) || 0), Math.max(0, magnets.length - 1));
  const magnet = magnets[srcIdx];
  const fmtRating = (r) => (r != null && Number(r) > 0 ? (Number(r) <= 1 ? (Number(r) * 10).toFixed(1) : Number(r).toFixed(1)) : "");
  const infoRows = [];
  if (pub.year) infoRows.push(["Year", escH(pub.year)]);
  const rating = fmtRating(pub.rating);
  if (rating) infoRows.push(["Rating", `&#9733; ${rating} / 10`]);
  if (pub.ageRating) infoRows.push(["Age rating", escH(pub.ageRating)]);
  if (Array.isArray(pub.genres) && pub.genres.length) infoRows.push(["Genre", escH(pub.genres.join(", "))]);
  const runtimeMin = Number(pub.runtime || pub.duration || 0);
  if (runtimeMin > 0) infoRows.push(["Runtime", `${runtimeMin} min`]);
  if (magnets.length > 1) infoRows.push(["Source", `${srcIdx + 1} of ${magnets.length} &middot; ordered by seeds`]);
  const infoTable = infoRows.length
    ? `<table class="info" role="presentation">${infoRows.map(([k, v]) => `<tr><th>${escH(k)}</th><td>${v}</td></tr>`).join("")}</table>`
    : "";
  const head = `<h1>${escH(pub.title)}</h1>${pub.overview ? `<p>${escH(pub.overview)}</p>` : ""}`;
  const posterCell = pub.poster ? `<img src="/api/image?id=${encodeURIComponent(publicId)}&amp;format=jpg" width="120" alt="">` : "";
  const lay = (right) => `<table role="presentation"><tr><td valign="top" style="padding-right:16px">${posterCell}</td><td valign="top">${right}</td></tr></table>`;
  if (!magnet || !magnet.magnet) {
    return res.send(page(pub.title, `${head}${lay(infoTable)}<p>No playable sources found for this title right now. Please try again later.</p>${back}`));
  }
  const start = Math.max(0, Math.floor(Number(req.query.start) || 0));
  const endSid = String(req.query.end || "");
  const endToken = String(req.query.endToken || "");
  if (endSid && endToken && streams.validateToken(db, endSid, endToken)) {
    streams.destroyStream(db, endSid);
  }
  let created = null;
  try {
    created = streams.createStream(db, {
      magnet: magnet.magnet,
      title: pub.title,
      userId: null,
      startPosition: start,
      durationSec: runtimeMin * 60,
    });
  } catch (e) {
    return res.status(503).send(page(pub.title, `${head}${lay(`${infoTable}<p>Playback is busy right now (server full). <a href="/legacy/watch/${encodeURIComponent(publicId)}?src=${srcIdx}">Try again</a></p>`)}${back}`));
  }
  let st = null;
  for (let i = 0; i < 30; i++) {
    st = streams.statusOf(db, created.id);
    if (!st || st.ready || st.status === "error") break;
    await new Promise((r) => setTimeout(r, 500));
  }
  const endForm = `<input type="hidden" name="end" value="${escH(created.id)}"><input type="hidden" name="endToken" value="${escH(created.token)}"><input type="hidden" name="src" value="${srcIdx}">`;
  const nextSrcUrl = `/legacy/watch/${encodeURIComponent(publicId)}?src=${(srcIdx + 1) % magnets.length}&amp;start=${start}&amp;end=${escH(created.id)}&amp;endToken=${escH(created.token)}`;
  // Failure wording only on the failure branch below; the playing view
  // gets the neutral sourceLine so it never claims a working source is
  // "not playing well".
  const otherSource = magnets.length > 1
    ? `<p>Source ${srcIdx + 1} of ${magnets.length} failed to play. <a href="${nextSrcUrl}">Try another source &rarr;</a></p>`
    : "";
  const sourceLine = magnets.length > 1
    ? `<p>Playing source ${srcIdx + 1} of ${magnets.length}. If this one is slow or stops, <a href="${nextSrcUrl}">try another source</a>.</p>`
    : "";
  if (st && st.status === "error") {
    return res.send(page(pub.title, `${head}${lay(`${infoTable}<p>This source failed to start.</p>${otherSource}<p><a href="/legacy/watch/${encodeURIComponent(publicId)}?src=${srcIdx}&amp;start=${start}">Retry this source</a></p>`)}${back}`));
  }
  const totalDur = Math.max(0, Math.floor(Number((st && st.duration) || runtimeMin * 60 || 0)));
  const segTime = streams.SEG_TIME;
  const startChunk = totalDur > 0
    ? Math.min(Math.floor(start / segTime), Math.ceil(totalDur / segTime) - 1)
    : Math.floor(start / segTime);
  const partName = (i) => `part-${String(i).padStart(5, "0")}.mp4`;
  const firstPartUrl = `/legacy-stream/${created.id}/${partName(startChunk)}?t=${encodeURIComponent(created.token)}`;
  const partLabel = totalDur > 0 ? `Part ${startChunk + 1} of ${Math.ceil(totalDur / segTime)}` : `Part ${startChunk + 1}`;
  const posterAttr = pub.poster ? ` poster="/api/image?id=${encodeURIComponent(publicId)}&amp;format=jpg"` : "";
  const inner = `${head}
${lay(infoTable)}
<div id="legacy-player">
<video id="lv1" controls preload="auto" width="640"${posterAttr} src="${firstPartUrl}">
<p>Your browser could not play this video inline. Use the direct part link below.</p>
</video>
<video id="lv2" preload="auto" width="640" style="display:none"></video>
<div class="box" id="legacy-controls">
<button id="lplay" type="button">Play</button>
<span id="ltime">0:00 / 0:00</span>
<input id="lseek" type="range" min="0" max="${totalDur}" step="1" value="${start}" aria-label="Seek">
<button id="lfs" type="button">Fullscreen</button>
<label>Volume <input id="lvol" type="range" min="0" max="1" step="0.05" value="1"></label>
</div>
<p id="lstatus">Loading the first MP4 part...</p>
</div>
<p>Plays as short MP4 parts (about 6 seconds each) so older browsers without HLS can play it. <a href="${firstPartUrl}">Open ${partLabel.toLowerCase()} directly</a> (external player or download).</p>
<script>
(function () {
  var streamId = ${JSON.stringify(created.id)};
  var token = ${JSON.stringify(created.token)};
  var chunkTime = ${segTime};
  var totalDur = ${totalDur};
  var startSec = ${start};
  var lastChunk = totalDur > 0 ? Math.ceil(totalDur / chunkTime) - 1 : 0;
  var idx = Math.floor(startSec / chunkTime);
  if (idx > lastChunk) idx = lastChunk;
  if (idx < 0) idx = 0;
  var pendingOffset = startSec - idx * chunkTime;
  var active = document.getElementById("lv1");
  var standby = document.getElementById("lv2");
  var standbyIdx = -1;
  var seeking = false;
  var playBtn = document.getElementById("lplay");
  var seekEl = document.getElementById("lseek");
  var volEl = document.getElementById("lvol");
  var timeEl = document.getElementById("ltime");
  var statusEl = document.getElementById("lstatus");
  function partUrl(i) {
    var s = "" + i;
    while (s.length < 5) s = "0" + s;
    return "/legacy-stream/" + streamId + "/part-" + s + ".mp4?t=" + encodeURIComponent(token);
  }
  function fmt(sec) {
    sec = Math.max(0, Math.floor(sec || 0));
    var h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), x = sec % 60;
    if (x < 10) x = "0" + x;
    if (h > 0) { if (m < 10) m = "0" + m; return h + ":" + m + ":" + x; }
    return m + ":" + x;
  }
  function msg(t) { if (statusEl) statusEl.innerHTML = t; }
  function pos() { return idx * chunkTime + (active.currentTime || 0); }
  function updateTime() {
    var p = pos();
    if (timeEl) timeEl.innerHTML = fmt(p) + " / " + fmt(totalDur);
    if (seekEl && !seeking) seekEl.value = Math.floor(p);
  }
  function setLabel() { if (playBtn) playBtn.innerHTML = active.paused ? "Play" : "Pause"; }
  function applyVol(el) { try { el.volume = parseFloat(volEl.value); } catch (e) {} }
  function tryPlay(el) {
    try { var pr = el.play(); if (pr && pr.catch) pr.catch(function () {}); } catch (e) {}
  }
  function loadStandby() {
    if (totalDur <= 0 || idx >= lastChunk || standbyIdx === idx + 1) return;
    standbyIdx = idx + 1;
    standby.muted = true;
    standby.src = partUrl(standbyIdx);
    standby.load();
  }
  function swap() {
    if (standbyIdx !== idx + 1) return false;
    var old = active;
    active = standby;
    standby = old;
    idx = standbyIdx;
    standbyIdx = -1;
    active.muted = false;
    applyVol(active);
    active.style.display = "block";
    standby.style.display = "none";
    active.removeAttribute("controls");
    try { standby.pause(); } catch (e) {}
    if (active.currentTime > 0.05) { try { active.currentTime = 0; } catch (e) {} }
    tryPlay(active);
    loadStandby();
    updateTime();
    setLabel();
    return true;
  }
  function bind(el) {
    el.addEventListener("loadedmetadata", function () {
      if (el !== active) return;
      if (pendingOffset > 0) { try { el.currentTime = pendingOffset; } catch (e) {} pendingOffset = 0; }
      msg("Ready. Press Play.");
      updateTime();
      loadStandby();
    });
    el.addEventListener("canplay", function () {
      if (el === standby && standbyIdx === idx + 1 && active.ended) { swap(); return; }
      if (el === active) { updateTime(); loadStandby(); }
    });
    el.addEventListener("play", function () { if (el === active) { setLabel(); msg("Playing part " + (idx + 1) + " of " + (lastChunk + 1) + "."); } });
    el.addEventListener("pause", function () { if (el === active) setLabel(); });
    el.addEventListener("click", function () {
      if (el !== active) return;
      if (active.paused) tryPlay(active); else { try { active.pause(); } catch (e) {} }
      setLabel();
    });
    el.addEventListener("waiting", function () { if (el === active) msg("Buffering part " + (idx + 1) + "..."); });
    el.addEventListener("playing", function () { if (el === active) msg("Playing part " + (idx + 1) + " of " + (lastChunk + 1) + "."); });
    el.addEventListener("error", function () {
      if (el === standby) { standbyIdx = -1; return; }
      if (el !== active) return;
      msg("This MP4 part could not be loaded. Use the direct part link below, or try another source.");
    }, true);
    el.addEventListener("timeupdate", function () {
      if (el !== active) return;
      updateTime();
      var d = el.duration || chunkTime;
      if (idx < lastChunk && standbyIdx === idx + 1 && standby.readyState >= 2 && el.currentTime >= d - 0.35) swap();
    });
    el.addEventListener("ended", function () {
      if (el !== active) return;
      if (idx < lastChunk) {
        if (!swap()) { loadStandby(); msg("Loading next part..."); }
      } else { setLabel(); msg("Finished. Use Play from to watch again."); }
    });
  }
  function jumpTo(sec) {
    seeking = false;
    if (sec < 0) sec = 0;
    if (totalDur > 0 && sec > totalDur) sec = totalDur;
    var target = Math.floor(sec / chunkTime);
    if (target > lastChunk) target = lastChunk;
    var off = sec - target * chunkTime;
    if (target === idx) {
      try { active.currentTime = off; } catch (e) {}
      if (active.paused) tryPlay(active);
      updateTime();
      return;
    }
    idx = target;
    standbyIdx = -1;
    pendingOffset = off;
    try { standby.pause(); } catch (e) {}
    standby.removeAttribute("src");
    standby.load();
    active.src = partUrl(idx);
    active.load();
    tryPlay(active);
    loadStandby();
    msg("Loading part " + (idx + 1) + "...");
    updateTime();
  }
  bind(active);
  bind(standby);
  active.removeAttribute("controls");
  applyVol(active);
  playBtn.onclick = function () {
    if (active.paused) tryPlay(active); else { try { active.pause(); } catch (e) {} }
    setLabel();
  };
  seekEl.oninput = function () { seeking = true; if (timeEl) timeEl.innerHTML = fmt(parseFloat(seekEl.value) || 0) + " / " + fmt(totalDur); };
  seekEl.onchange = function () { jumpTo(parseFloat(seekEl.value) || 0); };
  volEl.onchange = function () { applyVol(active); applyVol(standby); };
  document.getElementById("lfs").onclick = function () {
    var wrap = document.getElementById("legacy-player");
    var fn = wrap.requestFullscreen || wrap.msRequestFullscreen || wrap.webkitRequestFullscreen;
    if (fn) { try { fn.call(wrap); } catch (e) { msg("Fullscreen is not available in this browser."); } }
    else msg("Fullscreen is not available in this browser.");
  };
  updateTime();
  setLabel();
})();
</script>
<form method="get" action="/legacy/watch/${encodeURIComponent(publicId)}">
${endForm}
<label>Play from (seconds) <input name="start" type="number" min="0" value="${start}"></label>
<button type="submit">Restart from here</button>
</form>
${sourceLine}
<p><a href="/legacy">Back to catalogue</a> &middot; <a href="/watch/${encodeURIComponent(publicId)}">Modern player page</a></p>`;
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.send(page(pub.title, inner));
});
// Legacy MP4 parts: short standalone files (H.264 Baseline + AAC-LC,
// faststart moov) served as ordinary files, so Express/sendFile answers
// Range requests with 206 and IE9-11 can play them like any hosted MP4.
// The chunk request waits while the part is cut from the source, exactly
// like an HLS segment request does.
async function serveLegacyChunk(req, res, idxRaw) {
  const token = String(req.query.t || req.headers["x-stream-token"] || "");
  const row = streams.validateToken(db, req.params.id, token);
  if (!row) return res.status(403).send("invalid or expired stream token");
  const idx = parseInt(String(idxRaw || ""), 10);
  try {
    const info = await streams.ensureLegacyChunk(db, req.params.id, idx);
    res.setHeader("Content-Type", "video/mp4");
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0");
    res.sendFile(info.path, (err) => {
      if (err && !res.headersSent) res.status(404).json({ error: "part not ready" });
    });
  } catch (e) {
    res.status(e.status || 503).json({ error: e.code === "STREAM_CANCELLED" ? "stream ended" : "part not ready" });
  }
}
app.get("/legacy-stream/:id/part-:idx.mp4", (req, res) => serveLegacyChunk(req, res, req.params.idx));
// Back-compat: the old single-file URL now serves the requested part
// (?chunk=N, or the part containing ?start=seconds).
app.get("/legacy-stream/:id/movie.mp4", (req, res) => {
  const start = Math.max(0, Number(req.query.start) || 0);
  const idx = req.query.chunk != null ? String(req.query.chunk) : String(Math.floor(start / streams.SEG_TIME));
  serveLegacyChunk(req, res, idx);
});
app.get("/api/subtitles/search", async (req, res) => {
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
app.get("/api/subtitles/:id.vtt", async (req, res) => {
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
// THEMPGUY is the founding admin (users.is_admin, username fallback).
const adminGuards = [requireHttpsForAuth, requireAuth, requireAdmin];
function adminUserRow(id) { return db.prepare("SELECT * FROM users WHERE id=?").get(id); }
function destroyUserStreams(userId) {
  try {
    for (const rt of [...streams.runtime.values()]) {
      if (rt.userId === userId) streams.destroyStream(db, rt.id);
    }
  } catch (_) {}
}
function adminPublicUser(u) {
  return { ...publicUser(u), bannedUntil: u.banned_until || null, banReason: u.ban_reason || "", banned: isBannedUser(u) };
}
app.get("/api/admin/overview", ...adminGuards, (req, res) => {
  const one = (sql, ...params) => { try { const r = db.prepare(sql).get(...params); return r ? Number(r.c) || 0 : 0; } catch (_) { return 0; } };
  const now = Date.now();
  res.json({
    users: one("SELECT COUNT(*) AS c FROM users"),
    admins: one("SELECT COUNT(*) AS c FROM users WHERE is_admin=1"),
    banned: one("SELECT COUNT(*) AS c FROM users WHERE banned_until IS NOT NULL AND banned_until>?", now),
    sessions: one("SELECT COUNT(*) AS c FROM auth_sessions WHERE expires_at>?", now),
    activeStreams: streams.runtime.size,
    ipBlocks: one("SELECT COUNT(*) AS c FROM ip_blocks"),
    suppressions: one("SELECT COUNT(*) AS c FROM dmca_suppressions"),
    catalogItems: one("SELECT COUNT(*) AS c FROM catalog_cache"),
    activity24h: one("SELECT COUNT(*) AS c FROM activity_log WHERE created_at>?", now - 86400000),
    uptimeSec: Math.floor(process.uptime()),
    memoryMb: Math.round(process.memoryUsage().rss / 1048576),
    load1m: Math.round((os.loadavg()[0] || 0) * 100) / 100,
    memFreeMb: Math.round(os.freemem() / 1048576),
    memTotalMb: Math.round(os.totalmem() / 1048576),
  });
});
app.get("/api/admin/users", ...adminGuards, (req, res) => {
  const q = String(req.query.q || "").trim();
  const limit = Math.min(100, Math.max(1, parseInt(req.query.limit || "50", 10) || 50));
  const offset = Math.max(0, parseInt(req.query.offset || "0", 10) || 0);
  const sel = "SELECT u.*, (SELECT MAX(created_at) FROM activity_log a WHERE a.user_id=u.id) AS last_active, (SELECT COUNT(*) FROM auth_sessions s WHERE s.user_id=u.id AND s.expires_at>?) AS sess FROM users u";
  let rows;
  if (q) {
    const like = `%${q.replace(/[%_]/g, "")}%`;
    rows = db.prepare(`${sel} WHERE u.username LIKE ? OR u.email LIKE ? ORDER BY u.created_at DESC LIMIT ? OFFSET ?`).all(Date.now(), like, like, limit, offset);
  } else {
    rows = db.prepare(`${sel} ORDER BY u.created_at DESC LIMIT ? OFFSET ?`).all(Date.now(), limit, offset);
  }
  res.json({
    users: rows.map((r) => ({ ...adminPublicUser(r), lastActive: r.last_active || null, sessions: Number(r.sess) || 0 })),
  });
});
app.get("/api/admin/users/:id", ...adminGuards, (req, res) => {
  const u = adminUserRow(req.params.id);
  if (!u) return res.status(404).json({ error: "User not found" });
  const cnt = (sql, ...p) => { try { const r = db.prepare(sql).get(...p); return r ? Number(r.c) || 0 : 0; } catch (_) { return 0; } };
  const sessions = db.prepare("SELECT created_at,expires_at,ip,ua FROM auth_sessions WHERE user_id=? ORDER BY created_at DESC LIMIT 20").all(u.id);
  const activity = db.prepare("SELECT id,type,title,ip,created_at FROM activity_log WHERE user_id=? ORDER BY created_at DESC LIMIT 20").all(u.id);
  res.json({
    user: adminPublicUser(u),
    stats: {
      history: cnt("SELECT COUNT(*) AS c FROM history WHERE user_id=?", u.id),
      favorites: cnt("SELECT COUNT(*) AS c FROM favorites WHERE user_id=?", u.id),
      watchlist: cnt("SELECT COUNT(*) AS c FROM watchlist WHERE user_id=?", u.id),
      reactions: cnt("SELECT COUNT(*) AS c FROM reactions WHERE user_id=?", u.id),
      watchSeconds: cnt("SELECT total_seconds AS c FROM watch_stats WHERE user_id=?", u.id),
    },
    sessions: sessions.map((s) => ({ createdAt: s.created_at, expiresAt: s.expires_at, ip: s.ip || "", ua: s.ua || "" })),
    activity: activity.map((a) => ({ id: a.id, type: a.type, title: a.title || "", ip: a.ip || "", createdAt: a.created_at })),
  });
});
app.post("/api/admin/users/:id/ban", ...adminGuards, (req, res) => {
  const u = adminUserRow(req.params.id);
  if (!u) return res.status(404).json({ error: "User not found" });
  if (u.id === req.user.id) return res.status(400).json({ error: "You cannot ban yourself" });
  if (isAdminUser(u)) return res.status(400).json({ error: "Cannot ban an admin" });
  const b = req.body || {};
  const days = parseInt(b.days, 10);
  const until = Number.isFinite(days) && days > 0 ? Date.now() + days * 86400000 : 4102444800000;
  const reason = String(b.reason || "").trim().slice(0, 300);
  db.prepare("UPDATE users SET banned_until=?, ban_reason=? WHERE id=?").run(until, reason || null, u.id);
  db.prepare("DELETE FROM auth_sessions WHERE user_id=?").run(u.id);
  destroyUserStreams(u.id);
  logActivity(req.user.id, "admin.banUser", { targetId: u.id, username: u.username, days: Number.isFinite(days) && days > 0 ? days : 0 }, req);
  res.json({ user: { ...adminPublicUser(u), bannedUntil: until, banReason: reason, banned: true } });
});
app.post("/api/admin/users/:id/unban", ...adminGuards, (req, res) => {
  const u = adminUserRow(req.params.id);
  if (!u) return res.status(404).json({ error: "User not found" });
  db.prepare("UPDATE users SET banned_until=NULL, ban_reason=NULL WHERE id=?").run(u.id);
  logActivity(req.user.id, "admin.unbanUser", { targetId: u.id, username: u.username }, req);
  res.json({ user: adminPublicUser({ ...u, banned_until: null, ban_reason: null }) });
});
app.post("/api/admin/users/:id/admin", ...adminGuards, (req, res) => {
  const u = adminUserRow(req.params.id);
  if (!u) return res.status(404).json({ error: "User not found" });
  const want = !!(req.body || {}).isAdmin;
  if (u.id === req.user.id && !want) return res.status(400).json({ error: "You cannot remove your own admin access" });
  db.prepare("UPDATE users SET is_admin=? WHERE id=?").run(want ? 1 : 0, u.id);
  logActivity(req.user.id, "admin.setAdmin", { targetId: u.id, username: u.username, isAdmin: want }, req);
  res.json({ user: adminPublicUser({ ...u, is_admin: want ? 1 : 0 }) });
});
app.post("/api/admin/users/:id/password", ...adminGuards, (req, res) => {
  const u = adminUserRow(req.params.id);
  if (!u) return res.status(404).json({ error: "User not found" });
  if (u.id === req.user.id) return res.status(400).json({ error: "Use account settings to change your own password" });
  const password = String((req.body || {}).password || "");
  if (password.length < 8 || password.length > 200) return res.status(400).json({ error: "Password must be 8+ characters" });
  db.prepare("UPDATE users SET pass_hash=? WHERE id=?").run(hashPassword(password), u.id);
  db.prepare("DELETE FROM auth_sessions WHERE user_id=?").run(u.id);
  logActivity(req.user.id, "admin.resetPassword", { targetId: u.id, username: u.username }, req);
  res.json({ ok: true });
});
app.delete("/api/admin/users/:id", ...adminGuards, (req, res) => {
  const u = adminUserRow(req.params.id);
  if (!u) return res.status(404).json({ error: "User not found" });
  if (u.id === req.user.id) return res.status(400).json({ error: "You cannot delete yourself" });
  if (isAdminUser(u)) return res.status(400).json({ error: "Cannot delete an admin account" });
  destroyUserStreams(u.id);
  // Child rows (sessions, history, favorites, reactions, watchlist,
  // friendships, suggestions, activity, parties) cascade via FK.
  db.prepare("DELETE FROM users WHERE id=?").run(u.id);
  logActivity(req.user.id, "admin.deleteUser", { targetId: u.id, username: u.username }, req);
  res.json({ ok: true });
});
app.get("/api/admin/ip-blocks", ...adminGuards, (req, res) => {
  const rows = db.prepare("SELECT b.value,b.reason,b.created_by,b.created_at,b.expires_at,u.username AS created_by_name FROM ip_blocks b LEFT JOIN users u ON u.id=b.created_by ORDER BY b.created_at DESC LIMIT 500").all();
  res.json({
    blocks: rows.map((r) => ({ value: r.value, reason: r.reason || "", createdBy: r.created_by_name || "", createdAt: r.created_at, expiresAt: r.expires_at || null })),
  });
});
app.post("/api/admin/ip-blocks", ...adminGuards, (req, res) => {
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
  db.prepare("INSERT INTO ip_blocks(value,reason,created_by,created_at,expires_at) VALUES(?,?,?,?,?) ON CONFLICT(value) DO UPDATE SET reason=excluded.reason, created_by=excluded.created_by, created_at=excluded.created_at, expires_at=excluded.expires_at")
    .run(value, reason || null, req.user.id, Date.now(), expires);
  logActivity(req.user.id, "admin.ipBlock", { value, days: Number.isFinite(days) && days > 0 ? days : 0 }, req);
  res.json({ ok: true, value });
});
app.delete("/api/admin/ip-blocks/:value", ...adminGuards, (req, res) => {
  const value = String(req.params.value || "");
  db.prepare("DELETE FROM ip_blocks WHERE value=?").run(value);
  logActivity(req.user.id, "admin.ipUnblock", { value }, req);
  res.json({ ok: true });
});
app.get("/api/admin/dmca", ...adminGuards, (req, res) => {
  const rows = db.prepare("SELECT match_text,note,created_at FROM dmca_suppressions ORDER BY created_at DESC LIMIT 500").all();
  res.json({ suppressions: rows.map((r) => ({ matchText: r.match_text, note: r.note || "", createdAt: r.created_at })) });
});
app.post("/api/admin/dmca", ...adminGuards, (req, res) => {
  const b = req.body || {};
  const matchText = String(b.matchText || "").trim().slice(0, 200);
  if (!matchText) return res.status(400).json({ error: "Title is required" });
  const note = String(b.note || "").trim().slice(0, 300);
  db.prepare("INSERT OR IGNORE INTO dmca_suppressions(match_text,note,created_at) VALUES(?,?,?)").run(matchText, note || null, Date.now());
  logActivity(req.user.id, "admin.suppress", { matchText }, req);
  res.json({ ok: true });
});
app.delete("/api/admin/dmca/:matchText", ...adminGuards, (req, res) => {
  const matchText = String(req.params.matchText || "");
  db.prepare("DELETE FROM dmca_suppressions WHERE match_text=?").run(matchText);
  logActivity(req.user.id, "admin.unsuppress", { matchText }, req);
  res.json({ ok: true });
});
function adminSettingsPayload() {
  return {
    maintenance: getSetting("maintenance", "0") === "1",
    registrationsOpen: getSetting("registrations_open", "1") === "1",
    customTorrentsOpen: getSetting("custom_torrents_open", "1") === "1",
    trailersOpen: getSetting("trailers_open", "1") === "1",
    announcement: getSetting("announcement", ""),
    maxSessions: parseInt(getSetting("max_sessions", "4"), 10) || 4,
    maxEncodes: parseInt(getSetting("max_encodes", "2"), 10) || 2,
    sessionDays: sessionDays(),
  };
}
app.get("/api/admin/settings", ...adminGuards, (req, res) => {
  res.json(adminSettingsPayload());
});
app.post("/api/admin/settings", ...adminGuards, (req, res) => {
  const b = req.body || {};
  if ("maintenance" in b) setSetting("maintenance", b.maintenance ? "1" : "0");
  if ("registrationsOpen" in b) setSetting("registrations_open", b.registrationsOpen ? "1" : "0");
  if ("customTorrentsOpen" in b) setSetting("custom_torrents_open", b.customTorrentsOpen ? "1" : "0");
  if ("trailersOpen" in b) setSetting("trailers_open", b.trailersOpen ? "1" : "0");
  if ("announcement" in b) setSetting("announcement", String(b.announcement || "").slice(0, 500));
  if ("maxSessions" in b) { const v = parseInt(b.maxSessions, 10); if (Number.isFinite(v)) setSetting("max_sessions", String(Math.min(16, Math.max(1, v)))); }
  if ("maxEncodes" in b) { const v = parseInt(b.maxEncodes, 10); if (Number.isFinite(v)) setSetting("max_encodes", String(Math.min(4, Math.max(1, v)))); }
  if ("sessionDays" in b) { const v = parseInt(b.sessionDays, 10); if (Number.isFinite(v)) setSetting("session_days", String(Math.min(365, Math.max(1, v)))); }
  applyRuntimeSettings();
  logActivity(req.user.id, "admin.settings", { keys: Object.keys(b) }, req);
  res.json(adminSettingsPayload());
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
app.delete("/api/admin/streams/:id", ...adminGuards, (req, res) => {
  if (!streams.runtime.has(req.params.id)) return res.status(404).json({ error: "Stream not found" });
  streams.destroyStream(db, req.params.id);
  logActivity(req.user.id, "admin.killStream", { streamId: req.params.id }, req);
  res.json({ ok: true });
});
app.get("/api/admin/activity", ...adminGuards, (req, res) => {
  const limit = Math.min(200, Math.max(1, parseInt(req.query.limit || "100", 10) || 100));
  const rows = db.prepare("SELECT a.id,a.type,a.title,a.meta,a.ip,a.created_at,u.username FROM activity_log a LEFT JOIN users u ON u.id=a.user_id ORDER BY a.created_at DESC LIMIT ?").all(limit);
  res.json({
    activity: rows.map((r) => {
      let meta = {};
      try { meta = JSON.parse(r.meta || "{}"); } catch (_) {}
      return { id: r.id, type: r.type, title: r.title || "", meta, username: r.username || "", ip: r.ip || "", createdAt: r.created_at };
    }),
  });
});

// --- Admin expansion: sessions, parties, catalog, system, user tools ---
app.get("/api/admin/sessions", ...adminGuards, (req, res) => {
  const rows = db.prepare("SELECT s.token_hash,s.user_id,u.username,s.created_at,s.expires_at,s.ip,s.ua FROM auth_sessions s JOIN users u ON u.id=s.user_id WHERE s.expires_at>? ORDER BY s.created_at DESC LIMIT 200").all(Date.now());
  res.json({
    sessions: rows.map((r) => ({ id: r.token_hash, userId: r.user_id, username: r.username, ip: r.ip || "", ua: r.ua || "", createdAt: r.created_at, expiresAt: r.expires_at })),
  });
});
app.delete("/api/admin/sessions/:id", ...adminGuards, (req, res) => {
  const id = String(req.params.id || "");
  const cur = parseCookies(req).jetsam_session || "";
  if (cur && sha256(cur) === id) return res.status(400).json({ error: "Use sign out to end your own session" });
  const info = db.prepare("DELETE FROM auth_sessions WHERE token_hash=?").run(id);
  logActivity(req.user.id, "admin.revokeSession", { session: id.slice(0, 12) }, req);
  res.json({ ok: true, removed: info.changes || 0 });
});
app.post("/api/admin/users", ...adminGuards, (req, res) => {
  const b = req.body || {};
  const username = String(b.username || "").trim();
  const email = String(b.email || "").trim().toLowerCase();
  const password = String(b.password || "");
  if (!/^[a-zA-Z0-9_.-]{3,32}$/.test(username)) return res.status(400).json({ error: "Username must be 3-32 chars: letters, numbers, _ . -" });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return res.status(400).json({ error: "Valid email required" });
  if (password.length < 8 || password.length > 200) return res.status(400).json({ error: "Password must be 8+ characters" });
  const exists = db.prepare("SELECT id FROM users WHERE username=? COLLATE NOCASE OR email=? COLLATE NOCASE").get(username, email);
  if (exists) return res.status(409).json({ error: "Username or email already taken" });
  const info = db.prepare("INSERT INTO users(username,email,pass_hash,created_at) VALUES(?,?,?,?)").run(username, email, hashPassword(password), Date.now());
  const u = adminUserRow(info.lastInsertRowid);
  logActivity(req.user.id, "admin.createUser", { targetId: u.id, username }, req);
  res.status(201).json({ user: adminPublicUser(u) });
});
app.post("/api/admin/users/:id/edit", ...adminGuards, (req, res) => {
  const u = adminUserRow(req.params.id);
  if (!u) return res.status(404).json({ error: "User not found" });
  const b = req.body || {};
  const username = b.username != null ? String(b.username).trim() : u.username;
  const email = b.email != null ? String(b.email).trim().toLowerCase() : u.email;
  if (!/^[a-zA-Z0-9_.-]{3,32}$/.test(username)) return res.status(400).json({ error: "Username must be 3-32 chars: letters, numbers, _ . -" });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return res.status(400).json({ error: "Valid email required" });
  const clash = db.prepare("SELECT id FROM users WHERE (username=? COLLATE NOCASE OR email=? COLLATE NOCASE) AND id<>?").get(username, email, u.id);
  if (clash) return res.status(409).json({ error: "Username or email already taken" });
  db.prepare("UPDATE users SET username=?, email=? WHERE id=?").run(username, email, u.id);
  logActivity(req.user.id, "admin.editUser", { targetId: u.id }, req);
  res.json({ user: adminPublicUser(adminUserRow(u.id)) });
});
app.post("/api/admin/users/:id/logout", ...adminGuards, (req, res) => {
  const u = adminUserRow(req.params.id);
  if (!u) return res.status(404).json({ error: "User not found" });
  if (u.id === req.user.id) return res.status(400).json({ error: "Use sign out to end your own session" });
  db.prepare("DELETE FROM auth_sessions WHERE user_id=?").run(u.id);
  logActivity(req.user.id, "admin.forceLogout", { targetId: u.id, username: u.username }, req);
  res.json({ ok: true });
});
app.get("/api/admin/users/:id/history", ...adminGuards, (req, res) => {
  const u = adminUserRow(req.params.id);
  if (!u) return res.status(404).json({ error: "User not found" });
  const rows = db.prepare("SELECT item_key,kind,title,progress,duration,updated_at FROM history WHERE user_id=? ORDER BY updated_at DESC LIMIT 50").all(u.id);
  res.json({
    history: rows.map((r) => ({ itemKey: r.item_key, kind: r.kind || "", title: r.title || "", progress: r.progress, duration: r.duration, updatedAt: r.updated_at })),
  });
});
app.get("/api/admin/parties", ...adminGuards, (req, res) => {
  const rows = db.prepare("SELECT p.code,p.host_id,u.username AS host_name,p.title,p.kind,p.updated_at,p.created_at,(SELECT COUNT(*) FROM party_participants pp WHERE pp.code=p.code) AS members FROM parties p LEFT JOIN users u ON u.id=p.host_id WHERE p.status='active' ORDER BY p.updated_at DESC LIMIT 200").all();
  res.json({
    parties: rows.map((r) => ({ code: r.code, hostId: r.host_id, host: r.host_name || "", title: r.title || "", kind: r.kind || "", members: Number(r.members) || 0, updatedAt: r.updated_at, createdAt: r.created_at })),
  });
});
app.delete("/api/admin/parties/:code", ...adminGuards, (req, res) => {
  const raw = String(req.params.code || "");
  const code = typeof normalizePartyCode === "function" ? normalizePartyCode(raw) : raw.trim().toUpperCase();
  if (!partyGet(code)) return res.status(404).json({ error: "Party not found" });
  partyEnd(code);
  logActivity(req.user.id, "admin.endParty", { code }, req);
  res.json({ ok: true });
});
app.get("/api/admin/catalog", ...adminGuards, (req, res) => {
  const q = String(req.query.q || "").trim();
  const kind = String(req.query.kind || "").trim();
  const limit = Math.min(100, Math.max(1, parseInt(req.query.limit || "50", 10) || 50));
  const cols = "public_id,key,title,kind,source,year,rating,updated_at";
  let rows;
  if (q) {
    const like = `%${q.replace(/[%_]/g, "")}%`;
    rows = kind
      ? db.prepare(`SELECT ${cols} FROM catalog_cache WHERE title LIKE ? AND kind=? ORDER BY updated_at DESC LIMIT ?`).all(like, kind, limit)
      : db.prepare(`SELECT ${cols} FROM catalog_cache WHERE title LIKE ? ORDER BY updated_at DESC LIMIT ?`).all(like, limit);
  } else {
    rows = kind
      ? db.prepare(`SELECT ${cols} FROM catalog_cache WHERE kind=? ORDER BY updated_at DESC LIMIT ?`).all(kind, limit)
      : db.prepare(`SELECT ${cols} FROM catalog_cache ORDER BY updated_at DESC LIMIT ?`).all(limit);
  }
  res.json({
    items: rows.map((r) => ({ publicId: r.public_id || "", key: r.key, title: r.title, kind: r.kind, source: r.source, year: r.year, rating: r.rating, updatedAt: r.updated_at })),
  });
});
app.delete("/api/admin/catalog/:id", ...adminGuards, (req, res) => {
  const id = String(req.params.id || "");
  const info = db.prepare("DELETE FROM catalog_cache WHERE public_id=? OR key=?").run(id, id);
  if (!info.changes) return res.status(404).json({ error: "Item not found" });
  logActivity(req.user.id, "admin.deleteCatalogItem", { id }, req);
  res.json({ ok: true });
});
app.post("/api/admin/purge-images", ...adminGuards, (req, res) => {
  let removed = 0;
  let bytes = 0;
  try {
    for (const name of fs.readdirSync(IMG_DIR)) {
      if (!/\.(bin|ct|jpg)$/.test(name) && !name.includes(".tmp-")) continue;
      const p = path.join(IMG_DIR, name);
      try {
        const st = fs.statSync(p);
        if (st.isFile()) { fs.unlinkSync(p); removed++; bytes += st.size; }
      } catch (_) {}
    }
  } catch (_) {}
  logActivity(req.user.id, "admin.purgeImages", { removed }, req);
  res.json({ ok: true, removed, bytes });
});
app.get("/api/admin/system", ...adminGuards, (req, res) => {
  let diskFree = null;
  let diskTotal = null;
  try {
    const st = fs.statfsSync("/opt/jetsam");
    diskTotal = Number(st.blocks) * Number(st.bsize);
    diskFree = Number(st.bfree) * Number(st.bsize);
  } catch (_) {}
  let imgFiles = 0;
  let imgBytes = 0;
  try {
    for (const n of fs.readdirSync(IMG_DIR)) {
      try {
        const s = fs.statSync(path.join(IMG_DIR, n));
        if (s.isFile()) { imgFiles++; imgBytes += s.size; }
      } catch (_) {}
    }
  } catch (_) {}
  let integrity = "unknown";
  try {
    const r = db.prepare("PRAGMA quick_check").get();
    integrity = String(Object.values(r || {})[0] || "unknown");
  } catch (e) { integrity = String(e.message || "error"); }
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
app.post("/api/admin/system/vacuum", ...adminGuards, (req, res) => {
  try { db.exec("VACUUM"); } catch (e) { return res.status(500).json({ error: "Vacuum failed" }); }
  logActivity(req.user.id, "admin.vacuum", {}, req);
  res.json({ ok: true });
});
app.get("/api/admin/backup", ...adminGuards, (req, res) => {
  const { execFile } = require("child_process");
  const dbPath = process.env.JETSAM_DB || "/opt/jetsam/data/jetsam.db";
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const out = `/tmp/jetsam-backup-${stamp}.db`;
  logActivity(req.user.id, "admin.backup", {}, req);
  execFile("sqlite3", [dbPath, `.backup ${out}`], (err) => {
    if (err) return res.status(500).json({ error: "Backup failed" });
    res.download(out, `jetsam-backup-${stamp}.db`, () => { try { fs.unlinkSync(out); } catch (_) {} });
  });
});
app.get("/api/admin/subtitles-status", ...adminGuards, (req, res) => {
  res.json({
    opensubtitlesKey: !!process.env.OPENSUBTITLES_API_KEY,
    opensubtitlesUser: !!(process.env.OPENSUBTITLES_USERNAME && process.env.OPENSUBTITLES_PASSWORD),
    subdlKey: !!process.env.SUBDL_API_KEY,
    userAgent: process.env.OPENSUBTITLES_USER_AGENT || "Jetsam v1.0",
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
app.get("/api/admin/stream-errors", ...adminGuards, (req, res) => {
  const rows = db.prepare("SELECT id,title,user_id,created_at,last_seen FROM stream_sessions WHERE status='error' ORDER BY created_at DESC LIMIT 50").all();
  res.json({
    errors: rows.map((r) => ({ id: r.id, title: r.title || "", userId: r.user_id, createdAt: r.created_at, lastSeen: r.last_seen })),
  });
});
app.post("/api/admin/streams/kill-all", ...adminGuards, (req, res) => {
  const ids = [...streams.runtime.keys()];
  for (const id of ids) { try { streams.destroyStream(db, id); } catch (_) {} }
  logActivity(req.user.id, "admin.killAllStreams", { count: ids.length }, req);
  res.json({ ok: true, killed: ids.length });
});

app.use((req, res) => res.status(404).json({ error: "not found" }));
app.use((err, req, res, next) => { console.error(err); res.status(500).json({ error: "server error" }); });

streams.cleanupOrphans(db);
applyRuntimeSettings();
setInterval(() => streams.sweep(db), 5000).unref();
setInterval(() => partySweep(), 5000).unref();
const httpServer = app.listen(PORT, HOST, () => console.log(`Jetsam backend listening on ${HOST}:${PORT}`));

// Real-time keepalive over the same HTTP server/origin. The browser tries
// this first; if the socket drops it silently retries in the background while
// ordinary HTTP heartbeats keep the session alive.
const wss = new WebSocketServer({ noServer: true });
// Separate server for watch-party state fan-out so the stream socket handler
// stays untouched.
const partyWss = new WebSocketServer({ noServer: true });
httpServer.on("upgrade", (req, socket, head) => {
  let url;
  try { url = new URL(req.url, "http://localhost"); } catch (_) { socket.destroy(); return; }
  const pm = url.pathname.match(/^\/api\/party\/([^/]+)\/ws$/);
  if (pm) {
    const code = normalizePartyCode(decodeURIComponent(pm[1]));
    if (!partyGet(code)) { socket.destroy(); return; }
    const cookieUser = currentUser(req);
    let pid = null;
    if (cookieUser) pid = "u:" + cookieUser.id;
    else {
      const g = String(url.searchParams.get("guest") || "").trim();
      if (/^[A-Za-z0-9_-]{8,64}$/.test(g)) pid = "g:" + g;
    }
    if (!pid) { socket.destroy(); return; }
    partyWss.handleUpgrade(req, socket, head, (ws) => partyWss.emit("connection", ws, req, { code, pid }));
    return;
  }
  const m = url.pathname.match(/^\/api\/stream\/([^/]+)\/ws$/);
  if (!m) { socket.destroy(); return; }
  const id = decodeURIComponent(m[1]);
  const token = url.searchParams.get("t") || url.searchParams.get("token") || req.headers["x-stream-token"] || "";
  const row = streams.validateToken(db, id, String(token));
  if (!row) { socket.destroy(); return; }
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req, id));
});
partyWss.on("connection", (ws, req, ctx) => {
  const { code, pid } = ctx;
  const send = (obj) => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(obj)); };
  const client = {
    sendParty(c) { const p = partyPayload(c, pid); if (p) send({ type: "party", party: p }); },
    sendEnded() { send({ type: "ended" }); },
  };
  let set = partyRooms.get(code);
  if (!set) { set = new Set(); partyRooms.set(code, set); }
  set.add(client);
  partyJoin(code, { pid, user: currentUser(req) }, null);
  partyTouch(code, pid);
  client.sendParty(code);
  ws.on("message", (data) => {
    try {
      const msg = JSON.parse(data.toString());
      if (msg.type === "ping") {
        partyTouch(code, pid);
        const party = partyGet(code);
        const hostPid = party && (party.host_pid || "u:" + party.host_id);
        // Host can stream state over the socket without a separate HTTP sync.
        if (party && pid === hostPid && msg.position !== undefined) {
          const now = Date.now();
          db.prepare("UPDATE parties SET position=?, playing=?, rate=?, updated_at=?, host_seen=?, state_version=state_version+1 WHERE code=?")
            .run(Math.max(0, Number(msg.position) || 0), msg.playing ? 1 : 0, Number(msg.rate) || 1, now, now, code);
          partyBroadcast(code);
        }
        send({ type: "pong", serverTime: Date.now() });
      } else if (msg.type === "sync") {
        const party = partyGet(code);
        const hostPid = party && (party.host_pid || "u:" + party.host_id);
        if (party && pid === hostPid) {
          const now = Date.now();
          db.prepare("UPDATE parties SET position=?, playing=?, rate=?, updated_at=?, host_seen=?, state_version=state_version+1 WHERE code=?")
            .run(Math.max(0, Number(msg.position) || 0), msg.playing ? 1 : 0, Number(msg.rate) || 1, now, now, code);
          partyBroadcast(code);
        }
      } else if (msg.type === "chat") {
        const member = db.prepare("SELECT * FROM party_participants WHERE code=? AND pid=?").get(code, pid);
        const body = String(msg.body || "").trim().slice(0, 500);
        if (member && body) {
          db.prepare("INSERT INTO party_chat(code,pid,name,body,created_at) VALUES(?,?,?,?,?)").run(code, pid, member.name, body, Date.now());
          partyBroadcast(code);
        }
      }
    } catch (_) {}
  });
  ws.on("close", () => {
    set.delete(client);
    if (!set.size) partyRooms.delete(code);
  });
});
partyWss.on("error", (error) => console.error("Party WebSocket server error:", error));
wss.on("connection", (ws, req, id) => {
  const send = (obj) => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(obj)); };
  send({ type: "pong", timestamp: Date.now() });
  ws.on("message", (data) => {
    try {
      const msg = JSON.parse(data.toString());
      if (msg.type !== "ping") return;
      const position = Math.max(0, Number(msg.position ?? msg.positionSeg) || 0);
      const duration = Math.max(0, Number(msg.duration) || 0);
      const segmentIndex = msg.segmentIndex !== undefined
        ? Math.max(0, Math.floor(Number(msg.segmentIndex) || 0))
        : Math.floor(position / streams.SEG_TIME);
      streams.heartbeat(db, id, position, duration, segmentIndex, msg.paused);
      const st = streams.statusOf(db, id);
      send({
        type: "pong",
        timestamp: Date.now(),
        position,
        duration: duration || (st ? st.duration : 0),
        segmentIndex,
        segmentCount: st ? st.segmentCount : 0,
      });
    } catch (_) {}
  });
});
wss.on("error", (error) => console.error("WebSocket server error:", error));
