/* SPDX-License-Identifier: GPL-3.0-or-later */
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createYtsProvider } = require("../src/services/catalog/providers/yts");

test("YTS provider falls back to the next host and remembers a working host", async () => {
  const calls = [];
  const provider = createYtsProvider({
    config: { integrations: { ytsBaseHost: "primary.example" } },
    fetchJson: async (url) => {
      calls.push(url);
      if (url.includes("primary.example")) throw new Error("primary unavailable");
      return {
        status: "ok",
        data: {
          movies: [{
            id: 7,
            title: "Example",
            title_long: "Example (2024)",
            year: 2024,
            mpa_rating: "PG-13",
            torrents: [{ hash: "0123456789abcdef0123456789abcdef01234567", quality: "1080p", seeds: 4 }],
          }],
        },
      };
    },
    magnetFromHash: (hash, title) => `magnet:?xt=urn:btih:${hash}&dn=${encodeURIComponent(title)}`,
    cleanAgeRating: (rating) => rating,
    youtubeTrailerUrl: () => null,
  });

  const [item] = await provider.ytsList({ query_term: "example" });
  assert.equal(item.title, "Example (2024)");
  assert.equal(item.ageRating, "PG-13");
  assert.match(item.magnets[0].magnet, /^magnet:/);
  assert.equal(calls.length, 2);

  await provider.ytsList({ query_term: "another" });
  assert.equal(calls.length, 3);
  assert.ok(calls[2].includes("movies-api.accel.li"));
});
