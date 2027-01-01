/* SPDX-License-Identifier: GPL-3.0-or-later */

import assert from "node:assert/strict";
import test from "node:test";
import { Cache } from "../src/database/cache.js";

test("in-memory rate limiter shares a bounded overflow budget for new identities", async () => {
  const cache = new Cache();
  for (let i = 0; i < 10000; i++) {
    assert.equal(await cache.rateLimit(`client-${i}`, 1, 60000), true);
  }

  assert.equal(cache.rateMap.size, 10000);
  assert.equal(await cache.rateLimit("overflow-client-a", 2, 60000), true);
  assert.equal(await cache.rateLimit("overflow-client-b", 2, 60000), true);
  assert.equal(await cache.rateLimit("overflow-client-c", 2, 60000), false);
  assert.equal(cache.rateMap.size, 10000);
  assert.equal(cache.overflowRateMap.get("2:60000").length, 2);

  cache.rateMap.delete("client-0");
  cache.rateWindowMap.delete("client-0");
  assert.equal(await cache.rateLimit("overflow-client-c", 2, 60000), false);
  assert.equal(cache.rateMap.size, 9999);

  const originalNow = Date.now;
  Date.now = () => originalNow() + 61000;
  try {
    assert.equal(await cache.rateLimit("after-window", 2, 60000), true);
  } finally {
    Date.now = originalNow;
  }
  assert.ok(cache.rateMap.size <= 10000);
});
