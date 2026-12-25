/* SPDX-License-Identifier: GPL-3.0-or-later */
"use strict";

function createSiteSettings(db, streams) {
  async function getSetting(key, fallback) {
    const row = await db.prepare("SELECT value FROM site_settings WHERE key=?").get(key);
    return row ? row.value : fallback;
  }

  async function setSetting(key, value) {
    await db.prepare("INSERT INTO site_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
      .run(key, String(value ?? ""));
  }

  async function applyRuntimeSettings() {
    const maxSessionsValue = await getSetting("max_sessions", "4");
    const maxEncodesValue = await getSetting("max_encodes", "2");
    const maxSessions = Number(maxSessionsValue);
    const maxEncodes = Number(maxEncodesValue);

    if (!Number.isSafeInteger(maxSessions) || maxSessions < 1) {
      throw new Error("Invalid site setting max_sessions: expected a positive integer");
    }
    if (!Number.isSafeInteger(maxEncodes) || maxEncodes < 1) {
      throw new Error("Invalid site setting max_encodes: expected a positive integer");
    }

    streams.setLimits(maxSessions, maxEncodes);
  }

  return { getSetting, setSetting, applyRuntimeSettings };
}

module.exports = { createSiteSettings };
