/* SPDX-License-Identifier: GPL-3.0-or-later */
/**
 * Pirate Bay Provider
 * Torrent provider for movies, TV shows, and more
 * Quality from API field only - no text matching
 */

function createPirateBayProvider({ fetchJson, fetchText, magnetFromHash, hashFromMagnet }) {
  const cache = new Map();
  const CACHE_TTL = 30 * 60 * 1000;

  // Pirate Bay proxy domains
  const PROXIES = [
    "apibay.org",
    "thepiratebay.org",
    "piratebay.to",
    "pirateproxy.live"
  ];

  function pirateBayItem(t) {
    const magnet = t.magnet || magnetFromHash(hashFromMagnet(t.magnet), t.title);
    const hash = hashFromMagnet(magnet);
    const sizeBytes = t.size ? `${(Number(t.size) / 1073741824).toFixed(2)} GB` : "";
    
    // Quality from API field only - NO text matching
    const quality = t.quality || "";
    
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
      const categories = {
        "movies": "200",
        "tv": "205",
        "anime": "207",
        "all": "0"
      };
      const cat = categories[category] || "0";
      
      for (const proxy of PROXIES) {
        try {
          const url = `https://${proxy}/q.php?q=${encodeURIComponent(query)}&cat=${cat}&page=${page}`;
          const data = await fetchJson(url, { timeout: 10000 });
          
          const list = data.results || [];
          const items = list.map(pirateBayItem).filter(Boolean);
          
          cache.set(cacheKey, { at: Date.now(), value: items });
          return items;
        } catch (e) {
          continue;
        }
      }
      return [];
    } catch (e) {
      return [];
    }
  }

  return { pirateBaySearch, pirateBayItem };
}

export { createPirateBayProvider };
