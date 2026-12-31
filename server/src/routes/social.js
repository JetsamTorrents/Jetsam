/* SPDX-License-Identifier: GPL-3.0-or-later */
export default function registerSocialRoutes(app, context) {
  const { PARTY_HOST_TIMEOUT, areFriends, catalog, crypto, customSources, db, filterKidsRows, getSetting, kidsModeGuard, kidsModeAllowsPublicId, logActivity, normalizePartyCode, partyBroadcast, partyEnd, partyGet, partyJoin, partyPayload, partyPostSystem, partyPromote, partyTouch, partyViewer, publicFriend, rateLimit, requireAuth, resolvePublicItemKey, suggestionRow } = context;

  async function partyAllowed(req, party) {
    if (!req.kidsModeEnabled) return true;
    return !!party && !party.custom_id && !!party.item_key && await kidsModeAllowsPublicId(req, party.item_key);
  }

  async function safePartyPayload(code, viewerPid, req) {
    const payload = await partyPayload(code, viewerPid);
    if (payload && req.kidsModeEnabled) payload.messages = [];
    return payload;
  }

app.get("/api/users", requireAuth, async (req, res) => {
  const q = String(req.query.q || "").trim();
  if (q.length < 2) return res.json({ users: [] });
  const rows = await db.prepare("SELECT id,username FROM users WHERE id<>? AND username LIKE ? COLLATE NOCASE ORDER BY username COLLATE NOCASE LIMIT 20")
    .all(req.user.id, `%${q.replace(/[%_]/g, "")}%`);
  res.json({ users: rows });
});

app.get("/api/friends", requireAuth, async (req, res) => {
  const me = req.user.id;
  const accepted = [], incoming = [], outgoing = [];
  for (const r of await db.prepare("SELECT requester_id,addressee_id,status FROM friendships WHERE requester_id=? OR addressee_id=?").all(me, me)) {
    const otherId = r.requester_id === me ? r.addressee_id : r.requester_id;
    const other = await db.prepare("SELECT id,username FROM users WHERE id=?").get(otherId);
    if (!other) continue;
    if (r.status === "accepted") accepted.push(await publicFriend(other));
    else if (r.addressee_id === me) incoming.push({ id: other.id, username: other.username });
    else outgoing.push({ id: other.id, username: other.username });
  }
  accepted.sort((a, b) => String(a.username).localeCompare(String(b.username)));
  res.json({ friends: accepted, incoming, outgoing });
});

app.post("/api/friends/request", requireAuth, async (req, res) => {
  if (!(await rateLimit("friendreq:" + req.user.id, 20, 60000))) return res.status(429).json({ error: "Too many requests" });
  const b = req.body || {};
  let target = null;
  if (b.username) target = await db.prepare("SELECT id,username FROM users WHERE username=? COLLATE NOCASE").get(String(b.username).trim());
  else if (b.userId) target = await db.prepare("SELECT id,username FROM users WHERE id=?").get(Math.floor(Number(b.userId) || 0));
  if (!target) return res.status(404).json({ error: "User not found" });
  if (target.id === req.user.id) return res.status(400).json({ error: "That's you" });
  const existing = await friendPair(req.user.id, target.id);
  if (existing) {
    if (existing.status === "accepted") return res.json({ ok: true, status: "accepted" });
    return res.status(409).json({ error: existing.requester_id === req.user.id ? "Request already sent" : "They already asked you: accept it from your inbox" });
  }
  await db.prepare("INSERT INTO friendships(requester_id,addressee_id,status,created_at) VALUES(?,?, 'pending', ?)")
    .run(req.user.id, target.id, Date.now());
  await logActivity(req.user.id, "friend.request", { name: target.username }, req);
  res.status(201).json({ ok: true, status: "pending", userId: target.id });
});

app.post("/api/friends/respond", requireAuth, async (req, res) => {
  const b = req.body || {};
  const fromId = Math.floor(Number(b.userId) || 0);
  const row = await db.prepare("SELECT * FROM friendships WHERE requester_id=? AND addressee_id=?").get(fromId, req.user.id);
  if (!row) return res.status(404).json({ error: "No such request" });
  const fromUser = await db.prepare("SELECT username FROM users WHERE id=?").get(fromId);
  if (b.action === "accept") {
    await db.prepare("UPDATE friendships SET status='accepted', responded_at=? WHERE requester_id=? AND addressee_id=?").run(Date.now(), fromId, req.user.id);
    await logActivity(
      req.user.id,
      "friend.accept",
      { name: fromUser ? fromUser.username : "" },
      req
    );
    res.json({ ok: true, status: "accepted" });
  } else if (b.action === "decline") {
    await db.prepare("DELETE FROM friendships WHERE requester_id=? AND addressee_id=?").run(fromId, req.user.id);
    await logActivity(
      req.user.id,
      "friend.decline",
      { name: fromUser ? fromUser.username : "" },
      req
    );
    res.json({ ok: true, status: "declined" });
  } else {
    res.status(400).json({ error: "action accept|decline required" });
  }
});

app.delete("/api/friends/:userId", requireAuth, async (req, res) => {
  const otherId = Math.floor(Number(req.params.userId) || 0);
  await db.prepare("DELETE FROM friendships WHERE (requester_id=? AND addressee_id=?) OR (requester_id=? AND addressee_id=?)")
    .run(req.user.id, otherId, otherId, req.user.id);
  res.json({ ok: true });
});

app.get("/api/suggestions", requireAuth, kidsModeGuard, async (req, res) => {
  const box = String(req.query.box || "inbox") === "outbox" ? "outbox" : "inbox";
  const rows = box === "inbox"
    ? await db.prepare("SELECT * FROM suggestions WHERE to_user=? ORDER BY created_at DESC LIMIT 50").all(req.user.id)
    : await db.prepare("SELECT * FROM suggestions WHERE from_user=? ORDER BY created_at DESC LIMIT 50").all(req.user.id);
  const visibleRows = await filterKidsRows(rows, req);
  const suggestions = await Promise.all(visibleRows.map(async r => await suggestionRow(r, box === "outbox")));
  res.json({ suggestions });
});

app.post("/api/suggestions", requireAuth, kidsModeGuard, async (req, res) => {
  if (!(await rateLimit("suggest:" + req.user.id, 30, 60000))) return res.status(429).json({ error: "Too many suggestions" });
  const b = req.body || {};
  const itemKey = await resolvePublicItemKey(b.itemKey || b.publicId || b.key);
  if (!itemKey) return res.status(400).json({ error: "itemKey required" });
  if (!(await kidsModeAllowsPublicId(req, itemKey))) return res.status(403).json({ error: "Title unavailable in Kids Mode" });
  const toId = Math.floor(Number(b.toUserId) || 0);
  const toUser = toId ? await db.prepare("SELECT id,username FROM users WHERE id=?").get(toId) : null;
  if (!toUser) return res.status(404).json({ error: "User not found" });
  if (toUser.id === req.user.id) return res.status(400).json({ error: "Can't suggest to yourself" });
  if (!(await areFriends(req.user.id, toUser.id))) return res.status(403).json({ error: "Only friends can exchange suggestions — add them first" });
  const item = await db.prepare("SELECT public_id,kind,title,poster FROM catalog_cache WHERE public_id=?").get(itemKey);
  if (!item) return res.status(404).json({ error: "Title not found" });
  const note = String(b.note || "").replace(/\s+/g, " ").trim().slice(0, 300);
  const info = await db.prepare("INSERT INTO suggestions(from_user,to_user,item_key,kind,title,poster,note,status,created_at) VALUES(?,?,?,?,?,?,?, 'pending', ?)")
    .run(
    req.user.id,
    toUser.id,
    itemKey,
    b.kind || item.kind || null,
    item.title,
    item.poster ? `/api/image?id=${encodeURIComponent(itemKey)}` : null,
    note || null,
    Date.now()
  );
  await logActivity(
    req.user.id,
    "suggest.send",
    { name: toUser.username, title: item.title, itemKey },
    req
  );
  res.status(201).json({ ok: true, id: Number(info.lastInsertRowid) });
});

app.post("/api/suggestions/:id/respond", requireAuth, kidsModeGuard, async (req, res) => {
  const id = Math.floor(Number(req.params.id) || 0);
  const row = await db.prepare("SELECT * FROM suggestions WHERE id=?").get(id);
  if (!row || (req.kidsModeEnabled && !(await kidsModeAllowsPublicId(req, row.item_key)))) return res.status(404).json({ error: "Suggestion not found" });
  const action = String((req.body || {}).action || "");
  if (row.to_user === req.user.id) {
    if (!["accept", "decline", "watched"].includes(action)) return res.status(400).json({ error: "action accept|decline|watched required" });
    const status = action === "accept" ? "accepted" : action === "watched" ? "watched" : "declined";
    await db.prepare("UPDATE suggestions SET status=?, responded_at=? WHERE id=?").run(status, Date.now(), id);
    {
      const other = await db.prepare("SELECT username FROM users WHERE id=?").get(row.from_user);
      await logActivity(
        req.user.id,
        `suggest.${action === "accept" ? "accept" : action === "watched" ? "watched" : "decline"}`,
        { name: other ? other.username : "", title: row.title, itemKey: row.item_key },
        req
      );
    }
    res.json({ ok: true, status });
  } else if (row.from_user === req.user.id && action === "withdraw") {
    await db.prepare("DELETE FROM suggestions WHERE id=?").run(id);
    res.json({ ok: true, status: "withdrawn" });
  } else {
    res.status(403).json({ error: "Not your suggestion to answer" });
  }
});

app.get("/api/party/invites", requireAuth, kidsModeGuard, async (req, res) => {
  const rows = await db.prepare(`SELECT pi.id, pi.code, pi.item_key, pi.custom_id, pi.title, pi.created_at, u.username AS from_username
    FROM party_invites pi JOIN users u ON u.id=pi.from_user JOIN parties p ON p.code=pi.code AND p.status='active'
    WHERE pi.to_user=? AND pi.status='pending' AND pi.created_at>? ORDER BY pi.created_at DESC LIMIT 10`)
    .all(req.user.id, Date.now() - 30 * 60000);
  const visibleRows = (await filterKidsRows(rows, req)).filter((row) => !req.kidsModeEnabled || !row.custom_id);
  res.json({ invites: visibleRows.map((r) => ({ id: r.id, code: r.code, itemKey: r.item_key || "", customId: r.custom_id || "", title: r.title || "Watch party", fromUsername: r.from_username, createdAt: r.created_at })) });
});

app.post("/api/party/invites/:id/respond", requireAuth, kidsModeGuard, async (req, res) => {
  const id = Math.floor(Number(req.params.id) || 0);
  const row = await db.prepare("SELECT * FROM party_invites WHERE id=?").get(id);
  if (!row || row.to_user !== req.user.id) return res.status(404).json({ error: "Invite not found" });
  if (req.kidsModeEnabled && (row.custom_id || !row.item_key || !(await kidsModeAllowsPublicId(req, row.item_key)))) return res.status(404).json({ error: "Invite not found" });
  const accept = String((req.body || {}).action || "") === "accept";
  await db.prepare("UPDATE party_invites SET status=?, responded_at=? WHERE id=?").run(accept ? "accepted" : "declined", Date.now(), id);
  res.json({ ok: true, status: accept ? "accepted" : "declined", code: row.code });
});

app.post("/api/party", requireAuth, kidsModeGuard, async (req, res) => {
  const b = req.body || {};
  const itemKey = (await resolvePublicItemKey(b.itemKey || b.publicId || b.key)) || "";
  const customId = String(b.customId || "").trim();
  if (req.kidsModeEnabled && (customId || !itemKey || !(await kidsModeAllowsPublicId(req, itemKey)))) return res.status(403).json({ error: "This watch party is unavailable in Kids Mode" });
  // Catalogue parties store the item key (and the host's source id) and resolve
  // the source at play time — no magnet is persisted for them. A custom
  // torrent party points at the ephemeral custom source instead; its magnet
  // lives server-side only until the party ends.
  let magnetToStore = null;
  let resolvedMagnet = "";
  if (customId) {
    if ((await getSetting("custom_torrents_open", "1")) !== "1") return res.status(403).json({ error: "Custom torrents are disabled" });
    let c = null;
    try { c = customSources.get(customId); } catch (_) {}
    if (!c) return res.status(404).json({ error: "custom source expired" });
    if (c.ownerId != null && c.ownerId !== req.user.id && !req.user.is_admin) {
      return res.status(403).json({ error: "Not authorized to use this custom source" });
    }
    c.lastUsed = Date.now();
    magnetToStore = c.magnet || null;
    resolvedMagnet = c.magnet || "";
    if (!itemKey && !magnetToStore && !c.torrentBuffer) return res.status(400).json({ error: "itemKey or magnet required" });
  } else if (itemKey) {
    try { resolvedMagnet = (await catalog.resolveStreamSource(db, { itemKey, sourceId: b.sourceId })) || ""; } catch (_) { resolvedMagnet = ""; }
  } else if (String(b.magnet || "").trim()) {
    return res.status(400).json({ error: "paste torrents via Custom Torrent first" });
  }
  if (!itemKey && !customId) return res.status(400).json({ error: "itemKey or magnet required" });
  const alphabet = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let attempt = 0; attempt < 20 && !code; attempt++) {
    const c = Array.from(crypto.randomBytes(6)).map((x) => alphabet[x % alphabet.length]).join("");
    if (!(await db.prepare("SELECT code FROM parties WHERE code=?").get(c))) code = c;
  }
  if (!code) return res.status(500).json({ error: "could not allocate code" });
  const now = Date.now();
  const hostPid = "u:" + req.user.id;
  const sourceId = /^src\d+$/.test(String(b.sourceId || "")) ? String(b.sourceId) : null;
  await db.prepare("INSERT INTO parties(code,host_id,item_key,kind,title,poster,magnet,custom_id,source_id,position,playing,rate,updated_by,updated_at,created_at,host_pid,host_seen,state_version,status) VALUES(?,?,?,?,?,?,?,?,?,0,0,1,?,?,?,?,?,0,'active')")
    .run(
    code,
    req.user.id,
    itemKey || null,
    b.kind || null,
    b.title || "Watch party",
    b.poster || null,
    magnetToStore,
    customId || null,
    sourceId,
    req.user.id,
    now,
    now,
    hostPid,
    now
  );
  await db.prepare("INSERT INTO party_participants(code,pid,user_id,name,role,joined_at,last_seen) VALUES(?,?,?,?, 'host', ?, ?)")
    .run(code, hostPid, req.user.id, req.user.username, now, now);
  await logActivity(req.user.id, "party.create", { title: b.title || "Watch party", itemKey: itemKey || "" }, req);
  res.status(201).json({ party: await safePartyPayload(code, hostPid, req), you: hostPid });
});

