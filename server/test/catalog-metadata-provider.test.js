/* SPDX-License-Identifier: GPL-3.0-or-later */

import test from "node:test";
import assert from "node:assert/strict";
import { createMetadataProviders } from "../src/services/catalog/providers/metadata.js";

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

test("Kitsu enriches missing anime metadata without replacing AniList fields", async () => {
  const provider = createMetadataProviders({
    config: { integrations: { omdbApiKey: "" } },
    fetchJson: async (url) => {
      assert.match(url, /kitsu\.io\/api\/edge\/anime/);
      return {
        data: [{
          id: "42",
          attributes: {
            canonicalTitle: "Example Anime",
            titles: { en: "Example Anime", en_jp: "Example Anime JP" },
            posterImage: { large: "https://img.example/poster.jpg" },
            coverImage: { large: "https://img.example/banner.jpg" },
            synopsis: "A metadata fallback.",
            averageRating: "86.5",
            startDate: "2020-04-01",
            ageRating: "PG",
            episodeCount: 12,
            episodeLength: 24,
            subtype: "TV",
          },
          relationships: { genres: { data: [{ type: "genres", id: "3" }] } },
        }],
        included: [{ type: "genres", id: "3", attributes: { name: "Adventure" } }],
      };
    },
    fetchText: async () => "",
    normalizeName: (value) => String(value).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim(),
    decodeEntities: (value) => String(value),
    youtubeTrailerUrl: (id) => `https://www.youtube.com/watch?v=${id}`,
    parseJikanAge: () => null,
    cleanAgeRating: (value) => value || null,
  });

  const item = { title: "Example Anime", poster: null, overview: "", rating: null, year: null, genres: [], idMal: null };
  await provider.enrichAnimeAgeRating(item);
  assert.equal(item.poster, "https://img.example/poster.jpg");
  assert.equal(item.backdrop, "https://img.example/banner.jpg");
  assert.equal(item.overview, "A metadata fallback.");
  assert.equal(item.rating, 8.65);
  assert.equal(item.year, 2020);
  assert.deepEqual(item.genres, ["Adventure"]);
  assert.equal(item.ageRating, "PG");
  assert.equal(item.episodes, 12);
  assert.equal(item.duration, 24);
  assert.equal(item.format, "TV");
});


test("Kitsu does not turn a missing average rating into zero", async () => {
  const provider = createMetadataProviders({
    config: { integrations: { omdbApiKey: "" } },
    fetchJson: async () => ({
      data: [{ id: "43", attributes: { canonicalTitle: "Unrated Example", averageRating: null } }],
      included: [],
    }),
    fetchText: async () => "",
    normalizeName: (value) => String(value).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim(),
    decodeEntities: (value) => String(value),
    youtubeTrailerUrl: () => null,
    parseJikanAge: () => null,
    cleanAgeRating: () => null,
  });
  const item = { title: "Unrated Example", poster: null, overview: "", rating: null, year: null, genres: [], idMal: null };
  await provider.enrichAnimeAgeRating(item);
  assert.equal(item.rating, null);
});
