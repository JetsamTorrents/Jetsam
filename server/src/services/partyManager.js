/* SPDX-License-Identifier: GPL-3.0-or-later */
"use strict";

function createPartyManager({ db, currentUser }) {
  const PARTY_HOST_TIMEOUT = 30000;
  const PARTY_MEMBER_TIMEOUT = 25000;
  const PARTY_EMPTY_TTL = 120000;
  const partyRooms = new Map();
  
  function normalizePartyCode(c) {
    return String(c || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
  }
  function partyGuestId(req) {
    const b = req.body || {};
    const q = req.query || {};
    const g = String(b.guestId || b.guest || q.guest || q.guestId || "").trim();
    return /^[A-Za-z0-9_-]{8,64}$/.test(g) ? g : "";
  }
  async function partyViewer(req) {
    const u = await currentUser(req);
    if (u) return { pid: "u:" + u.id, user: u };
    const g = partyGuestId(req);
    if (g) return { pid: "g:" + g, user: null, guest: g };
    return null;
  }
  async function partyPayload(code, viewerPid) {
    const party = await db.prepare("SELECT * FROM parties WHERE code=? AND status='active'").get(code);
    if (!party) return null;
    const now = Date.now();
    const participants = (await db.prepare("SELECT pid,user_id,name,role,joined_at,last_seen FROM party_participants WHERE code=? ORDER BY joined_at").all(code))
      .map((p) => ({
        pid: p.pid,
        userId: p.user_id,
        name: p.name,
        role: p.role,
        online: now - p.last_seen < PARTY_MEMBER_TIMEOUT,
      }));
    const messages = (await db.prepare("SELECT id,pid,name,body,created_at FROM party_chat WHERE code=? ORDER BY id DESC LIMIT 60").all(code)).reverse()
      .map((m) => ({ id: m.id, pid: m.pid, name: m.name, body: m.body, at: m.created_at }));
    const hostPid = party.host_pid || "u:" + party.host_id;
    const hostRow = participants.find((p) => p.pid === hostPid);
    return {
      code: party.code,
      hostId: party.host_id,
      hostPid,
      hostOnline: !!hostRow && hostRow.online,
      itemKey: party.item_key || "",
      kind: party.kind || "",
      title: party.title || "Watch party",
      poster: party.poster || null,
      // A party built from a pasted torrent has no item key; members then start
      // playback with ?partyCode= and the server resolves the source, so the
      // magnet itself is never part of the party state.
      hasCustomSource: !party.item_key && !!party.magnet,
      customId: party.custom_id || "",
      position: Number(party.position) || 0,
      playing: !!party.playing,
      rate: Number(party.rate) || 1,
      version: Number(party.state_version) || 0,
      status: party.status || "active",
      updatedAt: Number(party.updated_at) || 0,
      participants,
      messages,
      you: viewerPid || null,
    };
  }
  async function partyGet(code) {
    return await db.prepare("SELECT * FROM parties WHERE code=? AND status='active'").get(code);
  }
  async function partyTouch(code, pid) {
    await db.prepare("UPDATE party_participants SET last_seen=? WHERE code=? AND pid=?").run(Date.now(), code, pid);
  }
  async function partyPostSystem(code, body) {
    await db.prepare("INSERT INTO party_chat(code,pid,name,body,created_at) VALUES(?,?,?,?,?)").run(code, "system", "Party", body, Date.now());
  }
  async function partyJoin(code, viewer, name) {
    const party = await partyGet(code);
    if (!party) return;
    const now = Date.now();
    const u = viewer.user;
    const pid = viewer.pid;
    const hostPid = party.host_pid || "u:" + party.host_id;
    const existing = await db.prepare("SELECT * FROM party_participants WHERE code=? AND pid=?").get(code, pid);
    const clean = String(name || (u && u.username) || "Guest").replace(/\s+/g, " ").trim().slice(0, 40) || "Guest";
    const display = u ? u.username : clean;
    if (existing) {
      await db.prepare("UPDATE party_participants SET last_seen=?, name=?, user_id=? WHERE code=? AND pid=?")
        .run(
        now,
        u ? u.username : (clean || existing.name),
        u ? u.id : existing.user_id,
        code,
        pid
      );
    } else {
      const role = pid === hostPid ? "host" : (u ? "member" : "guest");
      await db.prepare("INSERT INTO party_participants(code,pid,user_id,name,role,joined_at,last_seen) VALUES(?,?,?,?,?,?,?)")
        .run(code, pid, u ? u.id : null, display, role, now, now);
      if (role === "member") await partyPostSystem(code, `${display} joined.`);
    }
    if (pid === hostPid) await db.prepare("UPDATE parties SET host_seen=? WHERE code=?").run(now, code);
  }
  async function partyBroadcast(code) {
    const set = partyRooms.get(code);
    if (!set || !set.size) return;
    for (const client of set) {
      try { await client.sendParty(code); }
      catch (error) { console.error("Party broadcast failed:", error); }
    }
  }
  async function partyPromote(code, preferredUserId) {
    const party = await partyGet(code);
    if (!party) return false;
    const now = Date.now();
    let cand;
    if (preferredUserId) {
      cand = await db.prepare("SELECT pid,user_id,name FROM party_participants WHERE code=? AND user_id=? AND last_seen>?")
        .get(code, preferredUserId, now - PARTY_MEMBER_TIMEOUT);
    }
    if (!cand) {
      cand = await db.prepare("SELECT pid,user_id,name FROM party_participants WHERE code=? AND user_id IS NOT NULL AND last_seen>? ORDER BY joined_at ASC LIMIT 1")
        .get(code, now - PARTY_MEMBER_TIMEOUT);
    }
    if (!cand) return false;
    await db.prepare("UPDATE parties SET host_id=?, host_pid=?, host_seen=?, state_version=state_version+1, updated_at=? WHERE code=?")
      .run(cand.user_id, cand.pid, now, now, code);
    await db.prepare("UPDATE party_participants SET role='host' WHERE code=? AND pid=?").run(code, cand.pid);
    await db.prepare("UPDATE party_participants SET role='member' WHERE code=? AND pid<>? AND role='host'").run(code, cand.pid);
    await partyPostSystem(code, `${cand.name} is now the host.`);
    await partyBroadcast(code);
    return true;
  }
  async function partyEnd(code) {
    const party = await partyGet(code);
    // Drop the server-side source with the party: a ended custom party must not
    // keep a member's pasted magnet around, and catalogue parties resolve by key.
    try { await db.prepare("UPDATE parties SET status='ended', magnet=NULL, custom_id=NULL WHERE code=?").run(code); } catch (_) {}
    if (party && party.custom_id && typeof customSources !== "undefined") {
      try { customSources.delete(party.custom_id); } catch (_) {}
    }
    await db.prepare("DELETE FROM party_participants WHERE code=?").run(code);
    await db.prepare("DELETE FROM party_chat WHERE code=?").run(code);
    const set = partyRooms.get(code);
    if (set) {
      for (const client of set) { try { client.sendEnded(); } catch (_) {} }
    }
    partyRooms.delete(code);
  }
  async function partySweep() {
    const now = Date.now();
    const parties = await db.prepare("SELECT * FROM parties WHERE status='active'").all();
    for (const party of parties) {
      const code = party.code;
      const participants = await db.prepare("SELECT * FROM party_participants WHERE code=?").all(code);
      for (const p of participants) {
        if (now - p.last_seen > 300000) await db.prepare("DELETE FROM party_participants WHERE code=? AND pid=?").run(code, p.pid);
      }
      const hostPid = party.host_pid || "u:" + party.host_id;
      const host = participants.find((p) => p.pid === hostPid);
      const hostAlive = host && now - host.last_seen < PARTY_HOST_TIMEOUT;
      if (hostAlive) {
        await db.prepare("UPDATE parties SET host_seen=? WHERE code=?").run(host.last_seen, code);
        continue;
      }
      // Host stopped pinging. Hand control to a present registered member, else
      // end the party (a party cannot outlive its last accountable host).
      if (await partyPromote(code)) continue;
      await partyEnd(code);
    }
  }
  
  
  
  
  
  
  
  
  
  
  
  // ---------------------------------------------------------------------------
  // Custom torrents. A user can paste a magnet or upload a .torrent; it is held
  // in this process only long enough to serve their stream, then dropped. No
  // database row, no file on disk, no link in any response: the browser gets an
  // opaque id and the server keeps the source.
  
  return {
    PARTY_HOST_TIMEOUT,
    PARTY_MEMBER_TIMEOUT,
    PARTY_EMPTY_TTL,
    partyRooms,
    normalizePartyCode,
    partyGuestId,
    partyViewer,
    partyPayload,
    partyGet,
    partyTouch,
    partyPostSystem,
    partyJoin,
    partyBroadcast,
    partyPromote,
    partyEnd,
    partySweep,
  };
}

module.exports = { createPartyManager };