app.get("/api/party/:code", kidsModeGuard, async (req, res) => {
  const code = normalizePartyCode(req.params.code);
  const viewer = await partyViewer(req);
  const party = await partyGet(code);
  if (!(await partyAllowed(req, party))) return res.status(404).json({ error: "Party not found" });
  const p = await safePartyPayload(code, viewer && viewer.pid, req);
  if (!p) return res.status(404).json({ error: "Party not found" });
  res.json({ party: p });
});

app.post("/api/party/:code/join", kidsModeGuard, async (req, res) => {
  const code = normalizePartyCode(req.params.code);
  const party = await partyGet(code);
  if (!party || !(await partyAllowed(req, party))) return res.status(404).json({ error: "Party not found" });
  const viewer = await partyViewer(req);
  if (!viewer) return res.status(400).json({ error: "guestId required" });
  await partyJoin(code, viewer, req.body && req.body.name);
  if (viewer.user) await logActivity(
    viewer.user.id,
    "party.join",
    { title: (await partyGet(code)).title || "Watch party" },
    req
  );
  await partyBroadcast(code);
  res.json({ party: await safePartyPayload(code, viewer.pid, req), you: viewer.pid });
});

app.post("/api/party/:code/sync", kidsModeGuard, async (req, res) => {
  const code = normalizePartyCode(req.params.code);
  const party = await partyGet(code);
  if (!party || !(await partyAllowed(req, party))) return res.status(404).json({ error: "Party not found" });
  const viewer = await partyViewer(req);
  if (!viewer) return res.status(400).json({ error: "identity required" });
  const hostPid = party.host_pid || "u:" + party.host_id;
  if (viewer.pid !== hostPid) return res.status(403).json({ error: "Only the host controls playback" });
  const b = req.body || {};
  const now = Date.now();
  await db.prepare("UPDATE parties SET position=?, playing=?, rate=?, updated_by=?, updated_at=?, host_seen=?, state_version=state_version+1 WHERE code=?")
    .run(
    Math.max(0, Number(b.position) || 0),
    b.playing ? 1 : 0,
    Number(b.rate) || 1,
    viewer.user ? viewer.user.id : null,
    now,
    now,
    code
  );
  await partyTouch(code, viewer.pid);
  await partyBroadcast(code);
  res.json({ ok: true, party: await safePartyPayload(code, viewer.pid, req) });
});

