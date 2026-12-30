/* SPDX-License-Identifier: GPL-3.0-or-later */
/**
 * 1337x Provider
 * Torrent provider for movies, TV shows, games, and more
 */

function create1337xProvider({ fetchJson, fetchText, magnetFromHash, hashFromMagnet }) {
  const cache = new Map();
  const CACHE_TTL = 30 * 60 * 1000;

  function x1337Item(t) {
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
      key: `${kind}:1337x:${hash || t.id}`,
      kind,
      source: "1337x",
      sourceId: hash || String(t.id || ""),
      title: t.title || "",
      year: t.year ? Number(t.year) : null,
      poster: t.poster || null,
      overview: t.overview || "",
      rating: t.rating ? Number(t.rating) : null,
      genres: t.genres || [],
      magnets: magnet ? [{
        label: [quality, sizeBytes].filter(Boolean).join("  ") || "1337x",
        magnet,
        hash,
        seeds: t.seeds || 0,
        peers: t.peers || 0,
        size: sizeBytes,
        quality,
        source: "1337x"
      }] : []
    };
  }

  async function x1337Search(query, category = "all", page = 1) {
    const cacheKey = `1337x-search:${query}:${category}:${page}`;
    const cached = cache.get(cacheKey);
    if (cached && Date.now() - cached.at < CACHE_TTL) return cached.value;
    
    try {
      const categories = {
        "movies": "Movies",
        "tv": "TV",
        "anime": "Anime",
        "all": "All"
      };
      const cat = categories[category] || "All";
      
      // 1337x API endpoint
      const url = `https://1337x.to/api/v2/search?query=${encodeURIComponent(query)}&category=${encodeURIComponent(cat)}&page=${page}`;
      const data = await fetchJson(url, { timeout: 10000 });
      
      const list = data.results || [];
      const items = list.map(x1337Item).filter(Boolean);
      
      cache.set(cacheKey, { at: Date.now(), value: items });
      return items;
    } catch (e) {
      return [];
    }
  }

  return { x1337Search, x1337Item };
}

export { create1337xProvider };
