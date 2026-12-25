/* SPDX-License-Identifier: GPL-3.0-or-later */
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createMetadataProviders } = require("../src/services/catalog/providers/metadata");

test("TVMaze metadata provider normalizes show details", async () => {
  const provider = createMetadataProviders({
    config: { integrations: { omdbApiKey: "" } },
    fetchJson: async () => [{
      show: {
        id: 123,
        name: "Example Show",
        summary: "<p>A show &amp; its story.</p>",
        rating: { average: 8.4 },
        premiered: "2024-01-01",
        genres: ["Drama"],
        status: "Running",
        network: { name: "Example Network" },
        externals: { imdb: "tt1234567" },
      },
    }],
    fetchText: async () => "",
    normalizeName: (value) => String(value).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim(),
    decodeEntities: (value) => String(value).replace(/&amp;/g, "&").replace(/<[^>]+>/g, ""),
    youtubeTrailerUrl: (id) => `https://www.youtube.com/watch?v=${id}`,
    parseJikanAge: () => null,
    cleanAgeRating: (value) => value || null,
  });

  const meta = await provider.tvmazeShowMeta("Example Show");
  assert.equal(meta.id, 123);
  assert.equal(meta.overview, "A show & its story.");
  assert.equal(meta.rating, 8.4);
  assert.equal(meta.year, 2024);
  assert.equal(meta.network, "Example Network");
});

test("metadata provider caches successful trailer lookups", async () => {
  let requests = 0;
  const provider = createMetadataProviders({
    config: { integrations: { omdbApiKey: "" } },
    fetchJson: async () => ({}),
    fetchText: async () => {
      requests += 1;
      return '... "videoId":"abcdefghijk","title":{"runs":[{"text":"Example Official Trailer"}]} ...';
    },
    normalizeName: (value) => String(value).toLowerCase(),
    decodeEntities: (value) => String(value),
    youtubeTrailerUrl: (id) => `https://www.youtube.com/watch?v=${id}`,
    parseJikanAge: () => null,
    cleanAgeRating: (value) => value || null,
  });

  assert.equal(await provider.findYoutubeTrailer("Example", "tv"), "https://www.youtube.com/watch?v=abcdefghijk");
  assert.equal(await provider.findYoutubeTrailer("Example", "tv"), "https://www.youtube.com/watch?v=abcdefghijk");
  assert.equal(requests, 1);
});
