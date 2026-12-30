/* SPDX-License-Identifier: GPL-3.0-or-later */

import test from "node:test";
import assert from "node:assert/strict";
import { createYtsProvider } from "../src/services/catalog/providers/yts.js";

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
  assert.ok(calls[1].includes("with_rt_ratings=true"));
  assert.match(item.magnets[0].magnet, /^magnet:/);
  assert.equal(calls.length, 2);

  await provider.ytsList({ query_term: "another" });
  assert.equal(calls.length, 3);
  assert.ok(calls[2].includes("movies-api.accel.li"));
});

test("YTS detail metadata is enriched by TMDB and OMDb without replacing torrent sources", async () => {
  const provider = createYtsProvider({
    config: { integrations: { ytsBaseHost: "api.example", tmdbApiKey: "tmdb-key", omdbApiKey: "omdb-key", fanartApiKey: "fanart-key" } },
    fetchJson: async (url) => {
      if (url.includes("api.example")) {
        return { status: "ok", data: { movie: {
          id: 7, title: "Example", title_long: "Example (2024)", imdb_code: "tt1234567",
          year: 2024, large_cover_image: "old-poster.jpg",
          torrents: [{ hash: "0123456789abcdef0123456789abcdef01234567", quality: "1080p", seeds: 8 }],
        } } };
      }
      if (url.includes("/find/tt1234567")) return { movie_results: [{ id: 99 }] };
      if (url.includes("/movie/99")) return {
        poster_path: "/poster.jpg", backdrop_path: "/backdrop.jpg",
        images: { logos: [{ iso_639_1: "en", file_path: "/logo.png", vote_average: 8.2 }] },
        overview: "TMDB overview", release_date: "2023-05-01", runtime: 111,
        vote_average: 7.8, vote_count: 500, genres: [{ name: "Drama" }],
      };
      if (url.includes("webservice.fanart.tv/v3.2/movies/99")) return {
        hdmovielogo: [{ lang: "en", likes: "12", url: "https://assets.example/movie-logo.png" }],
        moviebanner: [{ lang: "en", likes: "8", url: "https://assets.example/movie-banner.jpg" }],
        moviebackground: [{ lang: "", likes: "5", url: "https://assets.example/movie-background.jpg" }],
      };
      if (url.includes("omdbapi.com")) return {
        Response: "True", Rated: "PG-13", Plot: "OMDb plot", imdbRating: "7.9", imdbVotes: "2,000",
        Year: "2023", Runtime: "111 min", Genre: "Drama, Mystery",
      };
      throw new Error("Unexpected provider URL: " + url);
    },
    magnetFromHash: (hash, title) => `magnet:?xt=urn:btih:${hash}&dn=${encodeURIComponent(title)}`,
    cleanAgeRating: (rating) => rating || null,
    youtubeTrailerUrl: () => null,
  });

  const response = await provider.ytsFetchJson("/movie_details.json?movie_id=7");
  const item = provider.ytsItem(response.data.movie);
  assert.equal(item.poster, "https://image.tmdb.org/t/p/w500/poster.jpg");
  assert.equal(item.backdrop, "https://assets.example/movie-background.jpg");
  assert.equal(item.logo, "https://assets.example/movie-logo.png");
  assert.equal(item.banner, "https://assets.example/movie-banner.jpg");
  assert.equal(item.overview, "TMDB overview");
  assert.equal(item.rating, 7.8);
  assert.equal(item.ageRating, "PG-13");
  assert.deepEqual(item.genres, ["Drama"]);
  assert.equal(item.runtime, 111);
  assert.equal(item.magnets.length, 1);
});


test("YTS metadata ignores external ratings without enough votes", async () => {
  const provider = createYtsProvider({
    config: { integrations: { ytsBaseHost: "api.example", tmdbApiKey: "tmdb-key", omdbApiKey: "omdb-key" } },
    fetchJson: async (url) => {
      if (url.includes("api.example")) return { status: "ok", data: { movie: {
        id: 8, title: "Niche Example", title_long: "Niche Example (2024)", imdb_code: "tt7654321", rating: 10,
      } } };
      if (url.includes("/find/tt7654321")) return { movie_results: [{ id: 101 }] };
      if (url.includes("/movie/101")) return {
        vote_average: 10, vote_count: 8, release_date: "2024-01-01", genres: [],
      };
      if (url.includes("omdbapi.com")) return {
        Response: "True", Rated: "N/A", imdbRating: "10.0", imdbVotes: "42",
      };
      throw new Error("Unexpected provider URL: " + url);
    },
    magnetFromHash: () => null,
    cleanAgeRating: (rating) => rating || null,
    youtubeTrailerUrl: () => null,
  });

  const response = await provider.ytsFetchJson("/movie_details.json?movie_id=8");
  assert.equal(provider.ytsItem(response.data.movie).rating, null);
});


test("YTS Rotten Tomatoes lookup matches the exact IMDb id and returns both scores", async () => {
  const provider = createYtsProvider({
    config: { integrations: { ytsBaseHost: "api.example" } },
    fetchJson: async (url) => {
      assert.match(url, /with_rt_ratings=true/);
      return { status: "ok", data: { movies: [
        { imdb_code: "tt7654321", title: "Other Movie", rt_critics_score: 1 },
        { imdb_code: "tt1234567", title: "Example", rt_critics_score: 93, rt_critics_rating: "Certified Fresh", rt_audience_score: 88, rt_audience_rating: "Upright" },
      ] } };
    },
    magnetFromHash: () => null,
    cleanAgeRating: (rating) => rating || null,
    youtubeTrailerUrl: () => null,
  });
  const result = await provider.ytsRtMeta("tt1234567");
  assert.equal(result.rtCriticsScore, 93);
  assert.equal(result.rtCriticsRating, "Certified Fresh");
  assert.equal(result.rtAudienceScore, 88);
  assert.equal(result.rtAudienceRating, "Upright");
});


test("TMDB does not turn a missing vote average into zero", async () => {
  const provider = createYtsProvider({
    config: { integrations: { tmdbApiKey: "tmdb-key" } },
    fetchJson: async (url) => {
      if (url.includes("/find/tt1234567")) return { movie_results: [{ id: 99, vote_count: 500 }] };
      if (url.includes("/movie/99")) return {
        id: 99, vote_average: null, vote_count: 500, release_date: "2024-01-01",
      };
      throw new Error("Unexpected URL: " + url);
    },
    magnetFromHash: () => null,
    cleanAgeRating: (rating) => rating || null,
    youtubeTrailerUrl: () => null,
  });
  const result = await provider.tmdbMovieMeta("tt1234567");
  assert.equal(result.rating, null);
});
