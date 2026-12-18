/* SPDX-License-Identifier: GPL-3.0-or-later */
"use strict";

module.exports = function registerSystemRoutes(app, context) {
  const { getSetting } = context;

app.get("/api/health", (req, res) => res.json({ ok: true, time: Date.now() }));

app.get("/api/site-settings", (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.json({
    maintenance: getSetting("maintenance", "0") === "1",
    registrationsOpen: getSetting("registrations_open", "1") === "1",
    customTorrentsOpen: getSetting("custom_torrents_open", "1") === "1",
    trailersOpen: getSetting("trailers_open", "1") === "1",
    kidsModeEnforced: getSetting("kids_mode_enforced", "0") === "1",
    announcement: getSetting("announcement", ""),
  });
});
};
