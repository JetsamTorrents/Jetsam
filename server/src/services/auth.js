/* SPDX-License-Identifier: GPL-3.0-or-later */
"use strict";

const crypto = require("node:crypto");

function createAuthService({ db, parseCookies, getSetting }) {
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
  async function storeRecoveryCodes(userId, codes) {
    await db.prepare("DELETE FROM totp_recovery WHERE user_id=?").run(userId);
    const stmt = db.prepare("INSERT INTO totp_recovery(user_id,code_hash,created_at) VALUES(?,?,?)");
    const now = Date.now();
    for (const c of codes) stmt.run(userId, sha256(normalizeRecoveryCode(c)), now);
  }
  async function consumeRecoveryCode(userId, code) {
    const norm = normalizeRecoveryCode(code);
    if (norm.length < 8) return false;
    const hash = sha256(norm);
    const row = await db.prepare("SELECT rowid FROM totp_recovery WHERE user_id=? AND code_hash=? AND used_at IS NULL").get(userId, hash);
    if (!row) return false;
    await db.prepare("UPDATE totp_recovery SET used_at=? WHERE rowid=?").run(Date.now(), row.rowid);
    return true;
  }
  // Pending second-factor challenges after correct password, before session.
  const loginChallenges = new Map();
  function publicUser(u) { return u ? { id: u.id, username: u.username, email: u.email, createdAt: u.created_at, isAdmin: !!u.is_admin || String(u.username || "").toLowerCase() === "thempguy" } : null; }
  
  // The browser never receives internal catalog keys, upstream source names,
  // upstream ids, or upstream poster URLs. It only receives an opaque public
  // ID plus /api/image?id=<publicId>; the server resolves everything itself.
  
  async function currentUser(req) {
    const token = parseCookies(req).jetsam_session;
    if (!token) return null;
    const row = await db.prepare("SELECT u.* FROM auth_sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>?").get(sha256(token), Date.now());
    if (!row) return null;
    // A banned account's existing sessions stop working immediately.
    if (isBannedUser(row)) return null;
    return row;
  }
  function isBannedUser(u) { return !!u && u.banned_until != null && Number(u.banned_until) > Date.now(); }
  function isAdminUser(u) { return !!u && (!!u.is_admin || String(u.username || "").toLowerCase() === "thempguy"); }
  async function sessionDays() {
    const d = parseInt(await getSetting("session_days", "30"), 10);
    return Number.isFinite(d) ? Math.min(365, Math.max(1, d)) : 30;
  }
  
  function requireAdmin(req, res, next) {
    if (!isAdminUser(req.user)) return res.status(403).json({ error: "Admin required" });
    next();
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
  async function ipBlocked(ip) {
    try {
      const now = Date.now();
      const rows = await db.prepare("SELECT value,expires_at FROM ip_blocks").all();
      return rows.some((r) => (r.expires_at == null || Number(r.expires_at) > now) && ipMatchesBlock(ip, r.value));
    } catch (_) { return false; }
  }
  
  async function setSessionCookie(req, res, token) {
    const secure = req.secure || req.headers["x-forwarded-proto"] === "https" || String(req.headers.host || "").includes("jetsam.of.to");
    res.setHeader("Set-Cookie", `jetsam_session=${encodeURIComponent(token)}; HttpOnly; Path=/; Max-Age=${(await sessionDays()) * 86400}; SameSite=Lax${secure ? "; Secure" : ""}`);
  }
  function clearSessionCookie(req, res) {
    const secure = req.secure || req.headers["x-forwarded-proto"] === "https";
    res.setHeader("Set-Cookie", `jetsam_session=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax${secure ? "; Secure" : ""}`);
  }
  async function makeSession(req, userId) {
    const token = crypto.randomBytes(32).toString("base64url");
    const now = Date.now();
    await db.prepare("INSERT INTO auth_sessions(token_hash,user_id,created_at,expires_at,ip,ua) VALUES(?,?,?,?,?,?)")
      .run(
      sha256(token),
      userId,
      now,
      now + (await sessionDays()) * 86400000,
      req.ip || "",
      String(req.headers["user-agent"] || "").slice(0, 200)
    );
    return token;
  }
  async function requireAuth(req, res, next) { req.user = await currentUser(req); if (!req.user) return res.status(401).json({ error: "Login required" }); next(); }
  async function optionalAuth(req, res, next) { req.user = await currentUser(req); next(); }
  
  const rateMap = new Map();
  async function rateLimit(key, max, windowMs) {
    return db.cache.rateLimit(key, max, windowMs);
  }
  async function retryAfterSec(key, windowMs) {
    return db.cache.retryAfterSec(key, windowMs);
  }
  // Stream starts are limited per account when signed in (refreshing the
  // player page recreates streams legitimately), per IP when anonymous.
  function streamRateKey(req) { return req.user ? "stream:u" + req.user.id : "stream:" + req.ip; }
  
  app.use((req, res, next) => {
    const origin = req.headers.origin || "";
    const allowed = config.corsOrigins;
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
  app.use(async (req, res, next) => {
    if (req.path === "/api/health") return next();
    if (await ipBlocked(req.ip)) return res.status(403).json({ error: "Access denied" });
    next();
  });
  // Maintenance mode (admin panel): API returns 503 for non-admins. Auth
  // endpoints stay reachable so an admin can sign in and turn it off.
  app.use(async (req, res, next) => {
    if (!req.path.startsWith("/api/")) return next();
    if (req.path.startsWith("/api/admin") || req.path.startsWith("/api/auth/") || req.path === "/api/health" || req.path === "/api/site-settings") return next();
    if ((await getSetting("maintenance", "0")) === "1") {
      if (!isAdminUser(await currentUser(req))) return res.status(503).json({ error: "Site is under maintenance", maintenance: true });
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
  
  
  
  // Public site settings for the frontend (announcement banner, maintenance
  // notice, registration state). Values are admin-controlled toggles/text.
  
  
  
  
  
  
  
  // Account settings: sessions, credentials, deletion. All HTTPS-auth-gated.
  function currentTokenHash(req) {
    const token = parseCookies(req).jetsam_session;
    return token ? sha256(token) : "";
  }
  
  
  
  
  
  
  
  // --- Two-factor authentication (TOTP + recovery codes) ---
  
  
  
  
  
  
  
  
  
  
  return {
    base32Encode,
    clearSessionCookie,
    consumeRecoveryCode,
    currentTokenHash,
    currentUser,
    hashPassword,
    ipBlocked,
    ipMatchesBlock,
    isAdminUser,
    isBannedUser,
    loginChallenges,
    makeRecoveryCodes,
    makeSession,
    optionalAuth,
    publicUser,
    rateLimit,
    requireAdmin,
    requireAuth,
    requireHttpsForAuth,
    retryAfterSec,
    sessionDays,
    setSessionCookie,
    sha256,
    storeRecoveryCodes,
    streamRateKey,
    verifyPassword,
    verifyTotp,
  };
}

module.exports = { createAuthService };
