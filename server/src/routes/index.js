/* SPDX-License-Identifier: GPL-3.0-or-later */
"use strict";

const registerSystemRoutes = require("./system");
const registerKidsModeRoutes = require("./kids-mode");
const registerAuthRoutes = require("./auth");
const registerLibraryRoutes = require("./library");
const registerSocialRoutes = require("./social");
const registerAdminRoutes = require("./admin");
const registerAdminSystemRoutes = require("./admin-system");
const registerLegacyRoutes = require("./legacy");
const registerCatalogRoutes = require("./catalog");
const registerMediaRoutes = require("./media");

module.exports = function registerRoutes(app, context) {
  registerSystemRoutes(app, context);
  registerKidsModeRoutes(app, context);
  registerAuthRoutes(app, context);
  registerLibraryRoutes(app, context);
  registerSocialRoutes(app, context);
  registerAdminRoutes(app, context);
  registerCatalogRoutes(app, context);
  registerMediaRoutes(app, context);
  registerLegacyRoutes(app, context);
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
