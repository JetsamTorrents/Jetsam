/* SPDX-License-Identifier: GPL-3.0-or-later */
export default function registerAuthRoutes(app, context) {
  const { base32Encode, clearSessionCookie, consumeRecoveryCode, crypto, currentTokenHash, currentUser, db, filterKidsRows, getSetting, hashPassword, isBannedUser, kidsModeGuard, logActivity, loginChallenges, makeRecoveryCodes, makeSession, parseCookies, publicUser, rateLimit, requireAuth, requireHttpsForAuth, setSessionCookie, sha256, storeRecoveryCodes, verifyPassword, verifyTotp } = context;

app.post("/api/auth/register", requireHttpsForAuth, async (req, res) => {
  if ((await getSetting("registrations_open", "1")) !== "1") return res.status(403).json({ error: "Registrations are closed" });
  if (!(await rateLimit("reg:" + req.ip, 10, 60000))) return res.status(429).json({ error: "Too many attempts" });
  const username = String(req.body.username || "").trim();
  const email = String(req.body.email || "").trim().toLowerCase();
  const password = String(req.body.password || "");
  if (!/^[a-zA-Z0-9_.-]{3,32}$/.test(username)) return res.status(400).json({ error: "Username must be 3-32 chars: letters, numbers, _ . -" });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return res.status(400).json({ error: "Valid email required" });
  if (password.length < 8 || password.length > 200) return res.status(400).json({ error: "Password must be 8+ characters" });
  const exists = await db.prepare("SELECT id FROM users WHERE username=? COLLATE NOCASE OR email=? COLLATE NOCASE").get(username, email);
  if (exists) return res.status(409).json({ error: "Username or email already taken" });
  const info = await db.prepare("INSERT INTO users(username,email,pass_hash,created_at) VALUES(?,?,?,?)").run(username, email, hashPassword(password), Date.now());
  const user = await db.prepare("SELECT * FROM users WHERE id=?").get(info.lastInsertRowid);
  await setSessionCookie(req, res, await makeSession(req, user.id));
  await logActivity(user.id, "auth.register", {}, req);
  res.status(201).json({ user: publicUser(user) });
});

app.post("/api/auth/login", requireHttpsForAuth, async (req, res) => {
  if (!(await rateLimit("login:" + req.ip, 30, 60000))) return res.status(429).json({ error: "Too many attempts" });
  const idf = String(req.body.identifier || req.body.email || req.body.username || "").trim().toLowerCase();
  const password = String(req.body.password || "");
  if (!idf || !password) return res.status(400).json({ error: "Email/username and password required" });
  const user = await db.prepare("SELECT * FROM users WHERE email=? COLLATE NOCASE OR username=? COLLATE NOCASE").get(idf, idf);
  if (!user || !verifyPassword(password, user.pass_hash)) return res.status(401).json({ error: "Invalid credentials" });
  if (isBannedUser(user)) return res.status(403).json({ error: "This account is suspended", bannedUntil: user.banned_until, banReason: user.ban_reason || "" });
  if (user.totp_enabled && user.totp_secret) {
    const now = Date.now();
    for (const [key, entry] of loginChallenges) {
      if (entry.expiresAt <= now) loginChallenges.delete(key);
    }
    while (loginChallenges.size >= 1000) {
      const oldest = [...loginChallenges.entries()].sort((a, b) => a[1].expiresAt - b[1].expiresAt)[0];
      if (!oldest) break;
      loginChallenges.delete(oldest[0]);
    }
    const challenge = crypto.randomBytes(32).toString("base64url");
    loginChallenges.set(challenge, { userId: user.id, expiresAt: Date.now() + 10 * 60000, attempts: 0 });
    return res.json({ requires2fa: true, challenge });
  }
  await setSessionCookie(req, res, await makeSession(req, user.id));
  await logActivity(user.id, "auth.login", {}, req);
  res.json({ user: publicUser(user) });
});

app.post("/api/auth/logout", requireHttpsForAuth, async (req, res) => {
  const cur = await currentUser(req);
  if (cur) await logActivity(cur.id, "auth.logout", {}, req);
  const token = parseCookies(req).jetsam_session;
  if (token) await db.prepare("DELETE FROM auth_sessions WHERE token_hash=?").run(sha256(token));
  clearSessionCookie(req, res);
  res.json({ ok: true });
});

app.get("/api/auth/me", requireHttpsForAuth, async (req, res) => res.json({ user: publicUser(await currentUser(req)) }));

app.get("/api/auth/sessions", requireHttpsForAuth, requireAuth, async (req, res) => {
  const mine = currentTokenHash(req);
  const rows = await db.prepare("SELECT token_hash,created_at,expires_at,ip,ua FROM auth_sessions WHERE user_id=? AND expires_at>? ORDER BY created_at DESC")
    .all(req.user.id, Date.now());
  res.json({ sessions: rows.map((r) => ({
    id: r.token_hash, createdAt: r.created_at, expiresAt: r.expires_at,
    ip: r.ip || "", ua: r.ua || "", current: r.token_hash === mine,
  })) });
});

app.post("/api/auth/sessions/revoke", requireHttpsForAuth, requireAuth, async (req, res) => {
  const id = String((req.body || {}).id || "");
  if (!id || id === currentTokenHash(req)) return res.status(400).json({ error: "Cannot revoke the current session here" });
  const info = await db.prepare("DELETE FROM auth_sessions WHERE token_hash=? AND user_id=?").run(id, req.user.id);
  if (!info.changes) return res.status(404).json({ error: "Session not found" });
  await logActivity(req.user.id, "auth.sessionRevoke", {}, req);
  res.json({ ok: true });
});

app.post("/api/auth/sessions/revoke-all", requireHttpsForAuth, requireAuth, async (req, res) => {
  await db.prepare("DELETE FROM auth_sessions WHERE user_id=? AND token_hash<>?").run(req.user.id, currentTokenHash(req));
  await logActivity(req.user.id, "auth.sessionsRevokeAll", {}, req);
  res.json({ ok: true });
});

app.post("/api/auth/change-password", requireHttpsForAuth, requireAuth, async (req, res) => {
  const b = req.body || {};
  const user = await db.prepare("SELECT * FROM users WHERE id=?").get(req.user.id);
  if (!user || !verifyPassword(String(b.currentPassword || ""), user.pass_hash)) {
    return res.status(401).json({ error: "Current password is incorrect" });
  }
  const next = String(b.newPassword || "");
  if (next.length < 8 || next.length > 200) return res.status(400).json({ error: "Password must be 8+ characters" });
  await db.prepare("UPDATE users SET pass_hash=? WHERE id=?").run(hashPassword(next), req.user.id);
  await db.prepare("DELETE FROM auth_sessions WHERE user_id=? AND token_hash<>?").run(req.user.id, currentTokenHash(req));
  await logActivity(req.user.id, "auth.password", {}, req);
  res.json({ ok: true });
});

app.post("/api/auth/change-email", requireHttpsForAuth, requireAuth, async (req, res) => {
  const b = req.body || {};
  const email = String(b.email || "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return res.status(400).json({ error: "Valid email required" });
  const user = await db.prepare("SELECT * FROM users WHERE id=?").get(req.user.id);
  if (!user || !verifyPassword(String(b.password || ""), user.pass_hash)) {
    return res.status(401).json({ error: "Current password is incorrect" });
  }
  const exists = await db.prepare("SELECT id FROM users WHERE email=? COLLATE NOCASE AND id<>?").get(email, req.user.id);
  if (exists) return res.status(409).json({ error: "Email already taken" });
  await db.prepare("UPDATE users SET email=? WHERE id=?").run(email, req.user.id);
  await logActivity(req.user.id, "auth.email", {}, req);
  res.json({ ok: true, user: publicUser(await db.prepare("SELECT * FROM users WHERE id=?").get(req.user.id)) });
});

app.delete("/api/auth/account", requireHttpsForAuth, requireAuth, async (req, res) => {
  const user = await db.prepare("SELECT * FROM users WHERE id=?").get(req.user.id);
  if (!user || !verifyPassword(String((req.body || {}).password || ""), user.pass_hash)) {
    return res.status(401).json({ error: "Current password is incorrect" });
  }
  await db.prepare("DELETE FROM auth_sessions WHERE user_id=?").run(req.user.id);
  await db.prepare("DELETE FROM users WHERE id=?").run(req.user.id);
  clearSessionCookie(req, res);
  res.json({ ok: true });
});

app.get("/api/auth/2fa/status", requireHttpsForAuth, requireAuth, async (req, res) => {
  const user = await db.prepare("SELECT totp_enabled FROM users WHERE id=?").get(req.user.id);
  res.json({ enabled: !!(user && user.totp_enabled) });
});

app.post("/api/auth/2fa/setup", requireHttpsForAuth, requireAuth, async (req, res) => {
  const user = await db.prepare("SELECT * FROM users WHERE id=?").get(req.user.id);
  if (!user) return res.status(404).json({ error: "User not found" });
  if (user.totp_enabled) return res.status(409).json({ error: "2FA already enabled" });
  const secret = base32Encode(crypto.randomBytes(20));
  await db.prepare("UPDATE users SET totp_secret=? WHERE id=?").run(secret, req.user.id);
  const otpauth = `otpauth://totp/${encodeURIComponent("Jetsam:" + user.username)}?secret=${secret}&issuer=Jetsam&algorithm=SHA1&digits=6&period=30`;
  res.json({ secret, otpauthUrl: otpauth });
});

app.post("/api/auth/2fa/enable", requireHttpsForAuth, requireAuth, async (req, res) => {
  const b = req.body || {};
  const user = await db.prepare("SELECT * FROM users WHERE id=?").get(req.user.id);
  if (!user || !verifyPassword(String(b.password || ""), user.pass_hash)) {
    return res.status(401).json({ error: "Current password is incorrect" });
  }
  if (!user.totp_secret) return res.status(400).json({ error: "Run setup first" });
  if (!verifyTotp(user.totp_secret, b.code)) return res.status(401).json({ error: "Invalid code" });
  await db.prepare("UPDATE users SET totp_enabled=1 WHERE id=?").run(req.user.id);
  const codes = makeRecoveryCodes();
  await storeRecoveryCodes(req.user.id, codes);
  await logActivity(req.user.id, "auth.2faEnable", {}, req);
  res.json({ ok: true, recoveryCodes: codes });
});

app.post("/api/auth/2fa/disable", requireHttpsForAuth, requireAuth, async (req, res) => {
  const b = req.body || {};
  const user = await db.prepare("SELECT * FROM users WHERE id=?").get(req.user.id);
  if (!user || !verifyPassword(String(b.password || ""), user.pass_hash)) {
    return res.status(401).json({ error: "Current password is incorrect" });
  }
  if (user.totp_enabled && user.totp_secret && !verifyTotp(user.totp_secret, b.code) && !(await consumeRecoveryCode(req.user.id, b.code))) {
    return res.status(401).json({ error: "Invalid code" });
  }
  await db.prepare("UPDATE users SET totp_enabled=0, totp_secret=NULL WHERE id=?").run(req.user.id);
  await db.prepare("DELETE FROM totp_recovery WHERE user_id=?").run(req.user.id);
  await logActivity(req.user.id, "auth.2faDisable", {}, req);
  res.json({ ok: true });
});

app.post("/api/auth/2fa/recovery/regenerate", requireHttpsForAuth, requireAuth, async (req, res) => {
  const b = req.body || {};
  const user = await db.prepare("SELECT * FROM users WHERE id=?").get(req.user.id);
  if (!user || !user.totp_enabled) return res.status(400).json({ error: "2FA is not enabled" });
  if (!verifyPassword(String(b.password || ""), user.pass_hash)) {
    return res.status(401).json({ error: "Current password is incorrect" });
  }
  const codes = makeRecoveryCodes();
  await storeRecoveryCodes(req.user.id, codes);
  res.json({ ok: true, recoveryCodes: codes });
});

app.post("/api/auth/2fa/verify", requireHttpsForAuth, async (req, res) => {
  if (!(await rateLimit("2falogin:" + req.ip, 10, 60000))) return res.status(429).json({ error: "Too many attempts" });
  const b = req.body || {};
  const challenge = String(b.challenge || "");
  const entry = loginChallenges.get(challenge);
  if (!entry || entry.expiresAt < Date.now() || entry.attempts >= 5) {
    loginChallenges.delete(challenge);
    return res.status(401).json({ error: "Code expired, sign in again" });
  }
  const user = await db.prepare("SELECT * FROM users WHERE id=?").get(entry.userId);
  if (!user || !user.totp_enabled || !user.totp_secret) {
    loginChallenges.delete(challenge);
    return res.status(401).json({ error: "Code expired, sign in again" });
  }
  entry.attempts++;
  const ok = verifyTotp(user.totp_secret, b.code) || (await consumeRecoveryCode(user.id, b.code || ""));
  if (!ok) return res.status(401).json({ error: "Invalid code" });
  loginChallenges.delete(challenge);
  await setSessionCookie(req, res, await makeSession(req, user.id));
  await logActivity(user.id, "auth.login", { via2fa: true }, req);
  res.json({ user: publicUser(user) });
});

app.post("/api/auth/change-username", requireHttpsForAuth, requireAuth, async (req, res) => {
  const b = req.body || {};
  const username = String(b.username || "").trim();
  if (!/^[a-zA-Z0-9_.-]{3,32}$/.test(username)) return res.status(400).json({ error: "Username must be 3-32 chars: letters, numbers, _ . -" });
  const user = await db.prepare("SELECT * FROM users WHERE id=?").get(req.user.id);
  if (!user || !verifyPassword(String(b.password || ""), user.pass_hash)) {
    return res.status(401).json({ error: "Current password is incorrect" });
  }
  const exists = await db.prepare("SELECT id FROM users WHERE username=? COLLATE NOCASE AND id<>?").get(username, req.user.id);
  if (exists) return res.status(409).json({ error: "Username already taken" });
  await db.prepare("UPDATE users SET username=? WHERE id=?").run(username, req.user.id);
  await logActivity(req.user.id, "auth.username", {}, req);
  res.json({ ok: true, user: publicUser(await db.prepare("SELECT * FROM users WHERE id=?").get(req.user.id)) });
});

app.get("/api/auth/export", requireHttpsForAuth, requireAuth, kidsModeGuard, async (req, res) => {
  const user = await db.prepare("SELECT id,username,email,created_at FROM users WHERE id=?").get(req.user.id);
  const get = async (sql, ...args) => { try { return await db.prepare(sql).all(...args); } catch (_) { return []; } };
  const data = {
    exportedAt: new Date().toISOString(),
    profile: user,
    history: await get(
      "SELECT item_key,kind,title,poster,progress,duration,updated_at FROM history WHERE user_id=? ORDER BY updated_at DESC LIMIT 1000",
      req.user.id
    ),
    favorites: await get(
      "SELECT item_key,kind,title,poster,created_at FROM favorites WHERE user_id=? ORDER BY created_at DESC",
      req.user.id
    ),
    watchlist: await get(
      "SELECT item_key,kind,title,poster,created_at FROM watchlist WHERE user_id=? ORDER BY created_at DESC",
      req.user.id
    ),
    reactions: await get(
      "SELECT item_key,kind,value,created_at FROM reactions WHERE user_id=? ORDER BY created_at DESC",
      req.user.id
    ),
    friends: await get(
      "SELECT u.username,u.id FROM friendships f JOIN users u ON u.id=CASE WHEN f.requester_id=? THEN f.addressee_id ELSE f.requester_id END WHERE (f.requester_id=? OR f.addressee_id=?) AND f.status='accepted'",
      req.user.id,
      req.user.id,
      req.user.id
    ),
    activity: await get(
      "SELECT type,title,meta,ip,created_at FROM activity_log WHERE user_id=? ORDER BY created_at DESC LIMIT 500",
      req.user.id
    ),
    watchStats: await get(
      "SELECT total_seconds,updated_at FROM watch_stats WHERE user_id=?",
      req.user.id
    ),
  };
  if (req.kidsModeEnabled) {
    data.history = await filterKidsRows(data.history, req);
    data.favorites = await filterKidsRows(data.favorites, req);
    data.watchlist = await filterKidsRows(data.watchlist, req);
    data.reactions = await filterKidsRows(data.reactions, req);
    const parsed = data.activity.map((row) => {
      try { return { row, item_key: JSON.parse(row.meta || "{}").itemKey || "" }; }
      catch (_) { return { row, item_key: "" }; }
    });
    const safeRows = await filterKidsRows(parsed.filter((x) => x.item_key), req);
    const safeKeys = new Set(safeRows.map((x) => x.item_key));
    data.activity = parsed.filter((x) => x.item_key ? safeKeys.has(x.item_key) : !x.row.title).map((x) => x.row);
  }
  await logActivity(req.user.id, "auth.export", {}, req);
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Content-Disposition", 'attachment; filename="jetsam-export.json"');
  res.send(JSON.stringify(data, null, 2));
});
};