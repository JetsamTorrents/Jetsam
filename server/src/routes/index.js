/* SPDX-License-Identifier: GPL-3.0-or-later */

import registerSystemRoutes from "./system.js";
import registerKidsModeRoutes from "./kids-mode.js";
import registerAuthRoutes from "./auth.js";
import registerLibraryRoutes from "./library.js";
import registerSocialRoutes from "./social.js";
import registerAdminRoutes from "./admin.js";
import registerAdminSystemRoutes from "./admin-system.js";
import registerLegacyRoutes from "./legacy.js";
import registerCatalogRoutes from "./catalog.js";
import registerMediaRoutes from "./media.js";
import registerSportsRoutes from "./sports.js";

function dependencies(context, names) {
  return Object.fromEntries(names.map((name) => [name, context[name]]));
}

export default function registerRoutes(app, context) {
  registerSystemRoutes(app, dependencies(context, [
    "getSetting",
  ]));
  registerKidsModeRoutes(app, dependencies(context, [
    "db", "getSetting", "invalidateKidsMode", "optionalAuth", "requireHttpsForAuth", "parseCookies",
  ]));
  registerAuthRoutes(app, dependencies(context, [
    "base32Encode", "clearSessionCookie", "consumeRecoveryCode", "crypto", "currentTokenHash",
    "currentUser", "db", "filterKidsRows", "getSetting", "hashPassword", "isBannedUser",
    "kidsModeGuard", "logActivity", "loginChallenges", "makeRecoveryCodes", "makeSession",
    "parseCookies", "publicUser", "rateLimit", "requireAuth", "requireHttpsForAuth",
    "setSessionCookie", "sha256", "storeRecoveryCodes", "verifyPassword", "verifyTotp",
  ]));
  registerLibraryRoutes(app, dependencies(context, [
    "addWatchSeconds", "catalog", "db", "filterKidsRows", "filterKidsItems", "kidsModeGuard",
    "kidsModeAllowsPublicId", "logActivity", "optionalAuth", "publicItems", "reactionTotals",
    "recommendIds", "requireAuth", "resolvePublicItemKey", "streamToken", "streams",
  ]));
  registerSocialRoutes(app, dependencies(context, [
    "PARTY_HOST_TIMEOUT", "areFriends", "catalog", "crypto", "customSources", "db", "getSetting",
    "filterKidsRows", "kidsModeGuard", "kidsModeAllowsPublicId", "logActivity",
    "normalizePartyCode", "partyBroadcast", "partyEnd", "partyGet", "partyJoin",
    "partyPayload", "partyPostSystem", "partyPromote", "partyTouch", "partyViewer",
    "publicFriend", "rateLimit", "requireAuth", "resolvePublicItemKey", "suggestionRow",
  ]));
  registerAdminRoutes(app, dependencies(context, [
    "adminGuards", "adminPublicUser", "adminSettingsPayload", "adminUserRow",
    "applyRuntimeSettings", "catalog", "db", "destroyUserStreams", "hashPassword",
    "invalidateAllKidsMode", "ipMatchesBlock", "isAdminUser", "logActivity",
    "normalizePartyCode", "parseCookies", "partyEnd", "partyGet", "sessionDays",
    "setSetting", "sha256", "streams",
  ]));
  registerCatalogRoutes(app, dependencies(context, [
    "IMG_DIR", "buildHomeGenreRows", "catalog", "config", "db", "filterKidsItems",
    "filterKidsRows", "isKidsSafePublicId", "kidsModeAllowsPublicId", "kidsModeEnabled",
    "kidsModeGuard", "normalizeAgeRating", "normalizeHomeGenre", "normalizeRating",
    "publicItem", "publicItems", "reactionTotals", "recommendIds", "resolvePublicItemKey",
  ]));
  registerSportsRoutes(app, dependencies(context, [
    "catalog", "kidsModeGuard",
  ]));
  registerMediaRoutes(app, dependencies(context, [
    "catalog", "config", "db", "getSetting", "isKidsSafePublicId", "isKidsSafeTrailer",
    "kidsModeAllowsPublicId", "kidsModeEnabled", "kidsModeGuard", "optionalAuth",
    "rateLimit", "requireAuth", "requireAdmin", "requireHttpsForAuth", "retryAfterSec",
    "streamRateKey", "streams", "subtitles", "streamToken",
  ]));
  registerLegacyRoutes(app, dependencies(context, [
    "catalog", "config", "db", "isKidsSafeItem", "kidsModeGuard",
    "normalizeAgeRating", "publicItem", "streams",
  ]));
  registerAdminSystemRoutes(app, {
    adminGuards: context.adminGuards,
    config: context.config,
    db: context.db,
    imageDir: context.IMG_DIR,
    logActivity: context.logActivity,
    subtitles: context.subtitles,
    streams: context.streams,
  });
};
