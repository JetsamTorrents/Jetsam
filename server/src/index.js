/* SPDX-License-Identifier: GPL-3.0-or-later */
const express = require("express");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { WebSocketServer } = require("ws");
const config = require("./config");
const { db, ready: databaseReady } = require("./database");
const { parseCookies } = require("./utils/cookies");
const catalog = require("./services/catalog");
const { createKidsMode } = require("./services/kidsMode");
const streams = require("./services/streamManager");
const subtitles = require("./services/subtitles");
const { ensureMediaTools } = require("./services/mediaTools");

const app = express();

// Express 4 does not forward rejected async-handler promises automatically.
// Wrap every route/middleware so database failures reach the error middleware.
const asyncHandlerMarker = Symbol("jetsam.asyncHandler");
function wrapAsyncHandler(handler) {
  if (handler[asyncHandlerMarker]) return handler;
  const wrapped = function (...args) {
    const next = args[handler.length === 4 ? 3 : 2];
    try {
      const result = handler.apply(this, args);
      if (result && typeof result.then === "function") {
        result.catch((error) => {
          if (typeof next === "function") next(error);
          else console.error("Unhandled async handler error:", error);
        });
      }
      return result;
    } catch (error) {
      if (typeof next === "function") return next(error);
      throw error;
    }
  };
  Object.defineProperty(wrapped, asyncHandlerMarker, { value: true });
  return wrapped;
}
function wrapRouteArgument(argument) {
  if (Array.isArray(argument)) return argument.map(wrapRouteArgument);
  return typeof argument === "function" ? wrapAsyncHandler(argument) : argument;
}
function wrapAsyncEvent(handler, label) {
  return (...args) => {
    try {
      const result = handler(...args);
      if (result && typeof result.then === "function") {
        result.catch((error) => console.error(label + " failed:", error));
      }
      return result;
    } catch (error) {
      console.error(label + " failed:", error);
    }
  };
}
for (const method of ["use", "get", "post", "put", "patch", "delete", "options", "head"]) {
  const register = app[method].bind(app);
  app[method] = (...args) => {
    if (method === "get" && args.length === 1 && typeof args[0] === "string") return register(...args);
    return register(...args.map(wrapRouteArgument));
  };
}
app.set("trust proxy", 1);
app.set("etag", false);
app.disable("x-powered-by");
const { port: PORT, host: HOST } = config.server;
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
    // Stable source fingerprints only. Release quality, sizes, seed counts,
    // provider internals and magnet links never cross the public API.
    sources: (item.magnets || [])
      .filter((m) => m && /^magnet:\?/i.test(String(m.magnet || "")))
      .sort((a, b) => (Number(b.seeds) || 0) - (Number(a.seeds) || 0))
      .map((m, index) => catalog.sourceEntry(m, index)),
  };
}
async function resolvePublicItemKey(value) {
  const v = String(value || "").trim();
  if (!v) return "";
  if (v.includes(":")) {
    try {
      const row = await db.prepare("SELECT public_id FROM catalog_cache WHERE key=?").get(v);
      if (row && row.public_id) return row.public_id;
    } catch (_) {}
  }
  return v;
}
function publicItems(list, includeMagnets = false) { return (list || []).map((i) => publicItem(i, includeMagnets)); }

const HOME_GENRES = ["Action", "Adventure", "Sci-Fi", "Drama", "Comedy", "Thriller", "Horror", "Animation", "Crime", "Fantasy"];
function normalizeHomeGenre(value) {
  const key = String(value || "").trim().toLowerCase().replace(/[._-]+/g, " ").replace(/\s+/g, " ");
  const aliases = { "sci fi": "Sci-Fi", "science fiction": "Sci-Fi", scifi: "Sci-Fi" };
  return aliases[key] || HOME_GENRES.find((genre) => genre.toLowerCase() === key) || "";
}
function buildHomeGenreRows(items) {
  const source = Array.isArray(items) ? items : [];
  return HOME_GENRES.map((genre) => {
    const rows = [];
    const seen = new Set();
    for (const item of source) {
      if (!(Array.isArray(item.genres) && item.genres.some((value) => normalizeHomeGenre(value) === genre))) continue;
      const identity = String(item.publicId || item.key || item.title || "");
      if (!identity || seen.has(identity)) continue;
      seen.add(identity);
      rows.push(item);
      if (rows.length === 20) break;
    }
    return { genre, items: rows };
  }).filter((row) => row.items.length >= 4);
}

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
async function applyRuntimeSettings() {
  try {
    const ms = parseInt(await getSetting("max_sessions", "4"), 10);
    const me = parseInt(await getSetting("max_encodes", "2"), 10);
    if (streams.setLimits) streams.setLimits(ms, me);
  } catch (_) {}
}
function requireAdmin(req, res, next) {
  if (!isAdminUser(req.user)) return res.status(403).json({ error: "Admin required" });
  next();
}
async function getSetting(key, fallback) {
  try {
    const r = await db.prepare("SELECT value FROM site_settings WHERE key=?").get(key);
    return r ? r.value : fallback;
  } catch (_) { return fallback; }
}
async function setSetting(key, value) {
  await db.prepare("INSERT INTO site_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(key, String(value ?? ""));
}

const kidsMode = createKidsMode({ db, getSetting, currentUser, parseCookies, normalizeAgeRating });
const {
  enabled: kidsModeEnabled,
  safePublicId: isKidsSafePublicId,
  allowsPublicId: kidsModeAllowsPublicId,
  filterRows: filterKidsRows,
  filterItems: filterKidsItems,
  safeTrailer: isKidsSafeTrailer,
  middleware: kidsModeGuard,
  invalidate: invalidateKidsMode,
  invalidateAll: invalidateAllKidsMode,
} = kidsMode;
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
function httpBanner(req) {
  if (isRequestHttps(req)) return "";
  return `<div style="background:#b91c1c;color:#fff;padding:12px 16px;border-radius:8px;margin-bottom:18px;font-size:14px;line-height:1.5">
<strong>Unsecure connection.</strong> You are using HTTP, so anyone on your network may be able to see what you watch and your session can be tracked. Login and signup are disabled over HTTP. If your device supports it, use the secure version: <a href="${config.publicUrl}" style="color:#fff;text-decoration:underline">${config.publicUrl}</a></div>`;
}



// Public site settings for the frontend (announcement banner, maintenance
// notice, registration state). Values are admin-controlled toggles/text.







// Account settings: sessions, credentials, deletion. All HTTPS-auth-gated.
function currentTokenHash(req) {
  const token = parseCookies(req).jetsam_session;
  return token ? sha256(token) : "";
}







// --- Two-factor authentication (TOTP + recovery codes) ---









function seoEscape(value) {
  return String(value ?? "").replace(/[&<>"']/g, function (char) {
    return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char];
  });
}

