/* SPDX-License-Identifier: GPL-3.0-or-later */
const express = require("express");
const crypto = require("crypto");
const config = require("./config");
const { db, ready: databaseReady } = require("./database");
const { parseCookies } = require("./utils/cookies");
const { createAuthService } = require("./services/auth");
const { createPartyManager } = require("./services/partyManager");
const { createSocialService } = require("./services/social");
const catalog = require("./services/catalog");
const { createKidsMode, isKidsSafeItem } = require("./services/kidsMode");
const streams = require("./services/streamManager");
const subtitles = require("./services/subtitles");
const { ensureMediaTools } = require("./services/mediaTools");

const app = express();
const { port: PORT, host: HOST } = config.server;
const IMG_DIR = config.paths.images;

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

async function applyRuntimeSettings() {
  try {
    const ms = parseInt(await getSetting("max_sessions", "4"), 10);
    const me = parseInt(await getSetting("max_encodes", "2"), 10);
    if (streams.setLimits) streams.setLimits(ms, me);
  } catch (_) {}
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

const {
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
} = createAuthService({ db, parseCookies, getSetting });
const adminGuards = [requireHttpsForAuth, requireAuth, requireAdmin];

const partyManager = createPartyManager({ db, currentUser });

const socialService = createSocialService({ db });
const {
  reactionTotals,
  recommendIds,
  addWatchSeconds,
  logActivity,
  friendPair,
  areFriends,
  friendPresence,
  publicFriend,
  suggestionRow,
} = socialService;
const {
  PARTY_HOST_TIMEOUT,
  PARTY_MEMBER_TIMEOUT,
  PARTY_EMPTY_TTL,
  partyRooms,
  normalizePartyCode,
  partyGuestId,
  partyViewer,
  partyPayload,
  partyGet,
  partyTouch,
  partyPostSystem,
  partyJoin,
  partyBroadcast,
  partyPromote,
  partyEnd,
  partySweep,
} = partyManager;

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










const routeContext = { IMG_DIR, config, subtitles, PARTY_HOST_TIMEOUT, PARTY_MEMBER_TIMEOUT, PARTY_EMPTY_TTL, partyRooms, addWatchSeconds, kidsModeGuard, kidsModeEnabled, invalidateKidsMode, invalidateAllKidsMode, kidsModeAllowsPublicId, filterKidsRows, filterKidsItems, isKidsSafePublicId, isKidsSafeItem, isKidsSafeTrailer, adminGuards, adminPublicUser, adminSettingsPayload, adminUserRow, applyRuntimeSettings, areFriends, base32Encode, catalog, clearSessionCookie, consumeRecoveryCode, crypto, currentTokenHash, currentUser, db, destroyUserStreams, friendPair, getSetting, hashPassword, ipMatchesBlock, isAdminUser, isBannedUser, logActivity, loginChallenges, makeRecoveryCodes, makeSession, normalizePartyCode, optionalAuth, parseCookies, partyBroadcast, partyEnd, partyGet, partyJoin, partyPayload, partyPostSystem, partyPromote, partyTouch, partyViewer, publicFriend, publicItems, publicUser, rateLimit, retryAfterSec, streamRateKey, reactionTotals, recommendIds, requireAuth, requireHttpsForAuth, buildHomeGenreRows, normalizeAgeRating, normalizeHomeGenre, normalizeRating, publicItem, resolvePublicItemKey, sessionDays, setSessionCookie, setSetting, sha256, storeRecoveryCodes, streamToken, streams, suggestionRow, verifyPassword, verifyTotp };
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

require("./realtime")(httpServer, {
    config,
    currentUser,
    db,
    isKidsSafePublicId,
    kidsModeEnabled,
    normalizePartyCode,
    partyBroadcast,
    partyGet,
    partyJoin,
    partyPayload,
    partyRooms,
    partyTouch,
    streams,
  });
}).catch((error) => {
  console.error("Jetsam failed to start because database initialization failed:", error);
  process.exitCode = 1;
});