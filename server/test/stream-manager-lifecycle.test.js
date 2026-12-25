/* SPDX-License-Identifier: GPL-3.0-or-later */
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const streams = require("../src/services/streamManager");

test("shutdown marks active database sessions as ended", async () => {
  const calls = [];
  const db = {
    prepare(sql) {
      return {
        async run(...args) {
          calls.push({ sql, args });
        },
      };
    },
  };

  await streams.shutdown(db);

  assert.equal(calls.length, 1);
  assert.match(calls[0].sql, /UPDATE stream_sessions SET status='ended'/);
  assert.deepEqual(calls[0].args.length, 1);
  assert.ok(Number.isFinite(calls[0].args[0]));
});

test("shutdown waits for active FFmpeg children to close", async () => {
  const { EventEmitter } = require("node:events");
  const child = new EventEmitter();
  child.exitCode = null;
  child.signalCode = null;
  child.kill = () => {
    setImmediate(() => {
      child.signalCode = "SIGKILL";
      child.emit("close", null, "SIGKILL");
    });
  };

  streams.runtime.set("shutdown-test", {
    destroyed: false,
    jobs: new Map(),
    activeFfmpeg: child,
    activeGenerationIdx: 0,
    legacyChild: null,
    torrent: null,
  });
  const db = {
    prepare() {
      return { async run() {} };
    },
  };

  await streams.shutdown(db);
  assert.equal(streams.runtime.has("shutdown-test"), false);
  assert.equal(child.signalCode, "SIGKILL");
});

test("shutdown still releases child processes when session persistence fails", async () => {
  const { EventEmitter } = require("node:events");
  const child = new EventEmitter();
  child.exitCode = null;
  child.signalCode = null;
  child.kill = () => {
    setImmediate(() => {
      child.signalCode = "SIGKILL";
      child.emit("close", null, "SIGKILL");
    });
  };

  streams.runtime.set("shutdown-db-error", {
    destroyed: false,
    jobs: new Map(),
    activeFfmpeg: child,
    activeGenerationIdx: 0,
    legacyChild: null,
    torrent: null,
  });
  const db = {
    prepare() {
      return { async run() { throw new Error("database unavailable"); } };
    },
  };

  await assert.rejects(streams.shutdown(db), AggregateError);
  assert.equal(streams.runtime.has("shutdown-db-error"), false);
  assert.equal(child.signalCode, "SIGKILL");
});
