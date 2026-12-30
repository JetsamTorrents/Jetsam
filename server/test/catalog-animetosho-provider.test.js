/* SPDX-License-Identifier: GPL-3.0-or-later */

import test from "node:test";
import assert from "node:assert/strict";
import { createAnimeToshoProvider } from "../src/services/catalog/providers/animeTosho.js";

const HASH = "0123456789abcdef0123456789abcdef01234567";
const magnetFromHash = (hash, title) => `magnet:?xt=urn:btih:${hash}&dn=${encodeURIComponent(title)}`;
const hashFromMagnet = (magnet) => (String(magnet || "").match(/btih:([a-f0-9]+)/i) || [])[1] || "";

test("AnimeTosho maps feed results and byte sizes into provider releases", async () => {
  const provider = createAnimeToshoProvider({
    fetchJson: async (url) => {
      assert.match(String(url), /animetosho\.org/);
      return [{ title: "[Group] Example - 03 [1080p]", info_hash: HASH, total_size: 1610612736, seeders: 40, leechers: 2 }];
    },
    magnetFromHash, hashFromMagnet,
  });
  const results = await provider.search("Example");
  assert.equal(results[0].source, "AnimeTosho");
  assert.equal(results[0].size, "1.50 GB");
  assert.equal(results[0].seeds, 40);
});
