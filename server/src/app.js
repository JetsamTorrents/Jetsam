/* SPDX-License-Identifier: GPL-3.0-or-later */
"use strict";

const express = require("express");
const crypto = require("crypto");
const config = require("./config");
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
const { createSiteSettings } = require("./services/siteSettings");

function wrapAsyncHandler(handler) {
  return function wrappedAsyncHandler(...args) {
    const next = args[handler.length === 4 ? 3 : 2];
    try {
      const result = handler.apply(this, args);
      if (result && typeof result.then === "function") {
        result.catch((error) => {
          if (typeof next === "function") next(error);
          else console.error("Unhandled async route error:", error);
        });
      }
      return result;
    } catch (error) {
      if (typeof next === "function") return next(error);
      throw error;
    }
  };
}

function wrapRouteArgument(argument) {
  if (Array.isArray(argument)) return argument.map(wrapRouteArgument);
  return typeof argument === "function" ? wrapAsyncHandler(argument) : argument;
}

function installAsyncRouteHandlers(app) {
  for (const method of ["get", "post", "put", "patch", "delete", "options", "head"]) {
    const register = app[method].bind(app);
    app[method] = (routePath, ...handlers) => register(routePath, ...handlers.map(wrapRouteArgument));
  }
}

function createApp(db) {
  const app = express();
  installAsyncRouteHandlers(app);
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

  const siteSettings = createSiteSettings(db, streams);
  const { applyRuntimeSettings, getSetting, setSetting } = siteSettings;

  const {
    base32Encode,
    clearSessionCookie,
    consumeRecoveryCode,
    currentTokenHash,
    currentUser,
    hashPassword,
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
    areFriends,
    publicFriend,
    suggestionRow,
  } = socialService;
  const {
    PARTY_HOST_TIMEOUT,
    partyRooms,
    normalizePartyCode,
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
  // Keep this as the composition root, but expose only route dependencies.
  // The route registry narrows this further for each module.
  const routeContext = {
    IMG_DIR,
    config,
    subtitles,
    PARTY_HOST_TIMEOUT,
    addWatchSeconds,
    kidsModeGuard,
    kidsModeEnabled,
    invalidateKidsMode,
    invalidateAllKidsMode,
    kidsModeAllowsPublicId,
    filterKidsRows,
    filterKidsItems,
    isKidsSafePublicId,
    isKidsSafeItem,
    isKidsSafeTrailer,
    adminGuards,
    adminPublicUser,
    adminSettingsPayload,
    adminUserRow,
    applyRuntimeSettings,
    areFriends,
    base32Encode,
    catalog,
    clearSessionCookie,
    consumeRecoveryCode,
    crypto,
    currentTokenHash,
    currentUser,
    customSources,
    db,
    destroyUserStreams,
    getSetting,
    hashPassword,
    ipMatchesBlock,
    isAdminUser,
    isBannedUser,
    logActivity,
    loginChallenges,
    makeRecoveryCodes,
    makeSession,
    normalizePartyCode,
    optionalAuth,
    parseCookies,
    partyBroadcast,
    partyEnd,
    partyGet,
    partyJoin,
    partyPayload,
    partyPostSystem,
    partyPromote,
    partyTouch,
    partyViewer,
    publicFriend,
    publicItems,
    publicUser,
    rateLimit,
    retryAfterSec,
    streamRateKey,
    reactionTotals,
    recommendIds,
    requireAuth,
    requireHttpsForAuth,
    buildHomeGenreRows,
    normalizeAgeRating,
    normalizeHomeGenre,
    normalizeRating,
    publicItem,
    resolvePublicItemKey,
    sessionDays,
    setSessionCookie,
    setSetting,
    sha256,
    storeRecoveryCodes,
    streams,
    suggestionRow,
    verifyPassword,
    verifyTotp,
    streamToken,
  };
  require("./routes")(app, routeContext);

  app.use((req, res) => res.status(404).json({ error: "not found" }));
  app.use((err, req, res, next) => { console.error(err); res.status(500).json({ error: "server error" }); });

  return {
    app,
    applyRuntimeSettings,
    partySweep,
    realtimeContext: {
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
    },
  };
}

module.exports = createApp;