app.post("/api/party/:code/chat", kidsModeGuard, async (req, res) => {
  const code = normalizePartyCode(req.params.code);
  if (req.kidsModeEnabled) return res.status(403).json({ error: "Party chat is unavailable in Kids Mode" });
  const party = await partyGet(code);
  if (!party || !(await partyAllowed(req, party))) return res.status(404).json({ error: "Party not found" });
  const viewer = await partyViewer(req);
  if (!viewer) return res.status(400).json({ error: "identity required" });
  const member = await db.prepare("SELECT * FROM party_participants WHERE code=? AND pid=?").get(code, viewer.pid);
  if (!member) return res.status(403).json({ error: "Join the party first" });
  const body = String((req.body && req.body.body) || "").trim().slice(0, 500);
  if (!body) return res.status(400).json({ error: "message required" });
  await db.prepare("INSERT INTO party_chat(code,pid,name,body,created_at) VALUES(?,?,?,?,?)").run(code, viewer.pid, member.name, body, Date.now());
  await partyTouch(code, viewer.pid);
  await partyBroadcast(code);
  res.json({ ok: true });
});

app.post("/api/party/:code/ping", kidsModeGuard, async (req, res) => {
  const code = normalizePartyCode(req.params.code);
  const party = await partyGet(code);
  if (!party) return res.status(404).json({ error: "Party not found" });
  if (!(await partyAllowed(req, party))) return res.status(404).json({ error: "Party not found" });
  const viewer = await partyViewer(req);
  if (!viewer) return res.status(400).json({ error: "identity required" });
  const member = await db.prepare("SELECT * FROM party_participants WHERE code=? AND pid=?").get(code, viewer.pid);
  if (!member) return res.status(403).json({ error: "Join the party first" });
  await partyTouch(code, viewer.pid);
  const hostPid = party.host_pid || "u:" + party.host_id;
  res.json({ ok: true, hostPid, isHost: viewer.pid === hostPid, serverTime: Date.now() });
});