function seoDocument(options) {
  const safeLd = JSON.stringify(options.jsonLd || {}).replace(/</g, "\\u003c");
  const imageMeta = options.image
    ? '<meta property="og:image" content="' + seoEscape(options.image) + '">' +
      '<meta name="twitter:image" content="' + seoEscape(options.image) + '">'
    : "";
  const html = '<!doctype html><html lang="en"><head>' +
    '<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<meta name="robots" content="' + seoEscape(options.robots || "index,follow") + '">' +
    '<title>' + seoEscape(options.title) + '</title>' +
    '<meta name="description" content="' + seoEscape(options.description) + '">' +
    '<link rel="canonical" href="' + seoEscape(options.canonical) + '">' +
    '<meta property="og:type" content="website">' +
    '<meta property="og:title" content="' + seoEscape(options.title) + '">' +
    '<meta property="og:description" content="' + seoEscape(options.description) + '">' +
    '<meta property="og:url" content="' + seoEscape(options.canonical) + '">' +
    imageMeta +
    '<meta name="twitter:card" content="' + (options.image ? "summary_large_image" : "summary") + '">' +
    '<meta name="twitter:title" content="' + seoEscape(options.title) + '">' +
    '<meta name="twitter:description" content="' + seoEscape(options.description) + '">' +
    '<script type="application/ld+json">' + safeLd + '</script>' +
    '<style>body{margin:0;background:#0b0c12;color:#f4f5f8;font:16px/1.65 system-ui,sans-serif}main{max-width:980px;margin:0 auto;padding:32px 20px}h1{font-size:clamp(2rem,5vw,3.2rem);line-height:1.12}h2{margin-top:2rem}a{color:#5dddf0}li{margin:.55rem 0}.meta{color:#aeb3c0}.poster{max-width:180px;border-radius:10px}</style>' +
    '</head><body><main>' + options.body +
    '<footer><p>Jetsam is a public torrent metadata index. Playback is assembled from peers on demand and is not permanently hosted.</p>' +
    '<nav><a href="/">Home</a> <a href="/browse/movie">Movies</a> <a href="/browse/tv">TV</a> <a href="/browse/anime">Anime</a> <a href="/terms">Terms</a> <a href="/privacy">Privacy</a> <a href="/dmca">DMCA</a> <a href="/llms.txt">LLM summary</a></nav>' +
    '</footer></main></body></html>';
  return html;
}

app.get("/api/seo-page/home", kidsModeGuard, async (req, res) => {
  try {
    const home = await catalog.getHome(db);
    const sections = [
      { kind: "movie", title: "Movies", items: filterKidsItems(home.movies, req) },
      { kind: "tv", title: "TV shows", items: filterKidsItems(home.tv, req) },
      { kind: "anime", title: "Anime", items: filterKidsItems(home.anime, req) },
    ];
    const listElements = [];
    const htmlSections = sections.map(function (section) {
      const items = section.items.filter(function (item) { return item.publicId; }).slice(0, 40);
      const links = items.map(function (item) {
        const path = item.kind === "movie" ? "watch" : "show";
        const href = "/" + path + "/" + encodeURIComponent(item.publicId);
        const year = item.year ? " (" + seoEscape(item.year) + ")" : "";
        const overview = item.overview ? "<p>" + seoEscape(String(item.overview).slice(0, 360)) + "</p>" : "";
        listElements.push({
          "@type": "ListItem",
          position: listElements.length + 1,
          name: String(item.title || ""),
          url: "https://jetsam.of.to" + href,
        });
        return '<li><a href="' + seoEscape(href) + '">' + seoEscape(item.title) + year + '</a>' + overview + '</li>';
      }).join("");
      return '<section><h2>' + section.title + '</h2>' + (links ? "<ul>" + links + "</ul>" : "<p>Catalogue refreshing.</p>") + "</section>";
    }).join("");
    const body = '<header><h1>Jetsam: Movies, TV and Anime Index</h1>' +
      '<p>Browse a searchable index of movies, television series and anime with metadata, episode guides and on-demand peer-assembled playback.</p></header>' +
      '<nav><a href="/browse/movie">Browse movies</a> <a href="/browse/tv">Browse TV</a> <a href="/browse/anime">Browse anime</a></nav>' +
      htmlSections;
    const document = seoDocument({
      title: "Jetsam: Movies, TV and Anime Index",
      description: "Browse movies, TV shows and anime with metadata, episode guides and on-demand playback assembled from public peers.",
      canonical: "https://jetsam.of.to/",
      body,
      robots: home.warming ? "noindex,follow" : "index,follow",
      jsonLd: [
        { "@context": "https://schema.org", "@type": "WebSite", name: "Jetsam", url: "https://jetsam.of.to/" },
        { "@context": "https://schema.org", "@type": "ItemList", itemListElement: listElements },
      ],
    });
    res.setHeader("Cache-Control", "public, max-age=60, s-maxage=180, stale-while-revalidate=600");
    if (home.warming) res.setHeader("Retry-After", "5");
    res.status(home.warming ? 503 : 200).type("html").send(document);
  } catch (error) {
    const document = seoDocument({
      title: "Jetsam catalogue is refreshing",
      description: "The Jetsam catalogue is temporarily refreshing. Please retry shortly.",
      canonical: "https://jetsam.of.to/",
      body: '<h1>Jetsam catalogue is refreshing</h1><p>The catalogue is temporarily unavailable. Please retry shortly.</p><p><a href="/">Retry Jetsam</a></p>',
      robots: "noindex,follow",
    });
    res.setHeader("Retry-After", "5");
    res.status(503).type("html").send(document);
  }
});

app.get("/api/seo-page/item/:publicId", kidsModeGuard, async (req, res) => {
  const publicId = String(req.params.publicId || "").trim();
  if (!/^[A-Za-z0-9_-]{16,80}$/.test(publicId)) {
    return res.status(400).type("text/plain").send("Invalid item identifier.");
  }
  try {
    const item = await catalog.getItemByPublicId(db, publicId);
    if (!item || (req.kidsModeEnabled && !(await isKidsSafePublicId(publicId)))) {
      const missing = seoDocument({
        title: "Title not found · Jetsam",
        description: "This title is not present in the current Jetsam catalogue.",
        canonical: "https://jetsam.of.to/",
        body: '<h1>Title not found</h1><p>This title is not present in the current Jetsam catalogue.</p><p><a href="/">Browse Jetsam</a></p>',
        robots: "noindex,follow",
      });
      return res.status(404).type("html").send(missing);
    }
    const pub = publicItem(item, false);
    const path = pub.kind === "movie" ? "watch" : "show";
    const canonical = "https://jetsam.of.to/" + path + "/" + encodeURIComponent(publicId);
    const title = String(pub.title || "Title") + (pub.year ? " (" + pub.year + ")" : "") + " · Jetsam";
    const description = String(pub.overview || "Browse details, episode information and playback sources for " + pub.title + " on Jetsam.").slice(0, 300);
    const image = pub.poster ? "https://jetsam.of.to" + pub.poster + (req.kidsModeEnabled ? "&kids=1" : "") : "";
    const metadata = [pub.year, pub.kind ? pub.kind.toUpperCase() : "", ...(pub.genres || [])].filter(Boolean).map(seoEscape).join(" · ");
    const episodes = (pub.episodeList || []).slice(0, 100).map(function (episode) {
      return "<li>" + seoEscape(episode.label || episode.title || "Episode") + ": " + seoEscape(episode.title || "") + "</li>";
    }).join("");
    const body = '<article><h1>' + seoEscape(pub.title) + '</h1><p class="meta">' + metadata + '</p>' +
      (image ? '<p><img class="poster" src="' + seoEscape(image) + '" alt="' + seoEscape(pub.title) + ' poster"></p>' : "") +
      '<p>' + seoEscape(description) + '</p>' +
      (episodes ? '<h2>Episodes</h2><ul>' + episodes + '</ul>' : "") +
      '<p><a href="' + seoEscape("/" + path + "/" + encodeURIComponent(publicId)) + '">Open ' + seoEscape(pub.title) + ' on Jetsam</a></p></article>';
    const document = seoDocument({
      title,
      description,
      canonical,
      image,
      body,
      jsonLd: {
        "@context": "https://schema.org",
        "@type": pub.kind === "movie" ? "Movie" : "TVSeries",
        name: pub.title,
        description: pub.overview || undefined,
        image: image || undefined,
        url: canonical,
        genre: pub.genres && pub.genres.length ? pub.genres : undefined,
        datePublished: pub.year ? String(pub.year) : undefined,
      },
    });
    res.setHeader("Cache-Control", "public, max-age=300, s-maxage=600, stale-while-revalidate=3600");
    res.type("html").send(document);
  } catch (error) {
    res.status(503).setHeader("Retry-After", "5");
    res.type("text/plain").send("Catalogue temporarily unavailable.");
  }
});

