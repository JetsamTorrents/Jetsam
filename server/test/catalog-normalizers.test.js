/* SPDX-License-Identifier: GPL-3.0-or-later */
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  cleanNyaaQuery,
  dubTagsForTitle,
  normalizeName,
  normalizeStoredRating,
  parseAnimeRelease,
  parseJikanAge,
  parseRelease,
  releaseMatchesTitle,
  animeSeasonParse,
} = require("../src/services/catalog/normalizers");

test("release parser extracts season, episode, title and quality", () => {
  assert.deepEqual(parseRelease("The Office S02E03 1080p WEB-DL"), {
    season: 2,
    episode: 3,
    code: "s02e03",
    showTitle: "The Office",
    slug: "the-office",
    quality: "1080P",
  });
});

test("anime release parser handles standalone episode codes", () => {
  const parsed = parseAnimeRelease("[SubsPlease] One Piece - 1163 (1080p) [ABC].mkv");
  assert.equal(parsed.showTitle, "One Piece");
  assert.equal(parsed.episode, 1163);
  assert.equal(parsed.season, 1);
  assert.equal(parsed.slug, "one-piece");
});

test("anime title matching rejects franchise-only matches for a movie", () => {
  const series = { title: "One Piece", altTitles: [] };
  assert.equal(releaseMatchesTitle("one-piece", series), true);
  assert.equal(releaseMatchesTitle("one-piece-movie", series), false);
});

test("normalization helpers preserve their existing contracts", () => {
  assert.equal(normalizeName("One-Piece & Friends"), "one piece and friends");
  assert.equal(cleanNyaaQuery("One Piece　日本語"), "One Piece 日本語");
  assert.deepEqual(dubTagsForTitle("One Piece Latino Dual Audio"), ["Latino Dub", "Dual"]);
  assert.deepEqual(animeSeasonParse("Series Season 3"), { base: "Series", season: 3 });
  assert.equal(parseJikanAge("R - 17+ (violence & profanity)"), "17+");
  assert.equal(normalizeStoredRating(0.83), 8.3);
  assert.equal(normalizeStoredRating("N/A"), null);
});
