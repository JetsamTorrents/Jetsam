/* SPDX-License-Identifier: GPL-3.0-or-later */
function createAdminService({ db, streams, publicUser, isBannedUser, getSetting, sessionDays }) {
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
      discordInviteUrl: await getSetting("discord_invite_url", ""),
      maxSessions: parseInt(await getSetting("max_sessions", "4"), 10) || 4,
      maxEncodes: parseInt(await getSetting("max_encodes", "2"), 10) || 2,
      sessionDays: await sessionDays(),
    };
  }
  
  
  
  
  
  
  // --- Admin expansion: sessions, parties, catalog, system, user tools ---
  
  
  
  
  
  
  
  
  
  
  
  return {
    adminUserRow,
    destroyUserStreams,
    adminPublicUser,
    adminSettingsPayload,
  };
}

export { createAdminService };
