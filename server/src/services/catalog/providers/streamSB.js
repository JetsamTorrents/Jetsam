/* SPDX-License-Identifier: GPL-3.0-or-later */

/**
 * StreamSB streaming provider
 * Free streaming with ads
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

export function createStreamSBProvider({ fetchJson, fetchText }) {
  const BASE = 'https://streamtape.com';
  const API = 'https://sbsupport.com/api';

  /**
   * Extract quality from API response - uses API fields only
   */
  function extractQuality(item) {
    if (!item) return null;
    
    // Try quality field first
    if (item.quality) {
      const normalized = String(item.quality).toLowerCase().trim();
      return QUALITY_MAP[normalized] || null;
    }
    
    // Try resolution field
    if (item.resolution) {
      const normalized = String(item.resolution).toLowerCase().trim();
      return QUALITY_MAP[normalized] || null;
    }
    
    // Try height field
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
      const url = `${API}/search?q=${encodeURIComponent(query)}&page=${page}`;
      const data = await fetchJson(url, { timeout: 10000 });
      
      if (!data || !data.result || !data.result.videos) return [];
      
      return data.result.videos.map(video => ({
        id: video.id,
        title: video.title,
        quality: extractQuality(video) || '',
        type: video.type || 'movie',
        source: 'StreamSB',
        hasAds: true,
        url: video.url,
      }));
    } catch (error) {
      console.error('[StreamSB] Search error:', error.message);
      return [];
    }
  }

  /**
   * Get streaming sources for a movie/TV show
   */
  async function getSources(imdbId, tmdbId, type = 'movie') {
    try {
      const searchTerm = tmdbId ? `tmdb-${tmdbId}` : imdbId ? `imdb-${imdbId}` : '';
      if (!searchTerm) return [];
      
      const url = `${API}/search?q=${encodeURIComponent(searchTerm)}`;
      const data = await fetchJson(url, { timeout: 10000 });
      
      if (!data || !data.result || !data.result.videos) return [];
      
      return data.result.videos.map(video => ({
        url: video.url || video.stream_url,
        quality: extractQuality(video) || '',
        source: 'StreamSB',
        hasAds: true,
        type: type,
      }));
    } catch (error) {
      console.error('[StreamSB] Sources error:', error.message);
      return [];
    }
  }

  return { search, getSources };
}
