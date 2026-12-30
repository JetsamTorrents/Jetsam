/* SPDX-License-Identifier: GPL-3.0-or-later */
import { createCinemetaProvider } from "./cinemeta.js";
import { createImdbSuggestionsProvider } from "./imdbSuggestions.js";
import { createWikipediaProvider } from "./wikipedia.js";
import { createWikidataProvider } from "./wikidata.js";
import { createTmdbProvider } from "./tmdb.js";
import { createFanartProvider } from "./fanart.js";
import { createTvmazeProvider } from "./tvmaze.js";
import { createYoutubeTrailerProvider } from "./youtubeTrailer.js";
import { createJikanProvider } from "./jikan.js";
import { createKitsuProvider } from "./kitsu.js";
import { createOmdbProvider } from "./omdb.js";

function createMetadataProviders({
  config,
  fetchJson,
  fetchText,
  normalizeName,
  decodeEntities,
  youtubeTrailerUrl,
  parseJikanAge,
  cleanAgeRating,
}) {
  function stripHtml(value) {
    return decodeEntities(String(value || "").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
  }

  const { cinemetaMeta } = createCinemetaProvider({ fetchJson });
  const { imdbSuggestionMeta } = createImdbSuggestionsProvider({ fetchJson, normalizeName });
  const { wikipediaMeta } = createWikipediaProvider({ fetchJson, normalizeName, stripHtml });
  const { wikidataMeta } = createWikidataProvider({ fetchJson });
  const { tmdbMovieMeta, tmdbTvMeta } = createTmdbProvider({ config, fetchJson, normalizeName });
  const { fanartTvArtwork } = createFanartProvider({ config, fetchJson });
  const { findYoutubeTrailer } = createYoutubeTrailerProvider({ fetchText, normalizeName, youtubeTrailerUrl });
  const { jikanAnimeMeta } = createJikanProvider({ fetchJson, parseJikanAge });
  const { kitsuAnimeMeta } = createKitsuProvider({ fetchJson, normalizeName, cleanAgeRating });
  const { omdbAgeRating } = createOmdbProvider({ config, fetchJson, cleanAgeRating });
  const { tvmazeShowMeta, tvmazeEpisodeMeta } = createTvmazeProvider({
    fetchJson,
    normalizeName,
    stripHtml,
    tmdbTvMeta,
    cinemetaMeta,
    fanartTvArtwork,
    enrichPublicMetadata,
  });

  async function enrichPublicMetadata(item, kind = "movie") {
    if (!item || !String(item.title || "").trim()) return false;
    let changed = false;
    const assign = (field, value) => {
      if (value == null || value === "") return;
      const missing = item[field] == null || item[field] === ""
        || (Array.isArray(item[field]) && item[field].length === 0);
      if (missing) {
        item[field] = value;
        changed = true;
      }
    };

    let imdb = null;
    if (!item.imdbId || !item.poster) {
      imdb = await imdbSuggestionMeta(item.imdbId || item.title, item.year, kind).catch(() => null);
      if (imdb) {
        assign("imdbId", imdb.imdbId);
        assign("poster", imdb.poster);
        assign("year", imdb.year);
        assign("cast", imdb.cast);
      }
    }

    const imdbId = String(item.imdbId || (imdb && imdb.imdbId) || "");
    const needCinemeta = !item.poster || !item.backdrop || !item.logo || !item.overview
      || item.rating == null || !item.year || !item.runtime || !(item.genres && item.genres.length);
    const needWikidata = Boolean(imdbId) && (!item.wikidataId || !item.logo || !item.banner
      || !item.runtime || !(item.genres && item.genres.length) || !(item.countries && item.countries.length)
      || !(item.directors && item.directors.length));
    const needWikipedia = !item.overview || !item.poster || !item.backdrop;
    const results = await Promise.allSettled([
      imdbId && needCinemeta ? cinemetaMeta(kind, imdbId) : Promise.resolve(null),
      imdbId && needWikidata ? wikidataMeta(imdbId) : Promise.resolve(null),
      needWikipedia ? wikipediaMeta(item.title, item.year) : Promise.resolve(null),
    ]);
    const cinemeta = results[0].status === "fulfilled" ? results[0].value : null;
    const wikidata = results[1].status === "fulfilled" ? results[1].value : null;
    const wikipedia = results[2].status === "fulfilled" ? results[2].value : null;

    if (cinemeta) {
      for (const field of ["poster", "backdrop", "logo", "overview", "rating", "year", "runtime", "genres", "imdbId"]) {
        assign(field, cinemeta[field]);
      }
    }
    if (wikidata) {
      for (const field of ["wikidataId", "wikidataUrl", "description", "poster", "logo", "banner", "year", "runtime", "genres", "countries", "directors"]) {
        assign(field, wikidata[field]);
      }
      if (!item.overview && wikidata.description) assign("overview", wikidata.description);
    }
    if (wikipedia) {
      for (const field of ["overview", "poster", "backdrop", "wikipediaUrl", "wikidataId", "year"]) {
        assign(field, wikipedia[field]);
      }
    }
    if (kind === "movie" && config.integrations.tmdbApiKey && (!item.poster || !item.backdrop || !item.overview)) {
      const tmdb = await tmdbMovieMeta(item.title, item.year).catch(() => null);
      if (tmdb) {
        for (const field of ["tmdbId", "imdbId", "poster", "backdrop", "overview", "rating", "year", "runtime", "genres"]) {
          assign(field, tmdb[field]);
        }
      }
    }
    return changed;
  }

  async function enrichAnimeAgeRating(item) {
    if (!item) return;
    const missing = !item.poster || !item.overview || !item.year || item.rating == null
      || !(item.genres && item.genres.length) || !item.ageRating;
    const jobs = [];
    if (item.idMal && missing) jobs.push(jikanAnimeMeta(item.idMal));
    if (missing) jobs.push(kitsuAnimeMeta(item.title));
    const results = await Promise.allSettled(jobs);
    for (const result of results) {
      if (result.status !== "fulfilled" || !result.value) continue;
      const meta = result.value;
      if (!item.poster && meta.poster) item.poster = meta.poster;
      if (!item.backdrop && meta.backdrop) item.backdrop = meta.backdrop;
      if (!item.overview && meta.overview) item.overview = meta.overview;
      if (item.rating == null && meta.rating != null) item.rating = meta.rating;
      if (!item.year && meta.year) item.year = meta.year;
      if (!(item.genres && item.genres.length) && meta.genres && meta.genres.length) item.genres = meta.genres;
      if (!item.ageRating && meta.ageRating) item.ageRating = meta.ageRating;
      if (!item.trailerUrl && meta.trailerUrl) item.trailerUrl = meta.trailerUrl;
      if (!item.episodes && meta.episodes) item.episodes = meta.episodes;
      if (!item.duration && meta.duration) item.duration = meta.duration;
      if (!item.format && meta.format) item.format = meta.format;
      if (!(item.altTitles && item.altTitles.length) && meta.altTitles && meta.altTitles.length) item.altTitles = meta.altTitles;
    }
  }

  return {
    tvmazeShowMeta,
    tmdbTvMeta,
    fanartTvArtwork,
    cinemetaMeta,
    imdbSuggestionMeta,
    wikipediaMeta,
    wikidataMeta,
    enrichPublicMetadata,
    findYoutubeTrailer,
    tvmazeEpisodeMeta,
    enrichAnimeAgeRating,
    omdbAgeRating,
    jikanAnimeMeta,
    kitsuAnimeMeta,
  };
}

export { createMetadataProviders };
