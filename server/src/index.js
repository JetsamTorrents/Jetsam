/* SPDX-License-Identifier: GPL-3.0-or-later */
const express = require("express");
const crypto = require("crypto");
const config = require("./config");
const { db, ready: databaseReady } = require("./database");
const { parseCookies } = require("./utils/cookies");
const streamToken = require("./utils/streamToken");
const customSources = require("./services/customSources");
const { createAuthService } = require("./services/auth");
const { createPartyManager } = require("./services/partyManager");
const { createSocialService } = require("./services/social");
const { createAdminService } = require("./services/admin");
const { createPublicCatalogService } = require("./services/publicCatalog");
const catalog = require("./services/catalog");
const { createKidsMode, isKidsSafeItem } = require("./services/kidsMode");
const streams = require("./services/streamManager");
const subtitles = require("./services/subtitles");
const { ensureMediaTools } = require("./services/mediaTools");

const app = express();
const { port: PORT, host: HOST } = config.server;
const IMG_DIR = config.paths.images;

const publicCatalog = createPublicCatalogService({ db, catalog });
const {
  normalizeRating,
  normalizeAgeRating,
  publicItem,
  resolvePublicItemKey,
  publicItems,
  normalizeHomeGenre,
  buildHomeGenreRows,
} = publicCatalog;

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

const adminService = createAdminService({ db, streams, publicUser, isBannedUser, getSetting, sessionDays });
const {
  adminUserRow,
  destroyUserStreams,
  adminPublicUser,
  adminSettingsPayload,
} = adminService;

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
const routeContext = { IMG_DIR, config, subtitles, PARTY_HOST_TIMEOUT, PARTY_MEMBER_TIMEOUT, PARTY_EMPTY_TTL, partyRooms, addWatchSeconds, kidsModeGuard, kidsModeEnabled, invalidateKidsMode, invalidateAllKidsMode, kidsModeAllowsPublicId, filterKidsRows, filterKidsItems, isKidsSafePublicId, isKidsSafeItem, isKidsSafeTrailer, adminGuards, adminPublicUser, adminSettingsPayload, adminUserRow, applyRuntimeSettings, areFriends, base32Encode, catalog, clearSessionCookie, consumeRecoveryCode, crypto, currentTokenHash, currentUser, customSources, db, destroyUserStreams, friendPair, getSetting, hashPassword, ipMatchesBlock, isAdminUser, isBannedUser, logActivity, loginChallenges, makeRecoveryCodes, makeSession, normalizePartyCode, optionalAuth, parseCookies, partyBroadcast, partyEnd, partyGet, partyJoin, partyPayload, partyPostSystem, partyPromote, partyTouch, partyViewer, publicFriend, publicItems, publicUser, rateLimit, retryAfterSec, streamRateKey, reactionTotals, recommendIds, requireAuth, requireHttpsForAuth, buildHomeGenreRows, normalizeAgeRating, normalizeHomeGenre, normalizeRating, publicItem, resolvePublicItemKey, sessionDays, setSessionCookie, setSetting, sha256, storeRecoveryCodes, streams, suggestionRow, verifyPassword, verifyTotp, streamToken };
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