app.get("/api/seo/sitemap", kidsModeGuard, async (req, res) => {
  try {
    const rows = await db.prepare(
      "SELECT DISTINCT public_id, kind, updated_at, meta FROM catalog_cache WHERE public_id IS NOT NULL AND public_id<>'' ORDER BY updated_at DESC LIMIT 5000",
    ).all();
    const filteredRows = await filterKidsRows(rows, req, "public_id");
    const seen = new Set();
    const entries = [];
    for (const row of filteredRows) {
      const id = String(row.public_id || "");
      if (!/^[A-Za-z0-9_-]{16,80}$/.test(id) || seen.has(id)) continue;
      seen.add(id);
      const path = row.kind === "movie" ? "watch" : "show";
      const loc = "https://jetsam.of.to/" + path + "/" + encodeURIComponent(id);
      const updated = Number(row.updated_at);
      const lastmod = Number.isFinite(updated) && updated > 0
        ? "<lastmod>" + new Date(updated).toISOString() + "</lastmod>" : "";
      entries.push("<url><loc>" + seoEscape(loc) + "</loc>" + lastmod + "</url>");
    }
    const xml = '<?xml version="1.0" encoding="UTF-8"?>' +
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
      '<url><loc>https://jetsam.of.to/</loc></url>' + entries.join("") + "</urlset>";
    res.setHeader("Cache-Control", "public, max-age=300, s-maxage=900");
    res.type("application/xml").send(xml);
  } catch (error) {
    res.status(503).type("text/plain").send("Sitemap temporarily unavailable.");
  }
});

