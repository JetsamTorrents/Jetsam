/* SPDX-License-Identifier: GPL-3.0-or-later */

import { WebSocketServer } from "ws";

function wrapAsyncEvent(handler, label) {
  return (...args) => {
    try {
      const result = handler(...args);
      if (result && typeof result.then === "function") {
        result.catch((error) => console.error(label + " failed:", error));
      }
      return result;
    } catch (error) {
      console.error(label + " failed:", error);
    }
  };
}

export default function attachRealtime(httpServer, context) {
  const {
    config,
    currentUser,
    db,
    isKidsSafePublicId,
    kidsModeEnabled,
    normalizePartyCode,
    partyBroadcast,
    partyGet,
    partyJoin,
    partyPayload,
    partyRooms,
    partyTouch,
    streams,
    partyConnectionLimit = 500,
    partyRoomLimit = 100,
  } = context;
  // Real-time keepalive over the same HTTP server/origin. The browser tries
  // this first; if the socket drops it silently retries in the background while
  // ordinary HTTP heartbeats keep the session alive.
  const wss = new WebSocketServer({ noServer: true });
  // Separate servers keep keepalive, media bytes and party fan-out isolated.
  const partyWss = new WebSocketServer({ noServer: true });
  const mediaWss = new WebSocketServer({ noServer: true, perMessageDeflate: false, maxPayload: 64 * 1024 });
  const mediaSockets = new Map();
  const partySockets = new Set();
  const pendingPartyRooms = new Set();
  httpServer.on("upgrade", wrapAsyncEvent(async (req, socket, head) => {
    let url;
    try { url = new URL(req.url, "http://localhost"); } catch (_) { socket.destroy(); return; }
    const pm = url.pathname.match(/^\/api\/party\/([^/]+)\/ws$/);
    if (pm) {
      const code = normalizePartyCode(decodeURIComponent(pm[1]));
      const party = await partyGet(code);
      if (!party) { socket.destroy(); return; }
      if (await kidsModeEnabled(req) && (party.custom_id || !party.item_key || !(await isKidsSafePublicId(party.item_key)))) { socket.destroy(); return; }
      const cookieUser = await currentUser(req);
      let pid = null;
      if (cookieUser) pid = "u:" + cookieUser.id;
      else {
        const g = String(url.searchParams.get("guest") || "").trim();
        if (/^[A-Za-z0-9_-]{8,64}$/.test(g)) pid = "g:" + g;
      }
      if (!pid) { socket.destroy(); return; }
      const isNewRoom = !partyRooms.has(code) && !pendingPartyRooms.has(code);
      if (partySockets.size >= partyConnectionLimit || (isNewRoom && partyRooms.size + pendingPartyRooms.size >= partyRoomLimit)) {
        socket.destroy();
        return;
      }
      partySockets.add(socket);
      socket.once("close", () => {
        partySockets.delete(socket);
        if (!partyRooms.has(code)) pendingPartyRooms.delete(code);
      });
      if (isNewRoom) pendingPartyRooms.add(code);
      partyWss.handleUpgrade(req, socket, head, (ws) => {
        pendingPartyRooms.delete(code);
        partyWss.emit("connection", ws, req, { code, pid });
      });
      return;
    }
    const mediaMatch = url.pathname.match(/^\/api\/stream\/([^/]+)\/media-ws$/);
    if (mediaMatch) {
      const origin = String(req.headers.origin || "");
      if (origin && !config.corsOrigins.includes(origin)) { socket.destroy(); return; }
      const id = decodeURIComponent(mediaMatch[1]);
      const token = url.searchParams.get("t") || url.searchParams.get("token") || req.headers["x-stream-token"] || "";
      const row = await streams.validateToken(db, id, String(token));
      if (!row) { socket.destroy(); return; }
      if (await kidsModeEnabled(req) && (!row.item_key || !(await isKidsSafePublicId(row.item_key)))) {
        await streams.destroyStream(db, id);
        socket.destroy();
        return;
      }
      const requestedStart = Number(url.searchParams.get("start") || 0);
      const startAt = Number.isFinite(requestedStart) && requestedStart >= 0 ? Math.min(requestedStart, 86400) : 0;
      mediaWss.handleUpgrade(req, socket, head, (ws) => mediaWss.emit("connection", ws, req, { id, token: String(token), startAt }));
      return;
    }
    const m = url.pathname.match(/^\/api\/stream\/([^/]+)\/ws$/);
    if (!m) { socket.destroy(); return; }
    const id = decodeURIComponent(m[1]);
    const token = url.searchParams.get("t") || url.searchParams.get("token") || req.headers["x-stream-token"] || "";
    const row = await streams.validateToken(db, id, String(token));
    if (!row) { socket.destroy(); return; }
    if (await kidsModeEnabled(req) && (!row.item_key || !(await isKidsSafePublicId(row.item_key)))) {
      await streams.destroyStream(db, id);
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req, id));
  }, "HTTP upgrade handler"));
  partyWss.on("connection", wrapAsyncEvent(async (ws, req, ctx) => {
    const { code, pid } = ctx;
    const send = (obj) => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(obj)); };
    const client = {
      async sendParty(c) {
        const kidsEnabled = await kidsModeEnabled(req);
        if (kidsEnabled) {
          const party = await partyGet(c);
          if (!party || party.custom_id || !party.item_key || !(await isKidsSafePublicId(party.item_key))) {
            try { ws.close(1008, "Unavailable in Kids Mode"); } catch (_) {}
            return;
          }
        }
        const p = await partyPayload(c, pid);
        if (p) {
          if (kidsEnabled) p.messages = [];
          send({ type: "party", party: p });
        }
      },
      sendEnded() { send({ type: "ended" }); },
    };
    let set = partyRooms.get(code);
    if (!set) { set = new Set(); partyRooms.set(code, set); }
    set.add(client);
    await partyJoin(code, { pid, user: await currentUser(req) }, null);
    await partyTouch(code, pid);
    await client.sendParty(code);
    ws.on("message", wrapAsyncEvent(async (data) => {
      try {
        const msg = JSON.parse(data.toString());
        if (msg.type === "ping") {
          await partyTouch(code, pid);
          const party = await partyGet(code);
          const hostPid = party && (party.host_pid || "u:" + party.host_id);
          // Host can stream state over the socket without a separate HTTP sync.
          if (party && pid === hostPid && msg.position !== undefined) {
            const now = Date.now();
            await db.prepare("UPDATE parties SET position=?, playing=?, rate=?, updated_at=?, host_seen=?, state_version=state_version+1 WHERE code=?")
              .run(
              Math.max(0, Number(msg.position) || 0),
              msg.playing ? 1 : 0,
              Number(msg.rate) || 1,
              now,
              now,
              code
            );
            await partyBroadcast(code);
          }
          send({ type: "pong", serverTime: Date.now() });
        } else if (msg.type === "sync") {
          const party = await partyGet(code);
          const hostPid = party && (party.host_pid || "u:" + party.host_id);
          if (party && pid === hostPid) {
            const now = Date.now();
            await db.prepare("UPDATE parties SET position=?, playing=?, rate=?, updated_at=?, host_seen=?, state_version=state_version+1 WHERE code=?")
              .run(
              Math.max(0, Number(msg.position) || 0),
              msg.playing ? 1 : 0,
              Number(msg.rate) || 1,
              now,
              now,
              code
            );
            await partyBroadcast(code);
          }
        } else if (msg.type === "chat") {
          if (await kidsModeEnabled(req)) return;
          const member = await db.prepare("SELECT * FROM party_participants WHERE code=? AND pid=?").get(code, pid);
          const body = String(msg.body || "").trim().slice(0, 500);
          if (member && body) {
            await db.prepare("INSERT INTO party_chat(code,pid,name,body,created_at) VALUES(?,?,?,?,?)").run(code, pid, member.name, body, Date.now());
            await partyBroadcast(code);
          }
        }
      } catch (_) {}
    }, "Party WebSocket message"));
    ws.on("close", () => {
      set.delete(client);
      if (!set.size) partyRooms.delete(code);
    });
  }, "Party WebSocket connection"));
  partyWss.on("error", (error) => console.error("Party WebSocket server error:", error));
  wss.on("connection", wrapAsyncEvent(async (ws, req, id) => {
    const send = (obj) => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(obj)); };
    send({ type: "pong", timestamp: Date.now() });
    ws.on("message", wrapAsyncEvent(async (data) => {
      try {
        const msg = JSON.parse(data.toString());
        if (msg.type !== "ping") return;
        const position = Math.max(0, Number(msg.position ?? msg.positionSeg) || 0);
        const duration = Math.max(0, Number(msg.duration) || 0);
        const segmentIndex = msg.segmentIndex !== undefined
          ? Math.max(0, Math.floor(Number(msg.segmentIndex) || 0))
          : Math.floor(position / streams.SEG_TIME);
        await streams.heartbeat(db, id, position, duration, segmentIndex, msg.paused);
        const st = await streams.statusOf(db, id);
        send({
          type: "pong",
          timestamp: Date.now(),
          position,
          duration: duration || (st ? st.duration : 0),
          segmentIndex,
          segmentCount: st ? st.segmentCount : 0,
        });
      } catch (_) {}
    }, "Stream WebSocket message"));
  }, "Stream WebSocket connection"));
  mediaWss.on("connection", wrapAsyncEvent(async (ws, req, ctx) => {
    const { id, token, startAt } = ctx;
    const previous = mediaSockets.get(id);
    if (previous && previous.readyState === previous.OPEN) {
      try { previous.close(4001, "replaced by a newer player"); } catch (_) {}
    }
    mediaSockets.set(id, ws);
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    let nextIndex = Math.floor(startAt / streams.SEG_TIME);
    let lastPosition = startAt;
    let lastAuthAt = 0;
    let missingSegments = 0;
    let generationFailures = 0;
    ws.on("close", () => {
      if (mediaSockets.get(id) === ws) mediaSockets.delete(id);
    });
    ws.on("error", (error) => console.warn("Media WebSocket error:", error.message));
  
    try {
      while (ws.readyState === ws.OPEN) {
        const rt = streams.runtime.get(id);
        if (!rt || rt.destroyed) {
          try { ws.close(1008, "stream expired"); } catch (_) {}
          break;
        }
  
        // Revalidate the token and Kids Mode while the socket is open, not just
        // at upgrade time. This mirrors the per-request HLS access checks.
        if (Date.now() - lastAuthAt >= 5000) {
          const freshRow = await streams.validateToken(db, id, token);
          if (!freshRow) {
            try { ws.close(1008, "invalid stream token"); } catch (_) {}
            break;
          }
          if (await kidsModeEnabled(req) && (!freshRow.item_key || !(await isKidsSafePublicId(freshRow.item_key)))) {
            await streams.destroyStream(db, id);
            try { ws.close(1008, "unavailable in Kids Mode"); } catch (_) {}
            break;
          }
          lastAuthAt = Date.now();
        }
  
        const currentPosition = Math.max(0, Number(rt.currentPosition) || 0);
        // Heartbeats own the playhead. A meaningful jump means the user sought;
        // reconnecting the segment cursor here makes WSS seeking deterministic.
        if (Math.abs(currentPosition - lastPosition) > streams.SEG_TIME * 1.25) {
          nextIndex = Math.floor(currentPosition / streams.SEG_TIME);
        }
        lastPosition = currentPosition;
  
        if (rt.paused || ws.bufferedAmount > 2 * 1024 * 1024) {
          await wait(rt.paused ? 200 : 100);
          continue;
        }
        if (rt.segmentCount > 0 && nextIndex >= rt.segmentCount) break;
  
        try {
          const segment = await streams.readDecryptedSegment(db, id, nextIndex);
          if (ws.readyState !== ws.OPEN) break;
          while (ws.readyState === ws.OPEN && ws.bufferedAmount > 2 * 1024 * 1024) await wait(100);
          if (ws.readyState !== ws.OPEN) break;
          await new Promise((resolve, reject) => {
            ws.send(segment.data, { binary: true, compress: false }, (error) => error ? reject(error) : resolve());
          });
          nextIndex += 1;
          missingSegments = 0;
          generationFailures = 0;
          await wait(Math.max(250, Math.min(5000, Number(segment.duration) * 1000 || streams.SEG_TIME * 1000)));
        } catch (error) {
          if (error && error.status === 404) {
            if (rt.segmentCount > 0 && nextIndex >= rt.segmentCount) break;
            if (++missingSegments >= 3) break;
            await wait(400);
            continue;
          }
          if (error && (error.status === 502 || error.status === 503) && ++generationFailures <= 3) {
            await wait(750);
            continue;
          }
          throw error;
        }
      }
      if (ws.readyState === ws.OPEN) ws.close(1000, "stream ended");
    } catch (error) {
      console.error("Media WebSocket stream failed:", error.message);
      if (ws.readyState === ws.OPEN) ws.close(1011, "media stream failed");
    } finally {
      if (mediaSockets.get(id) === ws) mediaSockets.delete(id);
    }
  }, "Media WebSocket connection"));
  mediaWss.on("error", (error) => console.error("Media WebSocket server error:", error));
  wss.on("error", (error) => console.error("WebSocket server error:", error));
  return {
    async close() {
      const servers = [wss, partyWss, mediaWss];
      const closing = servers.map((server) => new Promise((resolve) => {
        const sockets = [...server.clients];
        const forceCloseTimer = setTimeout(() => {
          for (const socket of sockets) {
            try { socket.terminate(); } catch (_) {}
          }
        }, 1000);
        forceCloseTimer.unref();
        for (const socket of sockets) {
          try { socket.close(1001, "server shutting down"); } catch (_) {}
        }
        try {
          server.close(() => {
            clearTimeout(forceCloseTimer);
            resolve();
          });
        } catch (_) {
          clearTimeout(forceCloseTimer);
          resolve();
        }
      }));
      await Promise.all(closing);
      mediaSockets.clear();
    },
    mediaSockets,
  };
};