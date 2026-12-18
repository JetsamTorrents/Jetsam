/* SPDX-License-Identifier: GPL-3.0-or-later */
"use strict";

module.exports = function registerKidsModeRoutes(app, context) {
  const { db, getSetting, optionalAuth, requireHttpsForAuth, parseCookies } = context;
  const COOKIE = "jetsam_kids_mode";
  const COOKIE_AGE = 31536000;

  function enforced() {
    return getSetting("kids_mode_enforced", "0") === "1";
  }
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

  app.get("/api/kids-mode", optionalAuth, (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const forced = enforced();
    const cookieEnabled = parseCookies(req)[COOKIE] === "1";
    let accountEnabled = false;
    if (req.user) {
      let pref = db.prepare("SELECT kids_mode FROM user_preferences WHERE user_id=?").get(req.user.id);
      // Carry a guest's opt-in into the account once, then make the database
      // preference authoritative for every later visit.
      if (!pref && cookieEnabled) {
        db.prepare("INSERT INTO user_preferences(user_id,kids_mode,updated_at) VALUES(?,?,?) ON CONFLICT(user_id) DO NOTHING")
          .run(req.user.id, 1, Date.now());
        pref = db.prepare("SELECT kids_mode FROM user_preferences WHERE user_id=?").get(req.user.id);
      }
      accountEnabled = !!pref && Number(pref.kids_mode) === 1;
      if (pref) clearGuestPreference(req, res);
    }
    res.json({ enabled: forced || (req.user ? accountEnabled : cookieEnabled), enforced: forced, accountSaved: !!req.user });
  });

  app.post("/api/kids-mode", requireHttpsForAuth, optionalAuth, (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    if (enforced()) return res.json({ enabled: true, enforced: true, accountSaved: !!req.user });
    const enabled = !!(req.body && req.body.enabled);
    if (req.user) {
      db.prepare("INSERT INTO user_preferences(user_id,kids_mode,updated_at) VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET kids_mode=excluded.kids_mode,updated_at=excluded.updated_at")
        .run(req.user.id, enabled ? 1 : 0, Date.now());
      clearGuestPreference(req, res);
    } else {
      setGuestPreference(req, res, enabled);
    }
    res.json({ enabled, enforced: false, accountSaved: !!req.user });
  });
};
