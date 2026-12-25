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
