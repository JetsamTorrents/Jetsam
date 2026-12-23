/* SPDX-License-Identifier: GPL-3.0-or-later */
"use strict";

module.exports = function registerKidsModeRoutes(app, context) {
  const { db, getSetting, invalidateKidsMode, optionalAuth, requireHttpsForAuth, parseCookies } = context;
  const COOKIE = "jetsam_kids_mode";
  const COOKIE_AGE = 31536000;

  function cookieOptions(req, age) {
    const secure = (req.headers["x-forwarded-proto"] || req.protocol || "http").startsWith("https");
    return `Path=/; Max-Age=${age}; SameSite=Lax; HttpOnly${secure ? "; Secure" : ""}`;
  }
  function setGuestPreference(req, res, enabled) {
    res.append("Set-Cookie", `${COOKIE}=${enabled ? "1" : "0"}; ${cookieOptions(req, COOKIE_AGE)}`);
  }
  function clearGuestPreference(req, res) {
    res.append("Set-Cookie", `${COOKIE}=; ${cookieOptions(req, 0)}`);
  }

  app.get("/api/kids-mode", optionalAuth, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const forced = (await getSetting("kids_mode_enforced", "0")) === "1";
    const cookieEnabled = parseCookies(req)[COOKIE] === "1";
    let pref = null;
    if (req.user) {
      pref = await db.prepare("SELECT kids_mode FROM user_preferences WHERE user_id=?").get(req.user.id);
      if (!pref && cookieEnabled) {
        await db.prepare("INSERT INTO user_preferences(user_id,kids_mode,updated_at) VALUES(?,?,?) ON CONFLICT(user_id) DO NOTHING")
          .run(req.user.id, 1, Date.now());
        pref = await db.prepare("SELECT kids_mode FROM user_preferences WHERE user_id=?").get(req.user.id);
      }
      if (pref) clearGuestPreference(req, res);
    }
    res.json({
      enabled: forced || (req.user ? Number(pref && pref.kids_mode) === 1 : cookieEnabled),
      enforced: forced,
      accountSaved: !!pref,
    });
  });

  app.post("/api/kids-mode", requireHttpsForAuth, optionalAuth, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    if ((await getSetting("kids_mode_enforced", "0")) === "1") {
      const pref = req.user ? await db.prepare("SELECT kids_mode FROM user_preferences WHERE user_id=?").get(req.user.id) : null;
      return res.json({ enabled: true, enforced: true, accountSaved: !!pref });
    }
    const enabled = !!(req.body && req.body.enabled === true);
    if (req.user) {
      await db.prepare("INSERT INTO user_preferences(user_id,kids_mode,updated_at) VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET kids_mode=excluded.kids_mode,updated_at=excluded.updated_at")
        .run(req.user.id, enabled ? 1 : 0, Date.now());
      clearGuestPreference(req, res);
      if (invalidateKidsMode) invalidateKidsMode(req);
    } else {
      setGuestPreference(req, res, enabled);
    }
    if (invalidateKidsMode) invalidateKidsMode(req);
    res.json({ enabled, enforced: false, accountSaved: !!req.user });
  });
};
