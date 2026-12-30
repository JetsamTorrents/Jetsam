/* SPDX-License-Identifier: GPL-3.0-or-later */

/**
 * TorrentQuest provider
 * Meta-search engine for torrents
 * API: Public search API
 */

export function createTorrentquestProvider({ fetchJson, magnetFromHash, hashFromMagnet }) {
  const BASE_URL = 'https://torrentquest.io';
  const API_URL = 'https://api.torrentquest.io/api/search';

  /**
   * Search for torrents
   */
  async function search(query, category = 'all', page = 1, limit = 20) {
    try {
      const url = `${API_URL}?q=${encodeURIComponent(query)}&category=${category}&page=${page}&limit=${limit}`;
      const data = await fetchJson(url, { timeout: 10000 });
      
      if (!data || !data.results) return [];
      
      return data.results.map(result => ({
        id: result.id,
        title: result.title,
        year: result.year ? parseInt(result.year) : null,
        size: result.size,
        seeds: result.seeds,
        peers: result.peers,
        magnet: magnetFromHash(result.hash, result.title),
        hash: result.hash,
        quality: 'Unknown', // API doesn't provide quality field
        source: 'torrentquest',
        hasAds: false,
        type: mapCategory(result.category),
      }));
    } catch (error) {
      console.error('[TorrentQuest] Search error:', error.message);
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
   * Search by TMDB ID
   */
  async function searchByTmdb(tmdbId, limit = 20) {
    return search(`tmdb:${tmdbId}`, 'movies', 1, limit);
  }

  /**
   * Get all providers list
   */
  function getAllProviders() {
    return [
      {
        id: 'torrentquest',
        name: 'TorrentQuest',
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
    searchByTmdb,
    getAllProviders,
  };
}
