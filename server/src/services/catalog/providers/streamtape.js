/* SPDX-License-Identifier: GPL-3.0-or-later */

/**
 * StreamTape streaming provider
 * Fast streaming with direct links
 * API: Simple and efficient
 */

export function createStreamtapeProvider({ fetchJson, fetchText }) {
  const BASE_URL = 'https://streamtape.com';
  const API_URL = 'https://api.streamtape.com';
  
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
    
    // Try quality field first
    if (item.quality) {
      const normalized = String(item.quality).toLowerCase();
      for (const [key, value] of Object.entries(QUALITY_MAP)) {
        if (normalized.includes(key)) return value;
      }
    }
    
    // Try resolution field
    if (item.resolution) {
      const res = String(item.resolution).toLowerCase();
      for (const [key, value] of Object.entries(QUALITY_MAP)) {
        if (res.includes(key)) return value;
      }
    }
    
    // Try height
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
      const url = `${BASE_URL}/api/torrent/search?query=${encodeURIComponent(query)}&page=${page}`;
      const data = await fetchJson(url, { timeout: 10000 });
      
      if (!data || !data.result || !data.result.videos) return [];
      
      return data.result.videos.map(video => ({
        id: video.id || video.video_id,
        title: video.title,
        year: video.year ? parseInt(video.year) : null,
        quality: extractQuality(video),
        type: video.type === 'series' ? 'tv' : 'movie',
        source: 'streamtape',
        hasAds: true,
        url: video.url || `${BASE_URL}/v/${video.video_id}`,
        directUrl: video.direct_url,
      }));
    } catch (error) {
      console.error('[StreamTape] Search error:', error.message);
      return [];
    }
  }

  /**
   * Get streaming sources for a movie
   */
  async function getMovieSources(imdbId, tmdbId) {
    try {
      const searchTerm = tmdbId ? `tmdb:${tmdbId}` : imdbId ? `imdb:${imdbId}` : '';
      if (!searchTerm) return [];
      
      const url = `${BASE_URL}/api/torrent/search?query=${encodeURIComponent(searchTerm)}`;
      const data = await fetchJson(url, { timeout: 10000 });
      
      if (!data || !data.result || !data.result.videos) return [];
      
      return data.result.videos
        .filter(v => v.type === 'movie')
        .map(video => ({
          url: video.direct_url || `${BASE_URL}/v/${video.video_id}`,
          quality: extractQuality(video),
          source: 'streamtape',
          hasAds: true,
          type: 'movie',
          info: {
            size: video.size,
            duration: video.duration,
          },
        }));
    } catch (error) {
      console.error('[StreamTape] Movie sources error:', error.message);
      return [];
    }
  }

  /**
   * Get streaming sources for TV episodes
   */
  async function getTvSources(imdbId, tmdbId, season, episode) {
    try {
      const searchTerm = tmdbId ? `tmdb:${tmdbId}` : imdbId ? `imdb:${imdbId}` : '';
      if (!searchTerm) return [];
      
      const url = `${BASE_URL}/api/torrent/search?query=${encodeURIComponent(searchTerm)}&season=${season}&episode=${episode}`;
      const data = await fetchJson(url, { timeout: 10000 });
      
      if (!data || !data.result || !data.result.videos) return [];
      
      return data.result.videos
        .filter(v => v.type === 'series')
        .map(video => ({
          url: video.direct_url || `${BASE_URL}/v/${video.video_id}`,
          quality: extractQuality(video),
          source: 'streamtape',
          hasAds: true,
          type: 'tv',
          season,
          episode,
          info: {
            size: video.size,
            duration: video.duration,
          },
        }));
    } catch (error) {
      console.error('[StreamTape] TV sources error:', error.message);
      return [];
    }
  }

  /**
   * Get all providers list
   */
  function getAllProviders() {
    return [
      {
        id: 'streamtape',
        name: 'StreamTape',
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
