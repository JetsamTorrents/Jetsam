/* SPDX-License-Identifier: GPL-3.0-or-later */

import assert from "node:assert/strict";
import test from "node:test";
import { Cache } from "../src/database/cache.js";

test("in-memory rate limiter refuses new keys after its bounded capacity", async () => {
  const cache = new Cache();
  for (let i = 0; i < 10000; i++) {
    assert.equal(await cache.rateLimit(`client-${i}`, 1, 60000), true);
  }

  assert.equal(cache.rateMap.size, 10000);
  assert.equal(await cache.rateLimit("overflow-client", 1, 60000), false);
  assert.equal(cache.rateMap.size, 10000);
});
