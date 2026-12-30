/* SPDX-License-Identifier: GPL-3.0-or-later */

/**
 * StreamHub streaming provider
 * Aggregates from multiple sources
 * Uses API for quality information
 */

const QUALITY_MAP = {
  '4k': '4K',
  '2160p': '4K',
  '2160': '4K',
  '1080p': '1080p',
  '1080': '1080p',
  '720p': '720p',
  '720': '720p',
  '480p': '480p',
  '480': '480p',
  '360p': '360p',
  '360': '360p',
};

export function createStreamHubProvider({ fetchJson }) {
  const API = 'https://streamhub.stream/api';

  /**
   * Extract quality from API response - uses API fields only
   */
  function extractQuality(item) {
    if (!item) return null;
    
    if (item.quality) {
      const normalized = String(item.quality).toLowerCase().trim();
      return QUALITY_MAP[normalized] || null;
    }
    
    if (item.resolution) {
      const normalized = String(item.resolution).toLowerCase().trim();
      return QUALITY_MAP[normalized] || null;
    }
    
    if (item.height) {
      const height = parseInt(item.height);
      if (height >= 2160) return '4K';
      if (height >= 1080) return '1080p';
      if (height >= 720) return '720p';
      if (height >= 480) return '480p';
      if (height >= 360) return '360p';
    }
    
    return null;
  }

  /**
   * Search for content
   */
  async function search(query, page = 1) {
    try {
      const url = `${API}/search?query=${encodeURIComponent(query)}&page=${page}`;
      const data = await fetchJson(url, { timeout: 10000 });
      
      if (!data || !data.success || !data.data) return [];
      
      return data.data.map(item => ({
        id: item.id,
        title: item.title,
        quality: extractQuality(item) || '',
        type: item.type || 'movie',
        source: 'StreamHub',
        hasAds: true,
        url: item.url,
      }));
    } catch (error) {
      console.error('[StreamHub] Search error:', error.message);
      return [];
    }
  }

  /**
   * Get streaming sources
   */
  async function getSources(imdbId, tmdbId, type = 'movie') {
    try {
      const searchTerm = tmdbId ? `tmdb-${tmdbId}` : imdbId ? `imdb-${imdbId}` : '';
      if (!searchTerm) return [];
      
      const url = `${API}/search?query=${encodeURIComponent(searchTerm)}`;
      const data = await fetchJson(url, { timeout: 10000 });
      
      if (!data || !data.success || !data.data) return [];
      
      return data.data.map(item => ({
        url: item.url || item.stream_url,
        quality: extractQuality(item) || '',
        source: 'StreamHub',
        hasAds: true,
        type: type,
      }));
    } catch (error) {
      console.error('[StreamHub] Sources error:', error.message);
      return [];
    }
  }

  return { search, getSources };
}
