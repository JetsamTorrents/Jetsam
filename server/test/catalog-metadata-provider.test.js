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


test("TMDB and Fanart providers add TV backdrops, transparent logos and banners", async () => {
  const provider = createMetadataProviders({
    config: { integrations: { tmdbApiKey: "tmdb-key", fanartApiKey: "fanart-key", omdbApiKey: "" } },
    fetchJson: async (url) => {
      if (url.includes("api.tvmaze.com/search/shows")) return [{ show: {
        id: 9, name: "Example Show", premiered: "2024-01-01", summary: "<p>TVMaze synopsis</p>",
        rating: { average: 8.4 }, genres: ["Drama"], externals: { thetvdb: 456, imdb: "tt1234567" },
      } }];
      if (url.includes("/search/tv?")) return { results: [{ id: 123, name: "Example Show", first_air_date: "2024-01-01" }] };
      if (url.includes("/tv/123?")) return {
        id: 123,
        first_air_date: "2024-01-01",
        poster_path: "/poster.jpg",
        backdrop_path: "/backdrop.jpg",
        overview: "TMDB synopsis",
        vote_average: 8.2,
        vote_count: 200,
        genres: [{ name: "Drama" }],
        external_ids: { tvdb_id: 456, imdb_id: "tt1234567" },
        images: { logos: [{ iso_639_1: "en", file_path: "/logo.png", vote_average: 8.5 }] },
      };
      if (url.includes("/v3.2/tv/456?")) return {
        hdtvlogo: [{ lang: "en", likes: "9", url: "https://assets.example/show-logo.png" }],
        tvbanner: [{ lang: "en", likes: "4", url: "https://assets.example/show-banner.jpg" }],
        showbackground: [{ lang: "", likes: "3", url: "https://assets.example/show-background.jpg" }],
        tvposter: [{ lang: "en", likes: "5", url: "https://assets.example/show-poster.jpg" }],
      };
      throw new Error("Unexpected provider URL: " + url);
    },
    fetchText: async () => "",
    normalizeName: (value) => String(value).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim(),
    decodeEntities: (value) => String(value),
    youtubeTrailerUrl: (id) => `https://www.youtube.com/watch?v=${id}`,
    parseJikanAge: () => null,
    cleanAgeRating: (value) => value || null,
  });
  const tmdb = await provider.tmdbTvMeta("Example Show", 2024);
  assert.equal(tmdb.tmdbId, 123);
  assert.equal(tmdb.tvdbId, 456);
  assert.equal(tmdb.poster, "https://image.tmdb.org/t/p/w500/poster.jpg");
  assert.equal(tmdb.logo, "https://image.tmdb.org/t/p/w500/logo.png");
  const fanart = await provider.fanartTvArtwork(456);
  assert.equal(fanart.logo, "https://assets.example/show-logo.png");
  assert.equal(fanart.banner, "https://assets.example/show-banner.jpg");
  assert.equal(fanart.backdrop, "https://assets.example/show-background.jpg");
  assert.equal(fanart.poster, "https://assets.example/show-poster.jpg");
  const combined = await provider.tvmazeShowMeta("Example Show");
  assert.equal(combined.tvmazeId, 9);
  assert.equal(combined.tmdbId, 123);
  assert.equal(combined.logo, "https://assets.example/show-logo.png");
  assert.equal(combined.banner, "https://assets.example/show-banner.jpg");
  assert.equal(combined.backdrop, "https://assets.example/show-background.jpg");
});


test("Cinemeta supplies a no-key poster, backdrop, logo and metadata fallback", async () => {
  const provider = createMetadataProviders({
    config: { integrations: { omdbApiKey: "", tmdbApiKey: "", fanartApiKey: "" } },
    fetchJson: async (url) => {
      assert.equal(url, "https://v3-cinemeta.strem.io/meta/movie/tt1234567.json");
      return { meta: {
        id: "tt1234567", type: "movie", name: "Example Movie",
        poster: "https://images.example/poster.jpg",
        background: "https://images.example/background.jpg",
        logo: "https://images.example/logo.png",
        description: "A metadata fallback.", imdbRating: "8.1",
        releaseInfo: "2024", genres: ["Drama", "Mystery"], runtime: "2h 4min",
      } };
    },
    fetchText: async () => "",
    normalizeName: (value) => String(value).toLowerCase(),
    decodeEntities: (value) => String(value),
    youtubeTrailerUrl: () => null,
    parseJikanAge: () => null,
    cleanAgeRating: (value) => value || null,
  });
  const meta = await provider.cinemetaMeta("movie", "tt1234567");
  assert.equal(meta.poster, "https://images.example/poster.jpg");
  assert.equal(meta.backdrop, "https://images.example/background.jpg");
  assert.equal(meta.logo, "https://images.example/logo.png");
  assert.equal(meta.rating, 8.1);
  assert.equal(meta.year, 2024);
  assert.equal(meta.runtime, 124);
  assert.deepEqual(meta.genres, ["Drama", "Mystery"]);
});


