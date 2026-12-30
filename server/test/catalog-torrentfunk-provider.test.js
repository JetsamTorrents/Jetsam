/* SPDX-License-Identifier: GPL-3.0-or-later */

import test from "node:test";
import assert from "node:assert/strict";
import { createTorrentFunkProvider } from "../src/services/catalog/providers/torrentFunk.js";

const HASH = "0123456789abcdef0123456789abcdef01234567";
const magnetFromHash = (hash, title) => `magnet:?xt=urn:btih:${hash}&dn=${encodeURIComponent(title)}`;
const hashFromMagnet = (magnet) => (String(magnet || "").match(/btih:([a-f0-9]+)/i) || [])[1] || "";

test("TorrentFunk maps search results into provider releases", async () => {
  const provider = createTorrentFunkProvider({
    fetchJson: async (url) => {
      assert.match(String(url), /torrentfunk\.com/);
      return { results: [{ name: "Example Show S01E02 1080p", infohash: HASH, size: "700 MB", seeders: 12, leechers: 1 }] };
    },
    magnetFromHash, hashFromMagnet,
  });
  const results = await provider.search("Example Show", "tv");
  assert.equal(results[0].source, "TorrentFunk");
  // Quality is not extracted from text matching - use video metadata instead
  assert.equal(results[0].quality, "");
  assert.match(results[0].magnet, /^magnet:\?xt=urn:btih:/);
});
