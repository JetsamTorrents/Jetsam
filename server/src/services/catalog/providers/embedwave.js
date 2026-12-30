/* SPDX-License-Identifier: GPL-3.0-or-later */

/**
 * EmbedWave streaming provider
 * Simple embed-based streaming
 */

export function createEmbedwaveProvider({ fetchJson, fetchText }) {
  const BASE_URL = 'https://embedwave.to';
  
  async function getMovieSources(imdbId, tmdbId) {
    try {
      const searchTerm = tmdbId ? `tmdb${tmdbId}` : imdbId;
      if (!searchTerm) return [];
      
      const url = `${BASE_URL}/embed?tmdb=${tmdbId || imdbId}`;
      const html = await fetchText(url, { timeout: 8000 });
      
      if (html.includes('File not found')) return [];
      
      return [{
        url,
        quality: 'Unknown',
        source: 'embedwave',
        hasAds: true,
        type: 'movie',
      }];
    } catch (error) {
      return [];
    }
  }

  async function getTvSources(imdbId, tmdbId, season, episode) {
    try {
      const searchTerm = tmdbId ? `tmdb${tmdbId}` : imdbId;
      if (!searchTerm) return [];
      
      const url = `${BASE_URL}/embed?tmdb=${tmdbId || imdbId}&s=${season}&e=${episode}`;
      const html = await fetchText(url, { timeout: 8000 });
      
      if (html.includes('File not found')) return [];
      
      return [{
        url,
        quality: 'Unknown',
        source: 'embedwave',
        hasAds: true,
        type: 'tv',
        season,
        episode,
      }];
    } catch (error) {
      return [];
    }
  }

  function getAllProviders() {
    return [
      {
        id: 'embedwave',
        name: 'EmbedWave',
        type: 'streaming',
        hasAds: true,
        categories: ['movies', 'tv'],
        quality: false,
      },
    ];
  }

  return {
    getMovieSources,
    getTvSources,
    getAllProviders,
  };
}
