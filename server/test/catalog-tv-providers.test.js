/* SPDX-License-Identifier: GPL-3.0-or-later */

import test from "node:test";
import assert from "node:assert/strict";
import { createEztvProvider } from "../src/services/catalog/providers/eztv.js";
import { createLimeTorrentsProvider } from "../src/services/catalog/providers/limeTorrents.js";
import { createTvAggregator } from "../src/services/catalog/tvAggregation.js";
import { parseRelease, normalizeStoredRating } from "../src/services/catalog/normalizers.js";

test("TV source adapter maps EZTV entries and groups LimeTorrents movie releases", () => {
  const eztv = createEztvProvider({
    fetchJson: async () => ({ torrents: [] }),
    magnetFromHash: (hash, title) => `magnet:?xt=urn:btih:${hash}&dn=${encodeURIComponent(title)}`,
    hashFromMagnet: (magnet) => (String(magnet).match(/btih:([a-z0-9]+)/i) || [])[1] || "",
  });
  const lime = createLimeTorrentsProvider({
    fetchText: async () => "",
    decodeEntities: (value) => String(value),
    magnetFromHash: (hash, title) => `magnet:?xt=urn:btih:${hash}&dn=${encodeURIComponent(title)}`,
    slugify: (value) => String(value).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""),
  });

  const item = eztv.eztvItem({
    id: 1,
    title: "Example.Show.S01E01.1080p",
    magnet_url: "magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567",
    seeds: 5,
  });
  assert.equal(item.kind, "tv");
  assert.equal(item.magnets[0].seeds, 5);

  const [movie] = lime.limeMovieItems([{
    title: "Example Film (2024) 1080p WEB-DL",
    magnet: "magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567",
    hash: "0123456789abcdef0123456789abcdef01234567",
    category: "Movies",
    size: "2 GiB",
    seeds: 10,
  }]);
  assert.equal(movie.title, "Example Film (2024)");
  assert.equal(movie.year, 2024);
});

test("TV aggregation rejects database failures instead of treating them as cache misses", async () => {
  const aggregator = createTvAggregator({
    parseRelease,
    hashFromMagnet: () => "",
    rowToItem: (row) => row,
    cacheItem: async () => {},
    normalizeStoredRating,
    tvmazeShowMeta: async () => null,
    findYoutubeTrailer: async () => null,
    omdbAgeRating: async () => null,
    tvmazeEpisodeMeta: async () => null,
  });
  const db = {
    prepare() {
      return { async get() { throw new Error("TV cache unavailable"); } };
    },
  };

  await assert.rejects(
    aggregator.aggregateEztv(db, [{ title: "Example.Show.S01E01", magnet: "magnet:?xt=urn:btih:abc" }]),
    /TV cache unavailable/,
  );
});