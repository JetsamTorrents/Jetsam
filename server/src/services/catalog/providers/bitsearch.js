/* SPDX-License-Identifier: GPL-3.0-or-later */

/**
 * BitSearch torrent provider
 * Fast torrent search engine
 */

export function createBitsearchProvider({ fetchJson, fetchText, magnetFromHash, hashFromMagnet }) {
  const BASE_URL = 'https://bitsearch.to';
  const API_URL = 'https://www.bitsearch.to/api/v1';

  /**
   * Search for torrents
   */
  async function search(query, category = 'all', page = 1, limit = 20) {
    try {
      const url = `${API_URL}/search?q=${encodeURIComponent(query)}&category=${category}&page=${page}&limit=${limit}`;
      const data = await fetchJson(url, { timeout: 10000 });
      
      if (!data || !data.data) return [];
      
      return data.data.map(torrent => ({
        id: torrent.id,
        title: torrent.title,
        year: torrent.year ? parseInt(torrent.year) : null,
        size: torrent.size,
        seeds: torrent.seeders,
        peers: torrent.leechers,
        magnet: magnetFromHash(torrent.hash, torrent.title),
        hash: torrent.hash,
        quality: 'Unknown',
        source: 'bitsearch',
        hasAds: false,
        type: mapCategory(torrent.category),
      }));
    } catch (error) {
      console.error('[BitSearch] Search error:', error.message);
      return [];
    }
  }

  /**
   * Map category to type
   */
  function mapCategory(category) {
    const cat = String(category || '').toLowerCase();
    if (cat.includes('movie') || cat.includes('video')) return 'movie';
    if (cat.includes('tv') || cat.includes('series')) return 'tv';
    if (cat.includes('anime')) return 'anime';
    if (cat.includes('music')) return 'music';
    if (cat.includes('game')) return 'game';
    if (cat.includes('software')) return 'software';
    return 'other';
  }

  /**
   * Search by IMDB ID
   */
  async function searchByImdb(imdbId, limit = 20) {
    return search(`imdb:${imdbId}`, 'movies', 1, limit);
  }

  /**
   * Get all providers list
   */
  function getAllProviders() {
    return [
      {
        id: 'bitsearch',
        name: 'BitSearch',
        type: 'torrent',
        hasAds: false,
        categories: ['movies', 'tv', 'anime', 'music', 'games', 'software'],
        quality: false,
      },
    ];
  }

  return {
    search,
    searchByImdb,
    getAllProviders,
  };
}