test("IMDb suggestion provider resolves exact movie and TV titles without a key", async () => {
  let requests = 0;
  const provider = createMetadataProviders({
    config: { integrations: {} },
    fetchJson: async (url) => {
      requests += 1;
      assert.match(url, /v2\.sg\.media-imdb\.com\/suggestion\/e\/Example%20Title\.json/);
      return { d: [
        { id: "tt1111111", l: "Example Title", qid: "tvSeries", y: 2024, i: { imageUrl: "https://img.example/tv.jpg" }, s: "TV Actor" },
        { id: "tt2222222", l: "Example Title", qid: "movie", y: 2018, i: { imageUrl: "https://img.example/old.jpg" } },
        { id: "tt3333333", l: "Example Title", qid: "movie", y: 2024, i: { imageUrl: "https://img.example/movie.jpg" }, s: "Actor One, Actor Two" },
      ] };
    },
    fetchText: async () => "",
    normalizeName: (value) => String(value).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim(),
    decodeEntities: (value) => String(value),
    youtubeTrailerUrl: () => null,
    parseJikanAge: () => null,
    cleanAgeRating: (value) => value || null,
  });

  const movie = await provider.imdbSuggestionMeta("Example Title", 2024, "movie");
  assert.equal(movie.imdbId, "tt3333333");
  assert.equal(movie.poster, "https://img.example/movie.jpg");
  assert.deepEqual(movie.cast, ["Actor One", "Actor Two"]);
  assert.equal((await provider.imdbSuggestionMeta("Example Title", 2024, "movie")).imdbId, "tt3333333");
  assert.equal(requests, 1);
  const show = await provider.imdbSuggestionMeta("Example Title", 2024, "tv");
  assert.equal(show.imdbId, "tt1111111");
  assert.equal(show.poster, "https://img.example/tv.jpg");
  assert.equal(requests, 2);
});

test("Wikidata provider parses artwork, runtime and structured credits without a key", async () => {
  let requests = 0;
  const provider = createMetadataProviders({
    config: { integrations: {} },
    fetchJson: async (url, options) => {
      requests += 1;
      assert.match(url, /query-next\.wikidata\.org\/sparql/);
      assert.equal(options.headers.Accept, "application/sparql-results+json");
      const base = {
        item: { value: "http://www.wikidata.org/entity/Q123" },
        itemDescription: { value: "A drama film." },
        image: { value: "http://commons.wikimedia.org/wiki/Special:FilePath/Poster.jpg" },
        logo: { value: "https://commons.wikimedia.org/wiki/Special:FilePath/Logo.png" },
        banner: { value: "https://commons.wikimedia.org/wiki/Special:FilePath/Banner.jpg" },
        publicationDate: { value: "2021-03-04T00:00:00Z" },
        duration: { value: "+105" },
        countryLabel: { value: "United States" },
        directorLabel: { value: "Example Director" },
      };
      return { results: { bindings: [
        { ...base, genreLabel: { value: "Drama" } },
        { ...base, genreLabel: { value: "Mystery" } },
      ] } };
    },
    fetchText: async () => "",
    normalizeName: (value) => String(value).toLowerCase(),
    decodeEntities: (value) => String(value),
    youtubeTrailerUrl: () => null,
    parseJikanAge: () => null,
    cleanAgeRating: (value) => value || null,
  });

  const meta = await provider.wikidataMeta("tt1234567");
  assert.equal(meta.wikidataId, "Q123");
  assert.equal(meta.poster, "https://commons.wikimedia.org/wiki/Special:FilePath/Poster.jpg");
  assert.equal(meta.logo, "https://commons.wikimedia.org/wiki/Special:FilePath/Logo.png");
  assert.equal(meta.banner, "https://commons.wikimedia.org/wiki/Special:FilePath/Banner.jpg");
  assert.equal(meta.year, 2021);
  assert.equal(meta.runtime, 105);
  assert.deepEqual(meta.genres, ["Drama", "Mystery"]);
  assert.deepEqual(meta.countries, ["United States"]);
  assert.deepEqual(meta.directors, ["Example Director"]);
  await provider.wikidataMeta("tt1234567");
  assert.equal(requests, 1);
});

test("Wikipedia provider requires an exact title match and classifies wide artwork as backdrop", async () => {
  const provider = createMetadataProviders({
    config: { integrations: {} },
    fetchJson: async (url) => {
      assert.match(url, /en\.wikipedia\.org\/w\/api\.php/);
      return { query: { pages: [
        { title: "Example Filmography", extract: "Wrong result." },
        {
          title: "Example Film (2024 film)",
          extract: "Example Film is a 2024 feature film.",
          original: { source: "https://upload.wikimedia.org/example-wide.jpg", width: 1600, height: 900 },
          fullurl: "https://en.wikipedia.org/wiki/Example_Film",
          pageprops: { wikibase_item: "Q456" },
        },
      ] } };
    },
    fetchText: async () => "",
    normalizeName: (value) => String(value).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim(),
    decodeEntities: (value) => String(value),
    youtubeTrailerUrl: () => null,
    parseJikanAge: () => null,
    cleanAgeRating: (value) => value || null,
  });

  const meta = await provider.wikipediaMeta("Example Film", 2024);
  assert.equal(meta.overview, "Example Film is a 2024 feature film.");
  assert.equal(meta.poster, null);
  assert.equal(meta.backdrop, "https://upload.wikimedia.org/example-wide.jpg");
  assert.equal(meta.wikidataId, "Q456");
  assert.equal(meta.wikipediaUrl, "https://en.wikipedia.org/wiki/Example_Film");
});

test("TMDB TV metadata ignores an absent vote average", async () => {
  const provider = createMetadataProviders({
    config: { integrations: { tmdbApiKey: "tmdb-key" } },
    fetchJson: async (url) => {
      if (url.includes("/search/tv?")) return { results: [{ id: 20, name: "Example Show", first_air_date: "2024-01-01" }] };
      if (url.includes("/tv/20?")) return { id: 20, vote_average: null, vote_count: 100, first_air_date: "2024-01-01" };
      throw new Error("Unexpected provider URL: " + url);
    },
    fetchText: async () => "",
    normalizeName: (value) => String(value).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim(),
    decodeEntities: (value) => String(value),
    youtubeTrailerUrl: () => null,
    parseJikanAge: () => null,
    cleanAgeRating: (value) => value || null,
  });

  assert.equal((await provider.tmdbTvMeta("Example Show", 2024)).rating, null);
});
