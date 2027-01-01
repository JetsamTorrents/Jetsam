/* SPDX-License-Identifier: GPL-3.0-or-later */

import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import http from "node:http";
import WebSocket from "ws";
import attachRealtime from "../src/realtime/index.js";

let server;
let realtime;
let address;

before(async () => {
  const db = {
    async prepare() {
      return { async run() { return { changes: 1 }; } };
    },
  };
  const streams = {
    SEG_TIME: 6,
    runtime: new Map(),
    async validateToken(_db, id, token) {
      return id === "stream-test" && token === "valid-token" ? { id, item_key: "safe-item" } : null;
    },
    async heartbeat() {},
    async statusOf() {
      return { duration: 60, segmentCount: 10 };
    },
  };
  realtime = null;
  server = http.createServer();
  realtime = attachRealtime(server, {
    config: { corsOrigins: [] },
    currentUser: async () => null,
    db,
    isKidsSafePublicId: async () => true,
    kidsModeEnabled: async () => false,
    normalizePartyCode: (code) => String(code || "").toUpperCase(),
    partyBroadcast: async () => {},
    partyGet: async () => null,
    partyJoin: async () => {},
    partyPayload: async () => null,
    partyRooms: new Map(),
    partyTouch: async () => {},
    streams,
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  address = server.address();
});

after(async () => {
  if (realtime) realtime.close();
  if (server) await new Promise((resolve) => server.close(resolve));
});

test("keepalive WebSocket validates its token and answers heartbeats", async () => {
  const socket = new WebSocket("ws://127.0.0.1:" + address.port + "/api/stream/stream-test/ws?t=valid-token");
  try {
    const messages = [];
    socket.on("message", (data) => messages.push(JSON.parse(data.toString())));
    await new Promise((resolve, reject) => {
      socket.once("open", resolve);
      socket.once("error", reject);
    });
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("Timed out waiting for heartbeat response")), 2000);
      const check = () => {
        if (messages.some((message) => message.type === "pong" && message.position === 12)) {
          clearTimeout(timeout);
          resolve();
        }
      };
      socket.on("message", check);
      socket.send(JSON.stringify({ type: "ping", position: 12, duration: 60, paused: false }));
    });
    assert.ok(messages.some((message) => message.type === "pong"));
    assert.ok(messages.some((message) => message.type === "pong" && message.position === 12));
  } finally {
    if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) {
      await new Promise((resolve) => {
        socket.once("close", resolve);
        socket.close();
      });
    }
  }
});

test("keepalive WebSocket rejects an invalid stream token", async () => {
  const socket = new WebSocket("ws://127.0.0.1:" + address.port + "/api/stream/stream-test/ws?t=wrong");
  const result = await new Promise((resolve) => {
    socket.once("open", () => resolve("open"));
    socket.once("error", () => resolve("rejected"));
    socket.once("close", () => resolve("rejected"));
    setTimeout(() => resolve("timeout"), 2000);
  });
  assert.equal(result, "rejected");
});

test("party WebSocket rooms and live connections are capped and cleaned up", async () => {
  async function startPartyServer({ partyConnectionLimit, partyRoomLimit }) {
    const server = http.createServer();
    const partyRooms = new Map();
    const realtime = attachRealtime(server, {
      config: { corsOrigins: [] },
      currentUser: async () => null,
      db: { async prepare() { return { async run() { return { changes: 1 }; } }; } },
      isKidsSafePublicId: async () => true,
      kidsModeEnabled: async () => false,
      normalizePartyCode: (code) => String(code || "").toUpperCase(),
      partyBroadcast: async () => {},
      partyGet: async (code) => ({ code, host_id: 1, item_key: "safe-item" }),
      partyJoin: async () => {},
      partyPayload: async () => null,
      partyRooms,
      partyTouch: async () => {},
      streams: { SEG_TIME: 6, runtime: new Map(), validateToken: async () => null },
      partyConnectionLimit,
      partyRoomLimit,
    });
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    return { server, realtime, partyRooms, url: `ws://127.0.0.1:${server.address().port}` };
  }
  function open(url, code) {
    const socket = new WebSocket(`${url}/api/party/${code}/ws?guest=guest-id-123`);
    return new Promise((resolve, reject) => {
      socket.once("open", () => resolve(socket));
      socket.once("error", reject);
      socket.once("close", () => reject(new Error("party connection rejected")));
    });
  }
  async function rejected(url, code) {
    const socket = new WebSocket(`${url}/api/party/${code}/ws?guest=guest-id-123`);
    const result = await new Promise((resolve) => {
      socket.once("open", () => resolve("open"));
      socket.once("error", () => resolve("rejected"));
      socket.once("close", () => resolve("rejected"));
      setTimeout(() => resolve("timeout"), 2000);
    });
    if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) socket.terminate();
    assert.equal(result, "rejected");
  }
  async function closeSocket(socket) {
    if (socket.readyState !== WebSocket.OPEN && socket.readyState !== WebSocket.CONNECTING) return;
    await new Promise((resolve) => {
      socket.once("close", resolve);
      socket.close();
    });
  }

  const roomLimited = await startPartyServer({ partyConnectionLimit: 3, partyRoomLimit: 1 });
  try {
    const first = await open(roomLimited.url, "ROOM1");
    const second = await open(roomLimited.url, "ROOM1");
    await rejected(roomLimited.url, "ROOM2");
    assert.equal(roomLimited.partyRooms.size, 1);
    await closeSocket(first);
    await closeSocket(second);
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(roomLimited.partyRooms.size, 0);
    const afterCleanup = await open(roomLimited.url, "ROOM2");
    await closeSocket(afterCleanup);
  } finally {
    roomLimited.realtime.close();
    await new Promise((resolve) => roomLimited.server.close(resolve));
  }

  const connectionLimited = await startPartyServer({ partyConnectionLimit: 1, partyRoomLimit: 2 });
  try {
    const first = await open(connectionLimited.url, "ROOM1");
    await rejected(connectionLimited.url, "ROOM1");
    await closeSocket(first);
    await new Promise((resolve) => setTimeout(resolve, 10));
    const afterCleanup = await open(connectionLimited.url, "ROOM1");
    await closeSocket(afterCleanup);
  } finally {
    connectionLimited.realtime.close();
    await new Promise((resolve) => connectionLimited.server.close(resolve));
  }
});