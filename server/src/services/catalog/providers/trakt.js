/* SPDX-License-Identifier: GPL-3.0-or-later */
/**
 * Trakt.tv Provider
 * Metadata provider for movies and TV shows
 * Provides ratings, watch history, and recommendations
 */

function createTraktProvider({ config, fetchJson }) {
  const cache = new Map();
  const CACHE_TTL = 24 * 3600 * 1000; // 24 hours

  const API_BASE = "https://api.trakt.tv";
  const API_VERSION = "2";

  function getHeaders() {
    const apiKey = config.integrations.traktApiKey;
    const clientId = config.integrations.traktClientId;
    const clientSecret = config.integrations.traktClientSecret;
    
    const headers = {
      "Content-Type": "application/json",
      "trakt-api-version": API_VERSION,
    };
    
    if (apiKey) {
      headers["trakt-api-key"] = apiKey;
    }
    
    if (clientId) {
      headers["trakt-client-id"] = clientId;
    }
    
    if (clientSecret) {
      headers["trakt-client-secret"] = clientSecret;
    }
    
    return headers;
  }

  async function traktMovieMeta(imdbId, tmdbId) {
    if (!imdbId && !tmdbId) return null;
    
    const cacheKey = `trakt-movie:${imdbId || tmdbId}`;
    const cached = cache.get(cacheKey);
    if (cached && Date.now() - cached.at < CACHE_TTL) return cached.value;
    
    try {
      const lookupId = imdbId ? `imdb:${imdbId}` : `tmdb:${tmdbId}`;
      const url = `${API_BASE}/search/${encodeURIComponent(lookupId)}?type=movie`;
      const data = await fetchJson(url, { 
        timeout: 10000,
        headers: getHeaders()
      });
      
      const movie = (data || [])[0];
      if (!movie || !movie.movie) return null;
      
      const meta = {
        traktId: movie.movie.ids?.trakt,
        imdbId: movie.movie.ids?.imdb,
        tmdbId: movie.movie.ids?.tmdb,
        title: movie.movie.title,
        year: movie.movie.year,
        overview: movie.movie.overview,
        rating: movie.movie.rating != null && Number.isFinite(Number(movie.movie.rating)) ? Number(movie.movie.rating) : null,
        votes: movie.movie.votes != null && Number.isFinite(Number(movie.movie.votes)) ? Number(movie.movie.votes) : null,
        runtime: movie.movie.runtime != null && Number.isFinite(Number(movie.movie.runtime)) ? Number(movie.movie.runtime) : null,
        genres: movie.movie.genres || [],
        poster: movie.movie.images?.poster?.full || null,
        backdrop: movie.movie.images?.fanart?.full || null,
      };
      
      cache.set(cacheKey, { at: Date.now(), value: meta });
      return meta;
    } catch (e) {
      return null;
    }
  }

  async function traktTvMeta(imdbId, tmdbId, tvdbId) {
    if (!imdbId && !tmdbId && !tvdbId) return null;
    
    const cacheKey = `trakt-tv:${imdbId || tmdbId || tvdbId}`;
    const cached = cache.get(cacheKey);
    if (cached && Date.now() - cached.at < CACHE_TTL) return cached.value;
    
    try {
      const lookupId = imdbId ? `imdb:${imdbId}` : tmdbId ? `tmdb:${tmdbId}` : `tvdb:${tvdbId}`;
      const url = `${API_BASE}/search/${encodeURIComponent(lookupId)}?type=show`;
      const data = await fetchJson(url, { 
        timeout: 10000,
        headers: getHeaders()
      });
      
      const show = (data || [])[0];
      if (!show || !show.show) return null;
      
      const meta = {
        traktId: show.show.ids?.trakt,
        imdbId: show.show.ids?.imdb,
        tmdbId: show.show.ids?.tmdb,
        tvdbId: show.show.ids?.tvdb,
        title: show.show.title,
        year: show.show.year,
        overview: show.show.overview,
        rating: show.show.rating != null && Number.isFinite(Number(show.show.rating)) ? Number(show.show.rating) : null,
        votes: show.show.votes != null && Number.isFinite(Number(show.show.votes)) ? Number(show.show.votes) : null,
        runtime: show.show.runtime != null && Number.isFinite(Number(show.show.runtime)) ? Number(show.show.runtime) : null,
        genres: show.show.genres || [],
        poster: show.show.images?.poster?.full || null,
        backdrop: show.show.images?.fanart?.full || null,
        seasons: show.show.seasons ? show.show.seasons.map((s) => ({
          season: s.number,
          episodes: s.episodes,
          title: s.title,
        })) : [],
      };
      
      cache.set(cacheKey, { at: Date.now(), value: meta });
      return meta;
    } catch (e) {
      return null;
    }
  }

  return { traktMovieMeta, traktTvMeta };
}

export { createTraktProvider };
