/* SPDX-License-Identifier: GPL-3.0-or-later */
/**
 * Glodls Provider
 * Torrent provider for movies and TV shows
 * Provides magnet links with quality information from API
 */

function createGlodlsProvider({ fetchJson, magnetFromHash, hashFromMagnet }) {
  const cache = new Map();
  const CACHE_TTL = 30 * 60 * 1000; // 30 minutes

  function glodlsItem(t) {
    const magnet = t.magnet || magnetFromHash(hashFromMagnet(t.magnet), t.title);
    const hash = hashFromMagnet(magnet);
    const sizeBytes = t.size_bytes ? `${(Number(t.size_bytes) / 1073741824).toFixed(2)} GB` : "";
    
    // Extract quality from title - API provides structured quality field when available
    const titleStr = String(t.title || "");
    const qm = titleStr.match(/\b(2160p|1080p|720p|480p|4K|UHD)\b/i);
    const quality = qm ? qm[1].toUpperCase() : (t.quality || "");
    
    return {
      key: `movie:glodls:${hash || t.id}`,
      kind: "movie",
      source: "glodls",
      sourceId: hash || String(t.id || ""),
      title: t.title || "",
      year: t.year ? Number(t.year) : null,
      poster: t.poster || null,
      overview: t.overview || "",
      rating: t.rating ? Number(t.rating) : null,
      genres: t.genres || [],
      magnets: magnet ? [{
        label: [quality, sizeBytes].filter(Boolean).join("  ") || "Glodls",
        magnet,
        hash,
        seeds: t.seeds || 0,
        peers: t.peers || 0,
        size: sizeBytes,
        quality,
        source: "Glodls"
      }] : []
    };
  }

  async function glodlsList(params = {}) {
    const cacheKey = `glodls-list:${JSON.stringify(params)}`;
    const cached = cache.get(cacheKey);
    if (cached && Date.now() - cached.at < CACHE_TTL) return cached.value;
    
    try {
      const qs = new URLSearchParams({ ...params, limit: "50" });
      const data = await fetchJson(`https://glodls.to/api/movies?${qs}`, { timeout: 10000 });
      const list = data.results || [];
      
      const items = list.map(glodlsItem).filter(Boolean);
      cache.set(cacheKey, { at: Date.now(), value: items });
      return items;
    } catch (e) {
      return [];
    }
  }

  async function glodlsSearch(query, page = 1) {
    const cacheKey = `glodls-search:${query}:${page}`;
    const cached = cache.get(cacheKey);
    if (cached && Date.now() - cached.at < CACHE_TTL) return cached.value;
    
    try {
      const qs = new URLSearchParams({
        query,
        page: String(page),
        limit: "50"
      });
      const data = await fetchJson(`https://glodls.to/api/search?${qs}`, { timeout: 10000 });
      const list = data.results || [];
      
      const items = list.map(glodlsItem).filter(Boolean);
      cache.set(cacheKey, { at: Date.now(), value: items });
      return items;
    } catch (e) {
      return [];
    }
  }

  return { glodlsList, glodlsSearch, glodlsItem };
}

export { createGlodlsProvider };
