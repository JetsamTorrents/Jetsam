/* SPDX-License-Identifier: GPL-3.0-or-later */
export default function registerSystemRoutes(app, context) {
  const { getSetting } = context;

app.get("/api/health", (req, res) => res.json({ ok: true, time: Date.now() }));

app.get("/api/site-settings", async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.json({
    maintenance: (await getSetting("maintenance", "0")) === "1",
    registrationsOpen: (await getSetting("registrations_open", "1")) === "1",
    customTorrentsOpen: (await getSetting("custom_torrents_open", "1")) === "1",
    trailersOpen: (await getSetting("trailers_open", "1")) === "1",
    kidsModeEnforced: (await getSetting("kids_mode_enforced", "0")) === "1",
    announcement: await getSetting("announcement", ""),
    discordInviteUrl: await getSetting("discord_invite_url", ""),
  });
});
};