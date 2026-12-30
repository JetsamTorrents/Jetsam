/* SPDX-License-Identifier: GPL-3.0-or-later */

/**
 * FileMoon streaming provider
 * Fast, lightweight streaming with minimal ads
 * API: Direct embed links with quality detection
 */

export function createFilemoonProvider({ fetchJson, fetchText }) {
  const BASE_URL = 'https://filemoon.sx';
  const API_URL = 'https://www.filemoon.sx/api';
  
  const QUALITY_MAP = {
    '4k': '4K',
    '2160p': '4K',
    '1080p': '1080p',
    '720p': '720p',
    '480p': '480p',
    '360p': '360p',
  };

  /**
   * Extract quality from API response or video metadata
   */
  function extractQuality(item) {
    if (!item) return 'Unknown';
    
    // Try API quality field first
    if (item.quality) {
      const normalized = String(item.quality).toLowerCase();
      for (const [key, value] of Object.entries(QUALITY_MAP)) {
        if (normalized.includes(key)) return value;
      }
    }
    
    // Try resolution from dimensions
    if (item.resolution) {
      const res = String(item.resolution).toLowerCase();
      for (const [key, value] of Object.entries(QUALITY_MAP)) {
        if (res.includes(key)) return value;
      }
    }
    
    // Try height from metadata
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
   * Search for movies
   */
  async function searchMovies(query, page = 1) {
    try {
      const url = `${API_URL}/source/get?keyword=${encodeURIComponent(query)}&page=${page}`;
      const data = await fetchJson(url, { timeout: 10000 });
      
      if (!data || !data.data) return [];
      
      return data.data.map(item => ({
        id: item.id || item.file_code,
        title: item.title,
        year: item.year ? parseInt(item.year) : null,
        quality: extractQuality(item),
        type: 'movie',
        source: 'filemoon',
        hasAds: true,
        url: item.url || `${BASE_URL}/e/${item.file_code}`,
        directUrl: item.direct_url,
      }));
    } catch (error) {
      console.error('[FileMoon] Search error:', error.message);
      return [];
    }
  }

  /**
   * Search for TV shows
   */
  async function searchTv(query, page = 1) {
    try {
      const url = `${API_URL}/source/get?keyword=${encodeURIComponent(query)}&page=${page}&type=series`;
      const data = await fetchJson(url, { timeout: 10000 });
      
      if (!data || !data.data) return [];
      
      return data.data.map(item => ({
        id: item.id || item.file_code,
        title: item.title,
        year: item.year ? parseInt(item.year) : null,
        quality: extractQuality(item),
        type: 'tv',
        source: 'filemoon',
        hasAds: true,
        url: item.url || `${BASE_URL}/e/${item.file_code}`,
        directUrl: item.direct_url,
        season: item.season,
        episode: item.episode,
      }));
    } catch (error) {
      console.error('[FileMoon] TV search error:', error.message);
      return [];
    }
  }

  /**
   * Get direct streaming sources for a movie
   */
  async function getMovieSources(imdbId, tmdbId) {
    try {
      const searchTerm = tmdbId ? `tmdb:${tmdbId}` : imdbId ? `imdb:${imdbId}` : '';
      if (!searchTerm) return [];
      
      const url = `${API_URL}/source/get?keyword=${encodeURIComponent(searchTerm)}`;
      const data = await fetchJson(url, { timeout: 10000 });
      
      if (!data || !data.data) return [];
      
      return data.data.map(item => ({
        url: item.direct_url || `${BASE_URL}/e/${item.file_code}`,
        quality: extractQuality(item),
        source: 'filemoon',
        hasAds: true,
        type: 'movie',
        info: {
          size: item.size,
          format: item.format,
        },
      }));
    } catch (error) {
      console.error('[FileMoon] Movie sources error:', error.message);
      return [];
    }
  }

  /**
   * Get direct streaming sources for TV show episodes
   */
  async function getTvSources(imdbId, tmdbId, season, episode) {
    try {
      const searchTerm = tmdbId ? `tmdb:${tmdbId}` : imdbId ? `imdb:${imdbId}` : '';
      if (!searchTerm) return [];
      
      const url = `${API_URL}/source/get?keyword=${encodeURIComponent(searchTerm)}&season=${season}&episode=${episode}`;
      const data = await fetchJson(url, { timeout: 10000 });
      
      if (!data || !data.data) return [];
      
      return data.data.map(item => ({
        url: item.direct_url || `${BASE_URL}/e/${item.file_code}`,
        quality: extractQuality(item),
        source: 'filemoon',
        hasAds: true,
        type: 'tv',
        season,
        episode,
        info: {
          size: item.size,
          format: item.format,
        },
      }));
    } catch (error) {
      console.error('[FileMoon] TV sources error:', error.message);
      return [];
    }
  }

  /**
   * Get all providers list
   */
  function getAllProviders() {
    return [
      {
        id: 'filemoon',
        name: 'FileMoon',
        type: 'streaming',
        hasAds: true,
        categories: ['movies', 'tv'],
        quality: true,
      },
    ];
  }

  return {
    searchMovies,
    searchTv,
    getMovieSources,
    getTvSources,
    getAllProviders,
  };
}
