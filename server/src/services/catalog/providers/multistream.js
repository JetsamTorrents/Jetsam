/* SPDX-License-Identifier: GPL-3.0-or-later */

/**
 * MultiStream provider
 * Aggregates multiple streaming sources
 */

export function createMultistreamProvider({ fetchJson, fetchText }) {
  const BASE_URL = 'https://multistream.xyz';
  
  async function getMovieSources(imdbId, tmdbId) {
    try {
      const searchTerm = tmdbId ? `tmdb:${tmdbId}` : imdbId ? `imdb:${imdbId}` : '';
      if (!searchTerm) return [];
      
      const url = `${BASE_URL}/api/search?query=${encodeURIComponent(searchTerm)}`;
      const data = await fetchJson(url, { timeout: 10000 });
      
      if (!data || !data.sources) return [];
      
      return data.sources.map(source => ({
        url: source.url,
        quality: source.quality || 'Unknown',
        source: 'multistream',
        hasAds: true,
        type: 'movie',
        provider: source.provider,
      }));
    } catch (error) {
      console.error('[MultiStream] Movie sources error:', error.message);
      return [];
    }
  }

  async function getTvSources(imdbId, tmdbId, season, episode) {
    try {
      const searchTerm = tmdbId ? `tmdb:${tmdbId}` : imdbId ? `imdb:${imdbId}` : '';
      if (!searchTerm) return [];
      
      const url = `${BASE_URL}/api/search?query=${encodeURIComponent(searchTerm)}&season=${season}&episode=${episode}`;
      const data = await fetchJson(url, { timeout: 10000 });
      
      if (!data || !data.sources) return [];
      
      return data.sources.map(source => ({
        url: source.url,
        quality: source.quality || 'Unknown',
        source: 'multistream',
        hasAds: true,
        type: 'tv',
        season,
        episode,
        provider: source.provider,
      }));
    } catch (error) {
      console.error('[MultiStream] TV sources error:', error.message);
      return [];
    }
  }

  function getAllProviders() {
    return [
      {
        id: 'multistream',
        name: 'MultiStream',
        type: 'streaming',
        hasAds: true,
        categories: ['movies', 'tv'],
        quality: true,
      },
    ];
  }

  return {
    getMovieSources,
    getTvSources,
    getAllProviders,
  };
}