app.post("/api/party/:code/claim", requireAuth, kidsModeGuard, async (req, res) => {
  const code = normalizePartyCode(req.params.code);
  const party = await partyGet(code);
  if (!party || !(await partyAllowed(req, party))) return res.status(404).json({ error: "Party not found" });
  const pid = "u:" + req.user.id;
  const member = await db.prepare("SELECT * FROM party_participants WHERE code=? AND pid=?").get(code, pid);
  if (!member) return res.status(403).json({ error: "Join the party first" });
  const hostPid = party.host_pid || "u:" + party.host_id;
  const host = await db.prepare("SELECT * FROM party_participants WHERE code=? AND pid=?").get(code, hostPid);
  if (host && Date.now() - host.last_seen < PARTY_HOST_TIMEOUT) {
    return res.status(409).json({ error: "The host is still here" });
  }
  if (!(await partyPromote(code, req.user.id))) return res.status(409).json({ error: "Nothing to claim" });
  res.json({ party: await safePartyPayload(code, pid, req), you: pid });
});

app.post("/api/party/:code/invite", requireAuth, kidsModeGuard, async (req, res) => {
  const code = normalizePartyCode(req.params.code);
  const party = await partyGet(code);
  if (!party || !(await partyAllowed(req, party))) return res.status(404).json({ error: "Party not found" });
  const pid = "u:" + req.user.id;
  const member = await db.prepare("SELECT * FROM party_participants WHERE code=? AND pid=?").get(code, pid);
  if (!member) return res.status(403).json({ error: "Join the party first" });
  const toId = Math.floor(Number((req.body || {}).toUserId) || 0);
  const toUser = toId ? await db.prepare("SELECT id,username FROM users WHERE id=?").get(toId) : null;
  if (!toUser) return res.status(404).json({ error: "User not found" });
  if (!(await areFriends(req.user.id, toUser.id))) return res.status(403).json({ error: "Only friends can be invited — add them first" });
  await db.prepare(`INSERT INTO party_invites(code,from_user,to_user,item_key,custom_id,title,status,created_at)
    VALUES(?,?,?,?,?,?, 'pending', ?)
    ON CONFLICT(code,to_user) DO UPDATE SET from_user=excluded.from_user, item_key=excluded.item_key, custom_id=excluded.custom_id, title=excluded.title, status='pending', created_at=excluded.created_at`)
    .run(
    code,
    req.user.id,
    toUser.id,
    party.item_key || null,
    party.custom_id || null,
    party.title || "Watch party",
    Date.now()
  );
  await logActivity(req.user.id, "party.invite", { name: toUser.username }, req);
  await partyPostSystem(code, `${req.user.username} invited ${toUser.username}.`);
  await partyTouch(code, pid);
  await partyBroadcast(code);
  res.json({ ok: true, invited: toUser.username });
});

app.delete("/api/party/:code", requireAuth, kidsModeGuard, async (req, res) => {
  const code = normalizePartyCode(req.params.code);
  const party = await partyGet(code);
  if (!party) return res.status(404).json({ error: "Party not found" });
  const hostPid = party.host_pid || "u:" + party.host_id;
  if (hostPid !== "u:" + req.user.id) return res.status(403).json({ error: "Host only" });
  await partyEnd(code);
  res.json({ ok: true });
});
};