app.get("/api/catalog/home", kidsModeGuard, async (req, res) => {
  const deadline = setTimeout(() => {
    if (res.headersSent) return;
    res.setHeader("Retry-After", "5");
    res.status(503).json({
      error: "catalog warming",
      warming: true,
      movies: [],
      genreRows: [],
      tv: [],
      anime: [],
      generatedAt: Date.now(),
    });
  }, 8000);

  const homeApiStarted = Date.now();
  try {
    const home = await catalog.getHome(db);
    const homeDataReady = Date.now();
    if (res.headersSent) return;
    // Deliberately do not forward upstream error strings: they can contain
    // internal/blocked host names. The client only needs the three rails.
    const movies = filterKidsItems(home.movies, req);
    const tv = filterKidsItems(home.tv, req);
    const anime = filterKidsItems(home.anime, req);
    const payload = {
      // Home only needs a small trending strip plus bounded genre shelves.
      // Full results stay available through the paginated browse endpoint.
      movies: publicItems((movies || []).slice(0, 20)),
      genreRows: buildHomeGenreRows(movies).map((row) => ({ genre: row.genre, items: publicItems(row.items) })),
      tv: publicItems((tv || []).slice(0, 20)),
      anime: publicItems((anime || []).slice(0, 20)),
      generatedAt: home.generatedAt,
      warming: !!home.warming,
      stale: !!home.stale,
    };
    const homePayloadReady = Date.now();
    res.once("finish", () => console.info(`[HomeAPI] getHome=${homeDataReady-homeApiStarted}ms map=${homePayloadReady-homeDataReady}ms finish=${Date.now()-homeApiStarted}ms bytes=${Buffer.byteLength(JSON.stringify(payload))} movies=${payload.movies.length} tv=${payload.tv.length} anime=${payload.anime.length}`));
    res.once("close", () => { if (!res.writableFinished) console.warn(`[HomeAPI] client closed after ${Date.now()-homeApiStarted}ms`); });
    res.json(payload);
    // Poster warming spawns multiple FFmpeg WebP encoders. It must never run
    // on the critical path of the public catalogue API. Keep it opt-in until
    // a bounded background worker is implemented.
    if (process.env.JETSAM_HOME_IMAGE_WARMING === "true") {
      setTimeout(() => { void warmHomeImages(home); }, 15000).unref();
    }
  } catch (e) {
    if (!res.headersSent) {
      res.status(503).json({
        error: "catalog unavailable",
        warming: true,
        movies: [],
        tv: [],
        anime: [],
        generatedAt: Date.now(),
      });
    }
  } finally {
    clearTimeout(deadline);
  }
});
// Browse-all pages behind Home's "View all" links: one upstream page per call.
app.get("/api/catalog/browse", kidsModeGuard, async (req, res) => {
  const kindRaw = String(req.query.kind || "").toLowerCase();
  const kind = kindRaw === "movies" || kindRaw === "movie" ? "movie" : kindRaw === "tv" ? "tv" : kindRaw === "anime" ? "anime" : "";
  if (!kind) return res.status(400).json({ error: "kind movie|tv|anime required" });
  try {
    const r = await catalog.browseCatalog(db, kind, req.query.page, req.query.limit);
    const items = filterKidsItems(r.items, req);
    res.json({ kind: r.kind, page: r.page, hasMore: r.hasMore, items: publicItems(items) });
  } catch (e) {
    res.status(502).json({ error: "catalog unavailable", items: [], hasMore: false });
  }
});
app.get("/api/search", kidsModeGuard, async (req, res) => {
  const q = String(req.query.q || "").trim();
  const kind = String(req.query.kind || "all").toLowerCase();
  if (!q) return res.status(400).json({ error: "q required" });
  try {
    const found = await catalog.searchAll(db, q, kind);
    res.json({ q, kind, movie: publicItems(filterKidsItems(found.movie, req)), tv: publicItems(filterKidsItems(found.tv, req)), anime: publicItems(filterKidsItems(found.anime, req)) });
  } catch (e) { res.status(502).json({ error: "search unavailable" }); }
});
// Legacy-bookmark redirect helper: accepts an old internal key in the JSON
// body (never in the URL) and returns only the opaque public ID.
app.post("/api/item/resolve", kidsModeGuard, async (req, res) => {
  const publicId = await catalog.resolveKeyToPublicId(db, (req.body || {}).key || (req.body || {}).itemKey || "");
  if (!publicId || !(await kidsModeAllowsPublicId(req, publicId))) return res.status(404).json({ error: "Title not found" });
  res.json({ publicId });
});
app.get("/api/seo/:publicId", kidsModeGuard, async (req, res) => {
  const publicId = String(req.params.publicId || "").trim();
  if (!/^[A-Za-z0-9_-]{16,80}$/.test(publicId)) return res.status(400).json({ error: "invalid item id" });
  try {
    const item = await catalog.getItemByPublicId(db, publicId);
    if (!item || (req.kidsModeEnabled && !isKidsSafeItem(item, normalizeAgeRating))) return res.status(404).json({ error: "Title not found" });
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
app.get("/api/item/:publicId", kidsModeGuard, async (req, res) => {
  const publicId = String(req.params.publicId || "").trim();
  if (!/^[A-Za-z0-9_-]{16,80}$/.test(publicId)) return res.status(400).json({ error: "invalid item id" });
  try {
    const item = await catalog.getItemByPublicId(db, publicId, Math.floor(Number(req.query.ep) || 0) || undefined);
    if (!item || (req.kidsModeEnabled && !isKidsSafeItem(item, normalizeAgeRating))) return res.status(404).json({ error: "Title not found" });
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
// fetched once, resized + WebP-compressed with ffmpeg into the configured image cache directory
// (one .bin file per image), and served from there forever after. The old
// in-memory cache lost everything on restart and served full-size originals.
const IMG_DIR = config.paths.images;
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
      const child = spawn(config.paths.ffmpeg, [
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
      const child = spawn(config.paths.ffmpeg, [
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
app.get("/api/image", kidsModeGuard, async (req, res) => {
  const publicId = String(req.query.id || "").trim();
  const imageKind = String(req.query.type || "").trim() === "backdrop" ? "backdrop" : "poster";
  if (!/^[A-Za-z0-9_-]{16,80}$/.test(publicId)) return res.status(400).json({ error: "id required" });
  if ((req.kidsModeEnabled || String(req.query.kids || "") === "1") && !(await isKidsSafePublicId(publicId))) return res.status(404).end();
  if (String(req.query.kids || "") === "1") { res.setHeader("Cache-Control", "private, no-store"); res.setHeader("Vary", "Cookie"); }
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
      const row = await db.prepare("SELECT poster, meta FROM catalog_cache WHERE public_id=?").get(publicId);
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










// ---------------------------------------------------------------------------
// Plan to watch (watchlist). Registered accounts only: the star on an anime
// card/detail toggles a row here, and Home renders the list above Continue
// watching. The title must exist in the catalogue so stale ids cannot pile up.




// ---------------------------------------------------------------------------
// Reactions (like / dislike) and taste-based recommendations
async function reactionTotals(itemKey) {
  const row = (await db.prepare("SELECT SUM(CASE WHEN value>0 THEN 1 ELSE 0 END) AS likes, SUM(CASE WHEN value<0 THEN 1 ELSE 0 END) AS dislikes FROM reactions WHERE item_key=?").get(itemKey)) || {};
  return { likes: Number(row.likes) || 0, dislikes: Number(row.dislikes) || 0 };
}



// Rank cached titles by how much of the user's own genre/kind profile they
// match. Seeds are explicit likes plus anything actually watched. Pure local
// query: no upstream call, so the row renders instantly.
async function recommendIds(db, userId, limit = 24) {
  const liked = [], watched = [];
  try { liked.push(...(await db.prepare("SELECT item_key FROM reactions WHERE user_id=? AND value>0").all(userId)).map((r) => r.item_key)); } catch (_) {}
  try { watched.push(...(await db.prepare("SELECT item_key FROM history WHERE user_id=? AND progress>=60 ORDER BY updated_at DESC LIMIT 60").all(userId)).map((r) => r.item_key)); } catch (_) {}
  if (!liked.length && !watched.length) return [];
  const seen = new Set([...liked, ...watched]);
  let rows = [];
  try { rows = await db.prepare("SELECT public_id,kind,genres,rating FROM catalog_cache WHERE public_id IS NOT NULL AND kind IN ('movie','tv','anime') AND source IN ('yts','show','anilist','nyaa-show')").all(); } catch (_) { return []; }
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


// ---------------------------------------------------------------------------
// Watch time + leaderboard. total_seconds only ever grows via addWatchSeconds
// from the history heartbeat (clamped per call, catalogue items only), plus
// the one-time history seed in db.js. The board is real accounts only — no
// invented entries — the motivation comes from the gap to the person above.
async function addWatchSeconds(userId, seconds) {
  const s = Math.max(0, Math.floor(Number(seconds) || 0));
  if (!userId || !s) return;
  try {
    await db.prepare(`INSERT INTO watch_stats(user_id,total_seconds,updated_at) VALUES(?,?,?)
      ON CONFLICT(user_id) DO UPDATE SET total_seconds=total_seconds+excluded.total_seconds, updated_at=excluded.updated_at`)
      .run(userId, s, Date.now());
  } catch (_) {}
}
// Per-account activity log: one row per meaningful action, rendered by the
// client from (type, meta) so it localizes properly.
async function logActivity(userId, type, meta, req) {
  if (!userId || !type) return;
  try {
    let title = (meta && meta.title) || "";
    if (!title && meta && meta.itemKey) {
      const r = await db.prepare("SELECT title FROM catalog_cache WHERE public_id=?").get(meta.itemKey);
      if (r) title = r.title || "";
    }
    await db.prepare("INSERT INTO activity_log(user_id,type,title,meta,ip,created_at) VALUES(?,?,?,?,?,?)")
      .run(
      userId,
      type,
      title || null,
      JSON.stringify(meta || {}),
      req ? String(req.ip || "").slice(0, 64) : null,
      Date.now()
    );
  } catch (_) {}
}



// ---------------------------------------------------------------------------
// Friends, title suggestions, and party invites (all registered-only)
// A friendship is a single directed row flipped pending -> accepted; every
// lookup checks both directions so a pair can never end up double-friended.
async function friendPair(a, b) {
  return (await db.prepare("SELECT * FROM friendships WHERE (requester_id=? AND addressee_id=?) OR (requester_id=? AND addressee_id=?)")
    .get(a, b, b, a)) || null;
}
async function areFriends(a, b) {
  const r = await friendPair(a, b);
  return !!(r && r.status === "accepted");
}
async function friendPresence(userId) {
  const now = Date.now();
  try {
    const watch = await db.prepare("SELECT title FROM stream_sessions WHERE user_id=? AND status='active' AND last_seen>? ORDER BY last_seen DESC LIMIT 1")
      .get(userId, now - 90000);
    if (watch) return { online: true, watching: watch.title || null };
  } catch (_) {}
  try {
    const party = await db.prepare("SELECT title FROM party_participants pp JOIN parties p ON p.code=pp.code WHERE pp.user_id=? AND pp.last_seen>? AND p.status='active' LIMIT 1")
      .get(userId, now - 25000);
    if (party) return { online: true, watching: party.title || null };
  } catch (_) {}
  return { online: false, watching: null };
}
async function publicFriend(u) {
  return { id: u.id, username: u.username, ...(await friendPresence(u.id)) };
}







// Title suggestions between friends: pick a catalogue title, send it with an
// optional note, the other person watches it if they want to. Nothing plays
// automatically and nothing is stored beyond the suggestion row itself.
async function suggestionRow(r, mine) {
  const otherId = mine ? r.to_user : r.from_user;
  const other = await db.prepare("SELECT username FROM users WHERE id=?").get(otherId);
  return {
    id: r.id, itemKey: r.item_key, kind: r.kind, title: r.title, poster: r.poster,
    note: r.note || "", status: r.status, createdAt: r.created_at,
    fromUsername: mine ? null : (other && other.username) || null,
    toUsername: mine ? (other && other.username) || null : null,
  };
}




// Party invites live BEFORE /api/party/:code so "invites" is not parsed as a
// party code. Only accepted friends can be invited, and invites expire from
// the inbox after 30 minutes (the party itself may live longer).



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
async function partyViewer(req) {
  const u = await currentUser(req);
  if (u) return { pid: "u:" + u.id, user: u };
  const g = partyGuestId(req);
  if (g) return { pid: "g:" + g, user: null, guest: g };
  return null;
}
async function partyPayload(code, viewerPid) {
  const party = await db.prepare("SELECT * FROM parties WHERE code=? AND status='active'").get(code);
  if (!party) return null;
  const now = Date.now();
  const participants = (await db.prepare("SELECT pid,user_id,name,role,joined_at,last_seen FROM party_participants WHERE code=? ORDER BY joined_at").all(code))
    .map((p) => ({
      pid: p.pid,
      userId: p.user_id,
      name: p.name,
      role: p.role,
      online: now - p.last_seen < PARTY_MEMBER_TIMEOUT,
    }));
  const messages = (await db.prepare("SELECT id,pid,name,body,created_at FROM party_chat WHERE code=? ORDER BY id DESC LIMIT 60").all(code)).reverse()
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
async function partyGet(code) {
  return await db.prepare("SELECT * FROM parties WHERE code=? AND status='active'").get(code);
}
async function partyTouch(code, pid) {
  await db.prepare("UPDATE party_participants SET last_seen=? WHERE code=? AND pid=?").run(Date.now(), code, pid);
}
async function partyPostSystem(code, body) {
  await db.prepare("INSERT INTO party_chat(code,pid,name,body,created_at) VALUES(?,?,?,?,?)").run(code, "system", "Party", body, Date.now());
}
async function partyJoin(code, viewer, name) {
  const party = await partyGet(code);
  if (!party) return;
  const now = Date.now();
  const u = viewer.user;
  const pid = viewer.pid;
  const hostPid = party.host_pid || "u:" + party.host_id;
  const existing = await db.prepare("SELECT * FROM party_participants WHERE code=? AND pid=?").get(code, pid);
  const clean = String(name || (u && u.username) || "Guest").replace(/\s+/g, " ").trim().slice(0, 40) || "Guest";
  const display = u ? u.username : clean;
  if (existing) {
    await db.prepare("UPDATE party_participants SET last_seen=?, name=?, user_id=? WHERE code=? AND pid=?")
      .run(
      now,
      u ? u.username : (clean || existing.name),
      u ? u.id : existing.user_id,
      code,
      pid
    );
  } else {
    const role = pid === hostPid ? "host" : (u ? "member" : "guest");
    await db.prepare("INSERT INTO party_participants(code,pid,user_id,name,role,joined_at,last_seen) VALUES(?,?,?,?,?,?,?)")
      .run(code, pid, u ? u.id : null, display, role, now, now);
    if (role === "member") await partyPostSystem(code, `${display} joined.`);
  }
  if (pid === hostPid) await db.prepare("UPDATE parties SET host_seen=? WHERE code=?").run(now, code);
}
async function partyBroadcast(code) {
  const set = partyRooms.get(code);
  if (!set || !set.size) return;
  for (const client of set) {
    try { await client.sendParty(code); }
    catch (error) { console.error("Party broadcast failed:", error); }
  }
}
async function partyPromote(code, preferredUserId) {
  const party = await partyGet(code);
  if (!party) return false;
  const now = Date.now();
  let cand;
  if (preferredUserId) {
    cand = await db.prepare("SELECT pid,user_id,name FROM party_participants WHERE code=? AND user_id=? AND last_seen>?")
      .get(code, preferredUserId, now - PARTY_MEMBER_TIMEOUT);
  }
  if (!cand) {
    cand = await db.prepare("SELECT pid,user_id,name FROM party_participants WHERE code=? AND user_id IS NOT NULL AND last_seen>? ORDER BY joined_at ASC LIMIT 1")
      .get(code, now - PARTY_MEMBER_TIMEOUT);
  }
  if (!cand) return false;
  await db.prepare("UPDATE parties SET host_id=?, host_pid=?, host_seen=?, state_version=state_version+1, updated_at=? WHERE code=?")
    .run(cand.user_id, cand.pid, now, now, code);
  await db.prepare("UPDATE party_participants SET role='host' WHERE code=? AND pid=?").run(code, cand.pid);
  await db.prepare("UPDATE party_participants SET role='member' WHERE code=? AND pid<>? AND role='host'").run(code, cand.pid);
  await partyPostSystem(code, `${cand.name} is now the host.`);
  await partyBroadcast(code);
  return true;
}
async function partyEnd(code) {
  const party = await partyGet(code);
  // Drop the server-side source with the party: a ended custom party must not
  // keep a member's pasted magnet around, and catalogue parties resolve by key.
  try { await db.prepare("UPDATE parties SET status='ended', magnet=NULL, custom_id=NULL WHERE code=?").run(code); } catch (_) {}
  if (party && party.custom_id && typeof customSources !== "undefined") {
    try { customSources.delete(party.custom_id); } catch (_) {}
  }
  await db.prepare("DELETE FROM party_participants WHERE code=?").run(code);
  await db.prepare("DELETE FROM party_chat WHERE code=?").run(code);
  const set = partyRooms.get(code);
  if (set) {
    for (const client of set) { try { client.sendEnded(); } catch (_) {} }
  }
  partyRooms.delete(code);
}
async function partySweep() {
  const now = Date.now();
  const parties = await db.prepare("SELECT * FROM parties WHERE status='active'").all();
  for (const party of parties) {
    const code = party.code;
    const participants = await db.prepare("SELECT * FROM party_participants WHERE code=?").all(code);
    for (const p of participants) {
      if (now - p.last_seen > 300000) await db.prepare("DELETE FROM party_participants WHERE code=? AND pid=?").run(code, p.pid);
    }
    const hostPid = party.host_pid || "u:" + party.host_id;
    const host = participants.find((p) => p.pid === hostPid);
    const hostAlive = host && now - host.last_seen < PARTY_HOST_TIMEOUT;
    if (hostAlive) {
      await db.prepare("UPDATE parties SET host_seen=? WHERE code=?").run(host.last_seen, code);
      continue;
    }
    // Host stopped pinging. Hand control to a present registered member, else
    // end the party (a party cannot outlive its last accountable host).
    if (await partyPromote(code)) continue;
    await partyEnd(code);
  }
}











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

app.post("/api/custom", optionalAuth, kidsModeGuard, async (req, res) => {
  if (req.kidsModeEnabled) return res.status(403).json({ error: "Custom torrents are unavailable in Kids Mode" });
  if ((await getSetting("custom_torrents_open", "1")) !== "1") return res.status(403).json({ error: "Custom torrents are disabled" });
  if (!(await rateLimit("custom:" + req.ip, 12, 60000))) return res.status(429).json({ error: "Too many custom torrents" });
  const magnet = String((req.body || {}).magnet || "").trim();
  if (!/^magnet:\?xt=urn:btih:[a-z0-9]{32,40}/i.test(magnet)) return res.status(400).json({ error: "invalid magnet link" });
  try {
    const c = customPut({ magnet, title: req.body.title, kind: req.body.kind });
    res.status(201).json({ source: customPublic(c) });
  } catch (e) { res.status(500).json({ error: "could not accept torrent" }); }
});
app.post("/api/custom/torrent", optionalAuth, kidsModeGuard, express.raw({ type: "*/*", limit: "10mb" }), async (req, res) => {
  if (req.kidsModeEnabled) return res.status(403).json({ error: "Custom torrents are unavailable in Kids Mode" });
  if ((await getSetting("custom_torrents_open", "1")) !== "1") return res.status(403).json({ error: "Custom torrents are disabled" });
  if (!(await rateLimit("custom:" + req.ip, 12, 60000))) return res.status(429).json({ error: "Too many custom torrents" });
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
app.get("/api/custom/:id", kidsModeGuard, (req, res) => {
  if (req.kidsModeEnabled) return res.status(403).json({ error: "Custom torrents are unavailable in Kids Mode" });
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
const TRAILER_DIR = config.paths.trailers;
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
    const child = spawn(config.paths.ytDlp, [
      "--no-playlist", "--no-warnings", "-q",
      "-f", "bv*[height<=720][ext=mp4]+ba[ext=m4a]/b[ext=mp4][height<=720]/b[height<=720]",
      "--merge-output-format", "mp4",
      "-o", path.join(TRAILER_DIR, "%(id)s.%(ext)s"),
      `https://www.youtube.com/watch?v=${id}`,
    ], { stdio: ["ignore", "ignore", "pipe"] });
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
  startTrailerJob(id);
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
      title,
      userId: req.user ? req.user.id : null,
      itemKey: streamItemKey || null,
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
app.post("/api/stream/torrent", optionalAuth, kidsModeGuard, express.raw({ type: "*/*", limit: "5mb" }), async (req, res) => {
  if (req.kidsModeEnabled) return res.status(403).json({ error: "Custom torrents are unavailable in Kids Mode" });
  const sk = streamRateKey(req);
  if (!(await rateLimit(sk, 25, 60000))) { res.setHeader("Retry-After", String(await retryAfterSec(sk, 60000))); return res.status(429).json({ error: "Too many stream starts" }); }
  try {
    const startPosition = Math.max(0, Number(req.query.startPosition) || 0);
    const durationSec = Math.max(0, Number(req.query.durationSec) || 0);
    const s = await streams.createStream(db, {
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
function legacyGrid(title, rows, kidsMode = false) {
  if (!rows.length) return `<h2>${legacyEsc(title)}</h2><p>No titles found here yet.</p>`;
  let cells = "";
  rows.forEach((r, i) => {
    let meta = {};
    try { meta = JSON.parse(r.meta || "{}"); } catch (_) {}
    const rating = r.rating != null ? ` &middot; &#9733; ${Number(r.rating) <= 1 ? (Number(r.rating) * 10).toFixed(1) : Number(r.rating).toFixed(1)}` : "";
    const age = meta.ageRating ? ` &middot; ${legacyEsc(meta.ageRating)}` : "";
    const year = r.year ? ` (${legacyEsc(r.year)})` : "";
    const poster = r.poster && r.public_id
      ? `<a href="/legacy/watch/${encodeURIComponent(r.public_id)}"><img src="/api/image?id=${encodeURIComponent(r.public_id)}&amp;format=jpg${kidsMode ? "&amp;kids=1" : ""}" width="90" height="135" alt=""></a><br>`
      : "";
    cells += `<td>${poster}<a class="t" href="/legacy/watch/${encodeURIComponent(r.public_id)}">${legacyEsc(r.title)}</a><br><span class="meta">${legacyEsc(year.replace(/[()]/g, ""))}${rating}${age}</span></td>`;
    if (i % 4 === 3) cells += "</tr><tr>";
  });
  return `<h2>${legacyEsc(title)}</h2><table class="grid" role="presentation"><tr>${cells}</tr></table>`;
}
app.get("/legacy", kidsModeGuard, async (req, res) => {
  const esc = legacyEsc;
  const q = String(req.query.q || "").trim().slice(0, 80);
  const kind = ["movie", "tv", "anime"].includes(String(req.query.kind || "")) ? String(req.query.kind) : "";
  const page = Math.min(50, Math.max(1, parseInt(req.query.page || "1", 10) || 1));
  const cols = "title,year,rating,poster,public_id,meta";
  let inner = "";
  try {
    if (q) {
      const like = `%${q.replace(/[%_]/g, "")}%`;
      const rows = await db.prepare(`SELECT ${cols} FROM catalog_cache WHERE public_id IS NOT NULL AND title LIKE ? ORDER BY updated_at DESC LIMIT 40`).all(like);
      inner = `<h1>Results for &quot;${esc(q)}&quot;</h1><p>Text version of the catalogue for older browsers. Pick a title to watch.</p>` + legacyGrid("Titles", await filterKidsRows(rows, req, "public_id"), req.kidsModeEnabled);
    } else if (kind) {
      const names = { movie: "Movies", tv: "TV Shows", anime: "Anime" };
      const where = kind === "tv" ? "kind='tv' AND source='show'" : `kind='${kind}'`;
      const rows = await db.prepare(`SELECT ${cols} FROM catalog_cache WHERE ${where} AND public_id IS NOT NULL ORDER BY updated_at DESC LIMIT 25 OFFSET ?`).all((page - 1) * 24);
      const hasNext = rows.length > 24;
      const safeRows = await filterKidsRows(rows, req, "public_id");
      const shown = safeRows.slice(0, 24);
      let pager = "";
      if (page > 1) pager += `<a href="/legacy?kind=${kind}&amp;page=${page - 1}">&larr; Newer titles</a> `;
      if (hasNext) pager += `<a href="/legacy?kind=${kind}&amp;page=${page + 1}">Older titles &rarr;</a>`;
      inner = `<h1>${names[kind]}</h1>` + legacyGrid(names[kind], shown, req.kidsModeEnabled) + (pager ? `<p class="box">${pager}</p>` : "");
    } else {
      const movies = await db.prepare(`SELECT ${cols} FROM catalog_cache WHERE kind='movie' AND public_id IS NOT NULL ORDER BY updated_at DESC LIMIT 24`).all();
      const shows = await db.prepare(`SELECT ${cols} FROM catalog_cache WHERE kind='tv' AND source='show' AND public_id IS NOT NULL ORDER BY updated_at DESC LIMIT 24`).all();
      const anime = await db.prepare(`SELECT ${cols} FROM catalog_cache WHERE kind='anime' AND public_id IS NOT NULL ORDER BY updated_at DESC LIMIT 24`).all();
      inner = `<h1>Catalogue</h1><p>Text version of Jetsam for older browsers (IE, game console browsers, text browsers). Video plays inline where the browser supports it; otherwise the MP4 file link opens it in your usual player.</p>`
        + legacyGrid("Movies", await filterKidsRows(movies, req, "public_id"), req.kidsModeEnabled)
        + legacyGrid("TV Shows", await filterKidsRows(shows, req, "public_id"), req.kidsModeEnabled)
        + legacyGrid("Anime", await filterKidsRows(anime, req, "public_id"), req.kidsModeEnabled)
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
app.get("/legacy/watch/:publicId", kidsModeGuard, async (req, res) => {
  const escH = legacyEsc;
  const publicId = String(req.params.publicId || "").trim();
  const page = (title, inner) => legacyPage(req, title, inner);
  const back = `<p><a href="/legacy">&larr; Back to catalogue</a></p>`;
  if (!/^[A-Za-z0-9_-]{16,80}$/.test(publicId)) {
    return res.status(400).send(page("Jetsam", `<h1>Jetsam</h1><p>Invalid title link.</p>${back}`));
  }
  let item = null;
  try { item = await catalog.getItemByPublicId(db, publicId); } catch (_) {}
  if (!item || (req.kidsModeEnabled && !isKidsSafeItem(item, normalizeAgeRating))) return res.status(404).send(page("Title not found", `<h1>Jetsam</h1><p>Title not found.</p>${back}`));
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
  const posterCell = pub.poster ? `<img src="/api/image?id=${encodeURIComponent(publicId)}&amp;format=jpg${req.kidsModeEnabled ? "&amp;kids=1" : ""}" width="120" alt="">` : "";
  const lay = (right) => `<table role="presentation"><tr><td valign="top" style="padding-right:16px">${posterCell}</td><td valign="top">${right}</td></tr></table>`;
  if (!magnet || !magnet.magnet) {
    return res.send(page(pub.title, `${head}${lay(infoTable)}<p>No playable sources found for this title right now. Please try again later.</p>${back}`));
  }
  const start = Math.max(0, Math.floor(Number(req.query.start) || 0));
  const endSid = String(req.query.end || "");
  const endToken = String(req.query.endToken || "");
  if (endSid && endToken && (await streams.validateToken(db, endSid, endToken))) {
    await streams.destroyStream(db, endSid);
  }
  let created = null;
  try {
    created = await streams.createStream(db, {
      magnet: magnet.magnet,
      title: pub.title,
      userId: null,
      itemKey: publicId,
      startPosition: start,
      durationSec: runtimeMin * 60,
    });
  } catch (e) {
    return res.status(503).send(page(pub.title, `${head}${lay(`${infoTable}<p>Playback is busy right now (server full). <a href="/legacy/watch/${encodeURIComponent(publicId)}?src=${srcIdx}">Try again</a></p>`)}${back}`));
  }
  let st = null;
  for (let i = 0; i < 30; i++) {
    st = await streams.statusOf(db, created.id);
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
  const posterAttr = pub.poster ? ` poster="/api/image?id=${encodeURIComponent(publicId)}&amp;format=jpg${req.kidsModeEnabled ? "&amp;kids=1" : ""}"` : "";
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
  const row = await streams.validateToken(db, req.params.id, token);
  if (!row) return res.status(403).send("invalid or expired stream token");
  if (await kidsModeEnabled(req) && (!row.item_key || !(await isKidsSafePublicId(row.item_key)))) {
    await streams.destroyStream(db, req.params.id);
    return res.status(403).send("stream unavailable in Kids Mode");
  }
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
app.get("/legacy-stream/:id/part-:idx.mp4", async (req, res) => await serveLegacyChunk(req, res, req.params.idx));
// Back-compat: the old single-file URL now serves the requested part
// (?chunk=N, or the part containing ?start=seconds).
app.get("/legacy-stream/:id/movie.mp4", async (req, res) => {
  const start = Math.max(0, Number(req.query.start) || 0);
  const idx = req.query.chunk != null ? String(req.query.chunk) : String(Math.floor(start / streams.SEG_TIME));
  await serveLegacyChunk(req, res, idx);
});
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
// THEMPGUY is the founding admin (users.is_admin, username fallback).
const adminGuards = [requireHttpsForAuth, requireAuth, requireAdmin];
async function adminUserRow(id) { return await db.prepare("SELECT * FROM users WHERE id=?").get(id); }
async function destroyUserStreams(userId) {
  try {
    for (const rt of [...streams.runtime.values()]) {
      if (rt.userId === userId) await streams.destroyStream(db, rt.id);
    }
  } catch (_) {}
}
function adminPublicUser(u) {
  return { ...publicUser(u), bannedUntil: u.banned_until || null, banReason: u.ban_reason || "", banned: isBannedUser(u) };
}














async function adminSettingsPayload() {
  return {
    maintenance: (await getSetting("maintenance", "0")) === "1",
    registrationsOpen: (await getSetting("registrations_open", "1")) === "1",
    customTorrentsOpen: (await getSetting("custom_torrents_open", "1")) === "1",
    trailersOpen: (await getSetting("trailers_open", "1")) === "1",
    kidsModeEnforced: (await getSetting("kids_mode_enforced", "0")) === "1",
    announcement: await getSetting("announcement", ""),
    maxSessions: parseInt(await getSetting("max_sessions", "4"), 10) || 4,
    maxEncodes: parseInt(await getSetting("max_encodes", "2"), 10) || 2,
    sessionDays: await sessionDays(),
  };
}






// --- Admin expansion: sessions, parties, catalog, system, user tools ---










const routeContext = { IMG_DIR, config, subtitles, PARTY_HOST_TIMEOUT, addWatchSeconds, kidsModeGuard, kidsModeEnabled, invalidateKidsMode, invalidateAllKidsMode, kidsModeAllowsPublicId, filterKidsRows, filterKidsItems, isKidsSafePublicId, isKidsSafeTrailer, adminGuards, adminPublicUser, adminSettingsPayload, adminUserRow, applyRuntimeSettings, areFriends, base32Encode, catalog, clearSessionCookie, consumeRecoveryCode, crypto, currentTokenHash, currentUser, customSources, db, destroyUserStreams, friendPair, getSetting, hashPassword, ipMatchesBlock, isAdminUser, isBannedUser, logActivity, loginChallenges, makeRecoveryCodes, makeSession, normalizePartyCode, optionalAuth, parseCookies, partyBroadcast, partyEnd, partyGet, partyJoin, partyPayload, partyPostSystem, partyPromote, partyTouch, partyViewer, publicFriend, publicItems, publicUser, rateLimit, reactionTotals, recommendIds, requireAuth, requireHttpsForAuth, resolvePublicItemKey, sessionDays, setSessionCookie, setSetting, sha256, storeRecoveryCodes, streamToken, streams, suggestionRow, verifyPassword, verifyTotp };
require("./routes")(app, routeContext);

app.use((req, res) => res.status(404).json({ error: "not found" }));
app.use((err, req, res, next) => { console.error(err); res.status(500).json({ error: "server error" }); });

databaseReady.then(async () => {
  try {
    await ensureMediaTools(config, { autoDownload: config.mediaTools.autoDownloadFfmpeg });
  } catch (error) {
    console.error("Optional FFmpeg setup failed:", error.message);
  }
  await streams.cleanupOrphans(db);
  await applyRuntimeSettings();
  setInterval(() => { streams.sweep(db).catch((error) => console.error("Stream sweep failed:", error)); }, 5000).unref();
  setInterval(() => { partySweep().catch((error) => console.error("Party sweep failed:", error)); }, 5000).unref();
  const httpServer = app.listen(PORT, HOST, () => console.log(`Jetsam backend listening on ${HOST}:${PORT}`));

// Real-time keepalive over the same HTTP server/origin. The browser tries
// this first; if the socket drops it silently retries in the background while
// ordinary HTTP heartbeats keep the session alive.
const wss = new WebSocketServer({ noServer: true });
// Separate servers keep keepalive, media bytes and party fan-out isolated.
const partyWss = new WebSocketServer({ noServer: true });
const mediaWss = new WebSocketServer({ noServer: true, perMessageDeflate: false, maxPayload: 64 * 1024 });
const mediaSockets = new Map();
httpServer.on("upgrade", wrapAsyncEvent(async (req, socket, head) => {
  let url;
  try { url = new URL(req.url, "http://localhost"); } catch (_) { socket.destroy(); return; }
  const pm = url.pathname.match(/^\/api\/party\/([^/]+)\/ws$/);
  if (pm) {
    const code = normalizePartyCode(decodeURIComponent(pm[1]));
    const party = await partyGet(code);
    if (!party) { socket.destroy(); return; }
    if (await kidsModeEnabled(req) && (party.custom_id || !party.item_key || !(await isKidsSafePublicId(party.item_key)))) { socket.destroy(); return; }
    const cookieUser = await currentUser(req);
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
  const mediaMatch = url.pathname.match(/^\/api\/stream\/([^/]+)\/media-ws$/);
  if (mediaMatch) {
    const origin = String(req.headers.origin || "");
    if (origin && !config.corsOrigins.includes(origin)) { socket.destroy(); return; }
    const id = decodeURIComponent(mediaMatch[1]);
    const token = url.searchParams.get("t") || url.searchParams.get("token") || req.headers["x-stream-token"] || "";
    const row = await streams.validateToken(db, id, String(token));
    if (!row) { socket.destroy(); return; }
    if (await kidsModeEnabled(req) && (!row.item_key || !(await isKidsSafePublicId(row.item_key)))) {
      await streams.destroyStream(db, id);
      socket.destroy();
      return;
    }
    const requestedStart = Number(url.searchParams.get("start") || 0);
    const startAt = Number.isFinite(requestedStart) && requestedStart >= 0 ? Math.min(requestedStart, 86400) : 0;
    mediaWss.handleUpgrade(req, socket, head, (ws) => mediaWss.emit("connection", ws, req, { id, token: String(token), startAt }));
    return;
  }
  const m = url.pathname.match(/^\/api\/stream\/([^/]+)\/ws$/);
  if (!m) { socket.destroy(); return; }
  const id = decodeURIComponent(m[1]);
  const token = url.searchParams.get("t") || url.searchParams.get("token") || req.headers["x-stream-token"] || "";
  const row = await streams.validateToken(db, id, String(token));
  if (!row) { socket.destroy(); return; }
  if (await kidsModeEnabled(req) && (!row.item_key || !(await isKidsSafePublicId(row.item_key)))) {
    await streams.destroyStream(db, id);
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req, id));
}, "HTTP upgrade handler"));
partyWss.on("connection", wrapAsyncEvent(async (ws, req, ctx) => {
  const { code, pid } = ctx;
  const send = (obj) => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(obj)); };
  const client = {
    async sendParty(c) {
      const kidsEnabled = await kidsModeEnabled(req);
      if (kidsEnabled) {
        const party = await partyGet(c);
        if (!party || party.custom_id || !party.item_key || !(await isKidsSafePublicId(party.item_key))) {
          try { ws.close(1008, "Unavailable in Kids Mode"); } catch (_) {}
          return;
        }
      }
      const p = await partyPayload(c, pid);
      if (p) {
        if (kidsEnabled) p.messages = [];
        send({ type: "party", party: p });
      }
    },
    sendEnded() { send({ type: "ended" }); },
  };
  let set = partyRooms.get(code);
  if (!set) { set = new Set(); partyRooms.set(code, set); }
  set.add(client);
  await partyJoin(code, { pid, user: await currentUser(req) }, null);
  await partyTouch(code, pid);
  await client.sendParty(code);
  ws.on("message", wrapAsyncEvent(async (data) => {
    try {
      const msg = JSON.parse(data.toString());
      if (msg.type === "ping") {
        await partyTouch(code, pid);
        const party = await partyGet(code);
        const hostPid = party && (party.host_pid || "u:" + party.host_id);
        // Host can stream state over the socket without a separate HTTP sync.
        if (party && pid === hostPid && msg.position !== undefined) {
          const now = Date.now();
          await db.prepare("UPDATE parties SET position=?, playing=?, rate=?, updated_at=?, host_seen=?, state_version=state_version+1 WHERE code=?")
            .run(
            Math.max(0, Number(msg.position) || 0),
            msg.playing ? 1 : 0,
            Number(msg.rate) || 1,
            now,
            now,
            code
          );
          await partyBroadcast(code);
        }
        send({ type: "pong", serverTime: Date.now() });
      } else if (msg.type === "sync") {
        const party = await partyGet(code);
        const hostPid = party && (party.host_pid || "u:" + party.host_id);
        if (party && pid === hostPid) {
          const now = Date.now();
          await db.prepare("UPDATE parties SET position=?, playing=?, rate=?, updated_at=?, host_seen=?, state_version=state_version+1 WHERE code=?")
            .run(
            Math.max(0, Number(msg.position) || 0),
            msg.playing ? 1 : 0,
            Number(msg.rate) || 1,
            now,
            now,
            code
          );
          await partyBroadcast(code);
        }
      } else if (msg.type === "chat") {
        if (await kidsModeEnabled(req)) return;
        const member = await db.prepare("SELECT * FROM party_participants WHERE code=? AND pid=?").get(code, pid);
        const body = String(msg.body || "").trim().slice(0, 500);
        if (member && body) {
          await db.prepare("INSERT INTO party_chat(code,pid,name,body,created_at) VALUES(?,?,?,?,?)").run(code, pid, member.name, body, Date.now());
          await partyBroadcast(code);
        }
      }
    } catch (_) {}
  }, "Party WebSocket message"));
  ws.on("close", () => {
    set.delete(client);
    if (!set.size) partyRooms.delete(code);
  });
}, "Party WebSocket connection"));
partyWss.on("error", (error) => console.error("Party WebSocket server error:", error));
wss.on("connection", wrapAsyncEvent(async (ws, req, id) => {
  const send = (obj) => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(obj)); };
  send({ type: "pong", timestamp: Date.now() });
  ws.on("message", wrapAsyncEvent(async (data) => {
    try {
      const msg = JSON.parse(data.toString());
      if (msg.type !== "ping") return;
      const position = Math.max(0, Number(msg.position ?? msg.positionSeg) || 0);
      const duration = Math.max(0, Number(msg.duration) || 0);
      const segmentIndex = msg.segmentIndex !== undefined
        ? Math.max(0, Math.floor(Number(msg.segmentIndex) || 0))
        : Math.floor(position / streams.SEG_TIME);
      await streams.heartbeat(db, id, position, duration, segmentIndex, msg.paused);
      const st = await streams.statusOf(db, id);
      send({
        type: "pong",
        timestamp: Date.now(),
        position,
        duration: duration || (st ? st.duration : 0),
        segmentIndex,
        segmentCount: st ? st.segmentCount : 0,
      });
    } catch (_) {}
  }, "Stream WebSocket message"));
}, "Stream WebSocket connection"));
mediaWss.on("connection", wrapAsyncEvent(async (ws, req, ctx) => {
  const { id, token, startAt } = ctx;
  const previous = mediaSockets.get(id);
  if (previous && previous.readyState === previous.OPEN) {
    try { previous.close(4001, "replaced by a newer player"); } catch (_) {}
  }
  mediaSockets.set(id, ws);
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  let nextIndex = Math.floor(startAt / streams.SEG_TIME);
  let lastPosition = startAt;
  let lastAuthAt = 0;
  let missingSegments = 0;
  let generationFailures = 0;
  ws.on("close", () => {
    if (mediaSockets.get(id) === ws) mediaSockets.delete(id);
  });
  ws.on("error", (error) => console.warn("Media WebSocket error:", error.message));

  try {
    while (ws.readyState === ws.OPEN) {
      const rt = streams.runtime.get(id);
      if (!rt || rt.destroyed) {
        try { ws.close(1008, "stream expired"); } catch (_) {}
        break;
      }

      // Revalidate the token and Kids Mode while the socket is open, not just
      // at upgrade time. This mirrors the per-request HLS access checks.
      if (Date.now() - lastAuthAt >= 5000) {
        const freshRow = await streams.validateToken(db, id, token);
        if (!freshRow) {
          try { ws.close(1008, "invalid stream token"); } catch (_) {}
          break;
        }
        if (await kidsModeEnabled(req) && (!freshRow.item_key || !(await isKidsSafePublicId(freshRow.item_key)))) {
          await streams.destroyStream(db, id);
          try { ws.close(1008, "unavailable in Kids Mode"); } catch (_) {}
          break;
        }
        lastAuthAt = Date.now();
      }

      const currentPosition = Math.max(0, Number(rt.currentPosition) || 0);
      // Heartbeats own the playhead. A meaningful jump means the user sought;
      // reconnecting the segment cursor here makes WSS seeking deterministic.
      if (Math.abs(currentPosition - lastPosition) > streams.SEG_TIME * 1.25) {
        nextIndex = Math.floor(currentPosition / streams.SEG_TIME);
      }
      lastPosition = currentPosition;

      if (rt.paused || ws.bufferedAmount > 2 * 1024 * 1024) {
        await wait(rt.paused ? 200 : 100);
        continue;
      }
      if (rt.segmentCount > 0 && nextIndex >= rt.segmentCount) break;

      try {
        const segment = await streams.readDecryptedSegment(db, id, nextIndex);
        if (ws.readyState !== ws.OPEN) break;
        while (ws.readyState === ws.OPEN && ws.bufferedAmount > 2 * 1024 * 1024) await wait(100);
        if (ws.readyState !== ws.OPEN) break;
        await new Promise((resolve, reject) => {
          ws.send(segment.data, { binary: true, compress: false }, (error) => error ? reject(error) : resolve());
        });
        nextIndex += 1;
        missingSegments = 0;
        generationFailures = 0;
        await wait(Math.max(250, Math.min(5000, Number(segment.duration) * 1000 || streams.SEG_TIME * 1000)));
      } catch (error) {
        if (error && error.status === 404) {
          if (rt.segmentCount > 0 && nextIndex >= rt.segmentCount) break;
          if (++missingSegments >= 3) break;
          await wait(400);
          continue;
        }
        if (error && (error.status === 502 || error.status === 503) && ++generationFailures <= 3) {
          await wait(750);
          continue;
        }
        throw error;
      }
    }
    if (ws.readyState === ws.OPEN) ws.close(1000, "stream ended");
  } catch (error) {
    console.error("Media WebSocket stream failed:", error.message);
    if (ws.readyState === ws.OPEN) ws.close(1011, "media stream failed");
  } finally {
    if (mediaSockets.get(id) === ws) mediaSockets.delete(id);
  }
}, "Media WebSocket connection"));
mediaWss.on("error", (error) => console.error("Media WebSocket server error:", error));
wss.on("error", (error) => console.error("WebSocket server error:", error));
}).catch((error) => {
  console.error("Jetsam failed to start because database initialization failed:", error);
  process.exitCode = 1;
});