/* SPDX-License-Identifier: GPL-3.0-or-later */

import test from "node:test";
import assert from "node:assert/strict";
import { createSolidTorrentsProvider } from "../src/services/catalog/providers/solidTorrents.js";

const HASH = "0123456789abcdef0123456789abcdef01234567";
const magnetFromHash = (hash, title) => `magnet:?xt=urn:btih:${hash}&dn=${encodeURIComponent(title)}`;
const hashFromMagnet = (magnet) => (String(magnet || "").match(/btih:([a-f0-9]+)/i) || [])[1] || "";

test("SolidTorrents maps search results into provider releases", async () => {
  const provider = createSolidTorrentsProvider({
    fetchJson: async (url) => {
      assert.match(String(url), /solidtorrents\.to/);
      return { results: [{ title: "Example Film 2024 720p", infohash: HASH, magnet: `magnet:?xt=urn:btih:${HASH}`, seeds: 4 }] };
    },
    magnetFromHash, hashFromMagnet,
  });
  const results = await provider.search("Example Film", 2);
  assert.equal(results[0].source, "SolidTorrents");
  assert.equal(results[0].hash, HASH);
});
