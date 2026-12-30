/* SPDX-License-Identifier: GPL-3.0-or-later */
/**
 * Pirate Bay Provider
 * Torrent provider for movies, TV shows, and more
 * Note: Pirate Bay may be blocked in some regions
 */

function createPirateBayProvider({ fetchJson, fetchText, magnetFromHash, hashFromMagnet }) {
  const cache = new Map();
  const CACHE_TTL = 30 * 60 * 1000;

  function pirateBayItem(t) {
    const magnet = t.magnet || magnetFromHash(hashFromMagnet(t.magnet), t.title);
    const hash = hashFromMagnet(magnet);
    const sizeBytes = t.size ? `${(Number(t.size) / 1073741824).toFixed(2)} GB` : "";
    
    // Extract quality from title
    const titleStr = String(t.title || "");
    const qm = titleStr.match(/\b(2160p|1080p|720p|480p|4K|UHD|x264|x265|HEVC)\b/i);
    const quality = qm ? qm[1].toUpperCase() : "";
    
    // Determine kind based on category
    let kind = "movie";
    if (t.category && String(t.category).toLowerCase().includes("tv")) {
      kind = "tv";
    } else if (t.category && String(t.category).toLowerCase().includes("anime")) {
      kind = "anime";
    }
    
    return {
      key: `${kind}:piratebay:${hash || t.id}`,
      kind,
      source: "piratebay",
      sourceId: hash || String(t.id || ""),
      title: t.title || "",
      year: null,
      poster: null,
      overview: "",
      rating: null,
      genres: [],
      magnets: magnet ? [{
        label: [quality, sizeBytes].filter(Boolean).join("  ") || "PirateBay",
        magnet,
        hash,
        seeds: t.seeds || 0,
        peers: t.peers || 0,
        size: sizeBytes,
        quality,
        source: "PirateBay"
      }] : []
    };
  }

  async function pirateBaySearch(query, category = "all", page = 1) {
    const cacheKey = `piratebay-search:${query}:${category}:${page}`;
    const cached = cache.get(cacheKey);
    if (cached && Date.now() - cached.at < CACHE_TTL) return cached.value;
    
    try {
      // Pirate Bay search URL
      const categories = {
        "movies": "200",
        "tv": "205",
        "anime": "207",
        "all": "0"
      };
      const cat = categories[category] || "0";
      
      const url = `https://apibay.org/q.php?q=${encodeURIComponent(query)}&cat=${cat}&page=${page}`;
      const data = await fetchJson(url, { timeout: 10000 });
      
      const list = data.results || [];
      const items = list.map(pirateBayItem).filter(Boolean);
      
      cache.set(cacheKey, { at: Date.now(), value: items });
      return items;
    } catch (e) {
      // Fallback to web scraping if API fails
      try {
        const url = `https://thepiratebay.org/search/${encodeURIComponent(query)}/${page}/99/`;
        const html = await fetchText(url, { timeout: 15000 });
        // Simple parsing - would need proper HTML parser for full implementation
        const items = [];
        cache.set(cacheKey, { at: Date.now(), value: items });
        return items;
      } catch (e2) {
        return [];
      }
    }
  }

  return { pirateBaySearch, pirateBayItem };
}

export { createPirateBayProvider };
