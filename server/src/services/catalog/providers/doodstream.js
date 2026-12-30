/* SPDX-License-Identifier: GPL-3.0-or-later */

/**
 * DoodStream streaming provider
 * High-quality streaming with minimal buffering
 * API: Simple and direct
 */

export function createDoodstreamProvider({ fetchJson, fetchText }) {
  const BASE_URL = 'https://doodstream.com';
  const API_URL = 'https://doodapi.com/api';
  
  const QUALITY_MAP = {
    '4k': '4K',
    '2160p': '4K',
    '1080p': '1080p',
    '720p': '720p',
    '480p': '480p',
    '360p': '360p',
  };

  /**
   * Extract quality from API response
   */
  function extractQuality(item) {
    if (!item) return 'Unknown';
    
    if (item.quality) {
      const normalized = String(item.quality).toLowerCase();
      for (const [key, value] of Object.entries(QUALITY_MAP)) {
        if (normalized.includes(key)) return value;
      }
    }
    
    if (item.resolution) {
      const res = String(item.resolution).toLowerCase();
      for (const [key, value] of Object.entries(QUALITY_MAP)) {
        if (res.includes(key)) return value;
      }
    }
    
    if (item.height) {
      const height = parseInt(item.height);
      if (height >= 2160) return '4K';
      if (height >= 1080) return '1080p';
      if (height >= 720) return '720p';
      if (height >= 480) return '480p';
      if (height >= 360) return '360p';
    }
    
    return 'Unknown';
  }

  /**
   * Search for content
   */
  async function search(query, page = 1) {
    try {
      const url = `${API_URL}/file/list?key=${encodeURIComponent(query)}&page=${page}`;
      const data = await fetchJson(url, { timeout: 10000 });
      
      if (!data || !data.result || !data.result.files) return [];
      
      return data.result.files.map(file => ({
        id: file.file_code,
        title: file.title,
        year: file.year ? parseInt(file.year) : null,
        quality: extractQuality(file),
        type: 'movie',
        source: 'doodstream',
        hasAds: true,
        url: `${BASE_URL}/e/${file.file_code}`,
        directUrl: file.direct_url,
      }));
    } catch (error) {
      console.error('[DoodStream] Search error:', error.message);
      return [];
    }
  }

  /**
   * Get streaming sources for a movie
   */
  async function getMovieSources(imdbId, tmdbId) {
    try {
      const searchTerm = tmdbId ? `tmdb-${tmdbId}` : imdbId ? `imdb-${imdbId}` : '';
      if (!searchTerm) return [];
      
      const url = `${API_URL}/file/list?key=${encodeURIComponent(searchTerm)}`;
      const data = await fetchJson(url, { timeout: 10000 });
      
      if (!data || !data.result || !data.result.files) return [];
      
      return data.result.files.map(file => ({
        url: file.direct_url || `${BASE_URL}/e/${file.file_code}`,
        quality: extractQuality(file),
        source: 'doodstream',
        hasAds: true,
        type: 'movie',
        info: {
          size: file.size,
          duration: file.duration,
        },
      }));
    } catch (error) {
      console.error('[DoodStream] Movie sources error:', error.message);
      return [];
    }
  }

  /**
   * Get streaming sources for TV episodes
   */
  async function getTvSources(imdbId, tmdbId, season, episode) {
    try {
      const searchTerm = tmdbId ? `tmdb-${tmdbId}` : imdbId ? `imdb-${imdbId}` : '';
      if (!searchTerm) return [];
      
      const url = `${API_URL}/file/list?key=${encodeURIComponent(searchTerm)}-S${season}E${episode}`;
      const data = await fetchJson(url, { timeout: 10000 });
      
      if (!data || !data.result || !data.result.files) return [];
      
      return data.result.files.map(file => ({
        url: file.direct_url || `${BASE_URL}/e/${file.file_code}`,
        quality: extractQuality(file),
        source: 'doodstream',
        hasAds: true,
        type: 'tv',
        season,
        episode,
        info: {
          size: file.size,
          duration: file.duration,
        },
      }));
    } catch (error) {
      console.error('[DoodStream] TV sources error:', error.message);
      return [];
    }
  }

  /**
   * Get all providers list
   */
  function getAllProviders() {
    return [
      {
        id: 'doodstream',
        name: 'DoodStream',
        type: 'streaming',
        hasAds: true,
        categories: ['movies', 'tv'],
        quality: true,
      },
    ];
  }

  return {
    search,
    getMovieSources,
    getTvSources,
    getAllProviders,
  };
}
