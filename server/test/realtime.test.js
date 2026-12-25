/* SPDX-License-Identifier: GPL-3.0-or-later */
"use strict";

const assert = require("node:assert/strict");
const { after, before, test } = require("node:test");
const http = require("node:http");
const WebSocket = require("ws");
const attachRealtime = require("../src/realtime");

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
