/* SPDX-License-Identifier: GPL-3.0-or-later */
/**
 * Watchmode Provider
 * Metadata provider for movies and TV shows
 * Provides streaming availability and aggregated metadata
 */

function createWatchmodeProvider({ config, fetchJson }) {
  const cache = new Map();
  const CACHE_TTL = 24 * 3600 * 1000;

  const API_BASE = "https://api.watchmode.com/v1";
  const API_KEY = config.integrations.watchmodeApiKey;

  function getHeaders() {
    const headers = {
      "Content-Type": "application/json",
    };
    if (API_KEY) {
      headers["X-API-Key"] = API_KEY;
    }
    return headers;
  }

  async function watchmodeMovieMeta(imdbId, tmdbId) {
    if (!imdbId && !tmdbId) return null;
    
    const cacheKey = `watchmode-movie:${imdbId || tmdbId}`;
    const cached = cache.get(cacheKey);
    if (cached && Date.now() - cached.at < CACHE_TTL) return cached.value;
    
    try {
      const searchId = imdbId ? `imdb:${imdbId}` : `tmdb:${tmdbId}`;
      const url = `${API_BASE}/title/${encodeURIComponent(searchId)}/details/`;
      const data = await fetchJson(url, {
        timeout: 10000,
        headers: getHeaders(),
      });
      
      const movie = data?.movie || data;
      if (!movie) return null;
      
      const meta = {
        imdbId: movie.imdb_id,
        tmdbId: movie.tmdb_id ? Number(movie.tmdb_id) : null,
        title: movie.title,
        year: movie.year ? Number(movie.year) : null,
        overview: movie.plot_overview || movie.overview || "",
        rating: movie.user_rating != null && Number.isFinite(Number(movie.user_rating)) ? Number(movie.user_rating) : null,
        runtime: movie.runtime_minutes != null && Number.isFinite(Number(movie.runtime_minutes)) ? Number(movie.runtime_minutes) : null,
        genres: movie.genre_names || movie.genres || [],
        poster: movie.poster_url || null,
        backdrop: movie.backdrop_url || null,
        // Watchmode-specific: streaming availability
        streamingSources: movie.source_regions || [],
        usRating: movie.us_rating || null,
      };
      
      cache.set(cacheKey, { at: Date.now(), value: meta });
      return meta;
    } catch (e) {
      return null;
    }
  }

  async function watchmodeTvMeta(imdbId, tmdbId, tvdbId) {
    if (!imdbId && !tmdbId && !tvdbId) return null;
    
    const cacheKey = `watchmode-tv:${imdbId || tmdbId || tvdbId}`;
    const cached = cache.get(cacheKey);
    if (cached && Date.now() - cached.at < CACHE_TTL) return cached.value;
    
    try {
      const searchId = imdbId ? `imdb:${imdbId}` : tmdbId ? `tmdb:${tmdbId}` : `tvdb:${tvdbId}`;
      const url = `${API_BASE}/title/${encodeURIComponent(searchId)}/details/`;
      const data = await fetchJson(url, {
        timeout: 10000,
        headers: getHeaders(),
      });
      
      const show = data?.tv || data;
      if (!show) return null;
      
      const meta = {
        imdbId: show.imdb_id,
        tmdbId: show.tmdb_id ? Number(show.tmdb_id) : null,
        tvdbId: show.tvdb_id ? Number(show.tvdb_id) : null,
        title: show.title,
        year: show.year ? Number(show.year) : null,
        overview: show.plot_overview || show.overview || "",
        rating: show.user_rating != null && Number.isFinite(Number(show.user_rating)) ? Number(show.user_rating) : null,
        runtime: show.runtime_minutes != null && Number.isFinite(Number(show.runtime_minutes)) ? Number(show.runtime_minutes) : null,
        genres: show.genre_names || show.genres || [],
        poster: show.poster_url || null,
        backdrop: show.backdrop_url || null,
        streamingSources: show.source_regions || [],
        usRating: show.us_rating || null,
        network: show.network || null,
        status: show.status || null,
      };
      
      cache.set(cacheKey, { at: Date.now(), value: meta });
      return meta;
    } catch (e) {
      return null;
    }
  }

  async function watchmodeSearch(query, type = "movie") {
    if (!query) return [];
    
    const cacheKey = `watchmode-search:${query}:${type}`;
    const cached = cache.get(cacheKey);
    if (cached && Date.now() - cached.at < CACHE_TTL) return cached.value;
    
    try {
      const url = `${API_BASE}/search/?search_field=name&search_value=${encodeURIComponent(query)}&type=${type}`;
      const data = await fetchJson(url, {
        timeout: 10000,
        headers: getHeaders(),
      });
      
      const results = data?.results || [];
      const items = results.map((r) => ({
        id: r.id,
        title: r.title,
        year: r.year,
        type: r.type,
        poster: r.poster_url,
      }));
      
      cache.set(cacheKey, { at: Date.now(), value: items });
      return items;
    } catch (e) {
      return [];
    }
  }

  return { watchmodeMovieMeta, watchmodeTvMeta, watchmodeSearch };
}

export { createWatchmodeProvider };
