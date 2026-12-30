/* SPDX-License-Identifier: GPL-3.0-or-later */

/**
 * StreamWish streaming provider
 * Fast streaming with good availability
 */

export function createStreamwishProvider({ fetchJson, fetchText }) {
  const BASE_URL = 'https://streamwish.to';
  
  const QUALITY_MAP = {
    '4k': '4K',
    '2160p': '4K',
    '1080p': '1080p',
    '720p': '720p',
    '480p': '480p',
  };

  function extractQuality(item) {
    if (!item) return 'Unknown';
    
    if (item.quality) {
      const normalized = String(item.quality).toLowerCase();
      for (const [key, value] of Object.entries(QUALITY_MAP)) {
        if (normalized.includes(key)) return value;
      }
    }
    
    if (item.height) {
      const height = parseInt(item.height);
      if (height >= 2160) return '4K';
      if (height >= 1080) return '1080p';
      if (height >= 720) return '720p';
      if (height >= 480) return '480p';
    }
    
    return 'Unknown';
  }

  async function search(query, page = 1) {
    try {
      const url = `${BASE_URL}/search?q=${encodeURIComponent(query)}&page=${page}`;
      const html = await fetchText(url, { timeout: 10000 });
      
      const results = [];
      const regex = /data-id="([^"]+)"[^>]*?data-title="([^"]+)"/gi;
      let match;
      
      while ((match = regex.exec(html)) !== null) {
        results.push({
          id: match[1],
          title: match[2].trim(),
          quality: 'Unknown',
          type: 'movie',
          source: 'streamwish',
          hasAds: true,
          url: `${BASE_URL}/e/${match[1]}`,
        });
      }
      
      return results;
    } catch (error) {
      console.error('[StreamWish] Search error:', error.message);
      return [];
    }
  }

  async function getMovieSources(imdbId, tmdbId) {
    try {
      const searchTerm = tmdbId ? `tt${tmdbId}` : imdbId;
      if (!searchTerm) return [];
      
      const url = `${BASE_URL}/search?q=${encodeURIComponent(searchTerm)}`;
      const html = await fetchText(url, { timeout: 10000 });
      
      const results = [];
      const regex = /data-id="([^"]+)"[^>]*?data-title="([^"]+)"/gi;
      let match;
      
      while ((match = regex.exec(html)) !== null) {
        results.push({
          url: `${BASE_URL}/e/${match[1]}`,
          quality: 'Unknown',
          source: 'streamwish',
          hasAds: true,
          type: 'movie',
        });
      }
      
      return results;
    } catch (error) {
      console.error('[StreamWish] Movie sources error:', error.message);
      return [];
    }
  }

  async function getTvSources(imdbId, tmdbId, season, episode) {
    try {
      const searchTerm = tmdbId ? `tt${tmdbId}` : imdbId;
      if (!searchTerm) return [];
      
      const url = `${BASE_URL}/search?q=${encodeURIComponent(searchTerm)} S${season}E${episode}`;
      const html = await fetchText(url, { timeout: 10000 });
      
      const results = [];
      const regex = /data-id="([^"]+)"[^>]*?data-title="([^"]+)"/gi;
      let match;
      
      while ((match = regex.exec(html)) !== null) {
        results.push({
          url: `${BASE_URL}/e/${match[1]}`,
          quality: 'Unknown',
          source: 'streamwish',
          hasAds: true,
          type: 'tv',
          season,
          episode,
        });
      }
      
      return results;
    } catch (error) {
      console.error('[StreamWish] TV sources error:', error.message);
      return [];
    }
  }

  function getAllProviders() {
    return [
      {
        id: 'streamwish',
        name: 'StreamWish',
        type: 'streaming',
        hasAds: true,
        categories: ['movies', 'tv'],
        quality: false,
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
