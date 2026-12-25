/* SPDX-License-Identifier: GPL-3.0-or-later */
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createAniListProvider } = require("../src/services/catalog/providers/anilist");

test("AniList provider maps metadata and clamps requested page sizes", async () => {
  let request;
  const provider = createAniListProvider({
    fetchText: async (url, options) => {
      request = { url, options };
      return JSON.stringify({
        data: {
          Page: {
            media: [{
              id: 10,
              idMal: 20,
              title: { english: "Example", romaji: "Rei", native: "例" },
              coverImage: { large: "poster.jpg" },
              bannerImage: "banner.jpg",
              averageScore: 85,
              seasonYear: 2024,
              episodes: 12,
              genres: ["Drama"],
              description: "An example &amp; summary",
              isAdult: false,
              trailer: { site: "youtube", id: "abcdefghijk" },
            }],
          },
        },
      });
    },
    decodeEntities: (value) => String(value).replace(/&amp;/g, "&"),
    youtubeTrailerUrl: (id) => `https://www.youtube.com/watch?v=${id}`,
  });

  const [item] = await provider.anilistTrending(1, 99);
  assert.equal(request.url, "https://graphql.anilist.co");
  assert.deepEqual(JSON.parse(request.options.body).variables, { p: 1, pp: 50 });
  assert.equal(item.title, "Example");
  assert.deepEqual(item.altTitles, ["Example", "Rei", "例"]);
  assert.equal(item.rating, 8.5);
  assert.equal(item.overview, "An example & summary");
  assert.equal(item.trailerUrl, "https://www.youtube.com/watch?v=abcdefghijk");
});
