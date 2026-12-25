/* SPDX-License-Identifier: GPL-3.0-or-later */
"use strict";

function createSocialService({ db }) {
  async function reactionTotals(itemKey) {
    const row = (await db.prepare("SELECT SUM(CASE WHEN value>0 THEN 1 ELSE 0 END) AS likes, SUM(CASE WHEN value<0 THEN 1 ELSE 0 END) AS dislikes FROM reactions WHERE item_key=?").get(itemKey)) || {};
    return { likes: Number(row.likes) || 0, dislikes: Number(row.dislikes) || 0 };
  }
  
  
  
  // Rank cached titles by how much of the user's own genre/kind profile they
  // match. Seeds are explicit likes plus anything actually watched. Pure local
  // query: no upstream call, so the row renders instantly.
  async function recommendIds(db, userId, limit = 24) {
    const liked = [], watched = [];
    try { liked.push(...(await db.prepare("SELECT item_key FROM reactions WHERE user_id=? AND value>0").all(userId)).map((r) => r.item_key)); } catch (_) {}
    try { watched.push(...(await db.prepare("SELECT item_key FROM history WHERE user_id=? AND progress>=60 ORDER BY updated_at DESC LIMIT 60").all(userId)).map((r) => r.item_key)); } catch (_) {}
    if (!liked.length && !watched.length) return [];
    const seen = new Set([...liked, ...watched]);
    let rows = [];
    try { rows = await db.prepare("SELECT public_id,kind,genres,rating FROM catalog_cache WHERE public_id IS NOT NULL AND kind IN ('movie','tv','anime') AND source IN ('yts','show','anilist','nyaa-show')").all(); } catch (_) { return []; }
    const byId = new Map(rows.map((r) => [r.public_id, r]));
    const likedSet = new Set(liked);
    const genreWeight = new Map(), kindWeight = new Map();
    for (const key of [...liked, ...watched]) {
      const r = byId.get(key);
      if (!r) continue;
      const boost = likedSet.has(key) ? 2.5 : 1;
      let genres = [];
      try { genres = JSON.parse(r.genres || "[]"); } catch (_) {}
      for (const g of genres) genreWeight.set(g, (genreWeight.get(g) || 0) + boost);
      kindWeight.set(r.kind, (kindWeight.get(r.kind) || 0) + boost * 0.5);
    }
    const scored = [];
    for (const r of rows) {
      if (seen.has(r.public_id)) continue;
      let genres = [];
      try { genres = JSON.parse(r.genres || "[]"); } catch (_) {}
      let score = (Number(r.rating) || 0) / 10 + (kindWeight.get(r.kind) || 0);
      for (const g of genres) score += genreWeight.get(g) || 0;
      if (score > 0.5) scored.push({ id: r.public_id, score });
    }
    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, limit).map((x) => x.id);
  }
  
  
  // ---------------------------------------------------------------------------
  // Watch time + leaderboard. total_seconds only ever grows via addWatchSeconds
  // from the history heartbeat (clamped per call, catalogue items only), plus
  // the one-time history seed in db.js. The board is real accounts only — no
  // invented entries — the motivation comes from the gap to the person above.
  async function addWatchSeconds(userId, seconds) {
    const s = Math.max(0, Math.floor(Number(seconds) || 0));
    if (!userId || !s) return;
    try {
      await db.prepare(`INSERT INTO watch_stats(user_id,total_seconds,updated_at) VALUES(?,?,?)
        ON CONFLICT(user_id) DO UPDATE SET total_seconds=total_seconds+excluded.total_seconds, updated_at=excluded.updated_at`)
        .run(userId, s, Date.now());
    } catch (_) {}
  }
  // Per-account activity log: one row per meaningful action, rendered by the
  // client from (type, meta) so it localizes properly.
  async function logActivity(userId, type, meta, req) {
    if (!userId || !type) return;
    try {
      let title = (meta && meta.title) || "";
      if (!title && meta && meta.itemKey) {
        const r = await db.prepare("SELECT title FROM catalog_cache WHERE public_id=?").get(meta.itemKey);
        if (r) title = r.title || "";
      }
      await db.prepare("INSERT INTO activity_log(user_id,type,title,meta,ip,created_at) VALUES(?,?,?,?,?,?)")
        .run(
        userId,
        type,
        title || null,
        JSON.stringify(meta || {}),
        req ? String(req.ip || "").slice(0, 64) : null,
        Date.now()
      );
    } catch (_) {}
  }
  
  
  
  // ---------------------------------------------------------------------------
  // Friends, title suggestions, and party invites (all registered-only)
  // A friendship is a single directed row flipped pending -> accepted; every
  // lookup checks both directions so a pair can never end up double-friended.
  async function friendPair(a, b) {
    return (await db.prepare("SELECT * FROM friendships WHERE (requester_id=? AND addressee_id=?) OR (requester_id=? AND addressee_id=?)")
      .get(a, b, b, a)) || null;
  }
  async function areFriends(a, b) {
    const r = await friendPair(a, b);
    return !!(r && r.status === "accepted");
  }
  async function friendPresence(userId) {
    const now = Date.now();
    try {
      const watch = await db.prepare("SELECT title FROM stream_sessions WHERE user_id=? AND status='active' AND last_seen>? ORDER BY last_seen DESC LIMIT 1")
        .get(userId, now - 90000);
      if (watch) return { online: true, watching: watch.title || null };
    } catch (_) {}
    try {
      const party = await db.prepare("SELECT title FROM party_participants pp JOIN parties p ON p.code=pp.code WHERE pp.user_id=? AND pp.last_seen>? AND p.status='active' LIMIT 1")
        .get(userId, now - 25000);
      if (party) return { online: true, watching: party.title || null };
    } catch (_) {}
    return { online: false, watching: null };
  }
  async function publicFriend(u) {
    return { id: u.id, username: u.username, ...(await friendPresence(u.id)) };
  }
  
  
  
  
  
  
  
  // Title suggestions between friends: pick a catalogue title, send it with an
  // optional note, the other person watches it if they want to. Nothing plays
  // automatically and nothing is stored beyond the suggestion row itself.
  async function suggestionRow(r, mine) {
    const otherId = mine ? r.to_user : r.from_user;
    const other = await db.prepare("SELECT username FROM users WHERE id=?").get(otherId);
    return {
      id: r.id, itemKey: r.item_key, kind: r.kind, title: r.title, poster: r.poster,
      note: r.note || "", status: r.status, createdAt: r.created_at,
      fromUsername: mine ? null : (other && other.username) || null,
      toUsername: mine ? (other && other.username) || null : null,
    };
  }
  
  
  
  
  // Party invites live BEFORE /api/party/:code so "invites" is not parsed as a
  // party code. Only accepted friends can be invited, and invites expire from
  // the inbox after 30 minutes (the party itself may live longer).
  
  
  
  // ---------------------------------------------------------------------------
  // Watch party
  // A party is addressed by a short code that doubles as its shareable URL
  // (/party/<code>). Only registered users can create one; anyone, signed in or
  // guest, can join with the code. The host owns playback state (position /
  // playing / rate); it is pushed over WebSocket where possible and polled over
  // HTTP otherwise. If the host stops sending liveness pings, a registered
  // member is promoted (automatically, or on demand via /claim); with no
  // registered member present the party ends.
  // ---------------------------------------------------------------------------
  
  return {
    reactionTotals,
    recommendIds,
    addWatchSeconds,
    logActivity,
    friendPair,
    areFriends,
    friendPresence,
    publicFriend,
    suggestionRow,
  };
}

module.exports = { createSocialService };
