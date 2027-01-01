/* SPDX-License-Identifier: GPL-3.0-or-later */

import express from "express";
import crypto from "node:crypto";
import config from "./config/index.js";
import { parseCookies } from "./utils/cookies.js";
import streamToken from "./utils/streamToken.js";
import customSources from "./services/customSources.js";
import { createAuthService } from "./services/auth.js";
import { createPartyManager } from "./services/partyManager.js";
import { createSocialService } from "./services/social.js";
import { createAdminService } from "./services/admin.js";
import { createPublicCatalogService } from "./services/publicCatalog.js";
import catalog from "./services/catalog.js";
import { createKidsMode, isKidsSafeItem } from "./services/kidsMode.js";
import streams from "./services/streamManager.js";
import subtitles from "./services/subtitles.js";
import { createSiteSettings } from "./services/siteSettings.js";
import registerRoutes from "./routes/index.js";

function createApp(db) {
  const app = express();
  app.set("trust proxy", config.trustProxy);
  const IMG_DIR = config.paths.images;

  app.use((req, res, next) => {
    res.setHeader("Referrer-Policy", "no-referrer");
    next();
  });

  app.use((req, res, next) => {
    if (!["POST", "PUT", "PATCH", "DELETE"].includes(req.method)) return next();
    const origin = String(req.headers.origin || "").trim();
    const referer = String(req.headers.referer || "").trim();
    const source = origin || (referer ? (() => { try { return new URL(referer).origin; } catch (_) { return ""; } })() : "");
    if (!source) {
      if (parseCookies(req).jetsam_session) return res.status(403).json({ error: "Request source required" });
      return next();
    }
    const allowed = new Set([new URL(config.publicUrl).origin, ...config.corsOrigins]);
    let sameOrigin = "";
    try { sameOrigin = new URL(`${req.protocol}://${req.get("host")}`).origin; } catch (_) {}
    if (sameOrigin) allowed.add(sameOrigin);
    if (!allowed.has(source)) return res.status(403).json({ error: "Cross-origin request rejected" });
    next();
  });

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

  app.use((req, res, next) => {
    const origin = req.headers.origin || "";
    if (config.corsOrigins.includes(origin)) {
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

  // Health remains reachable for monitoring while configured IP blocks are enforced.
  app.use(async (req, res, next) => {
    if (req.path === "/api/health") return next();
    if (await ipBlocked(req.ip)) return res.status(403).json({ error: "Access denied" });
    next();
  });

  // Maintenance mode leaves the admin, auth, health and settings endpoints available.
  app.use(async (req, res, next) => {
    if (!req.path.startsWith("/api/")) return next();
    if (req.path.startsWith("/api/admin") || req.path.startsWith("/api/auth/") || req.path === "/api/health" || req.path === "/api/site-settings") return next();
    if ((await getSetting("maintenance", "0")) === "1" && !isAdminUser(await currentUser(req))) {
      return res.status(503).json({ error: "Site is under maintenance", maintenance: true });
    }
    next();
  });

  app.use(express.json({ limit: "2mb" }));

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
  registerRoutes(app, routeContext);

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

export default createApp;