/* SPDX-License-Identifier: GPL-3.0-or-later */
/**
 * Kickass Torrents Provider (via proxy)
 * Torrent provider for movies, TV shows, and more
 */

function createKickassTorrentsProvider({ fetchJson, magnetFromHash, hashFromMagnet }) {
  const cache = new Map();
  const CACHE_TTL = 30 * 60 * 1000;

  // Kickass proxy domains
  const PROXIES = [
    "kickasstorrents.to",
    "katcr.co",
    "kickass.cd",
  ];

  function kickassItem(t) {
    const magnet = t.magnet || magnetFromHash(hashFromMagnet(t.magnet), t.title);
    const hash = hashFromMagnet(magnet);
    const sizeBytes = t.size ? `${(Number(t.size) / 1073741824).toFixed(2)} GB` : "";
    
    // Extract quality from title
    const titleStr = String(t.title || "");
    const qm = titleStr.match(/\b(2160p|1080p|720p|480p|4K|UHD|x264|x265|HEVC)\b/i);
    const quality = qm ? qm[1].toUpperCase() : "";
    
    // Determine kind
    let kind = "movie";
    if (t.category && String(t.category).toLowerCase().includes("tv")) {
      kind = "tv";
    } else if (t.category && String(t.category).toLowerCase().includes("anime")) {
      kind = "anime";
    }
    
    return {
      key: `${kind}:kickass:${hash || t.id}`,
      kind,
      source: "kickass",
      sourceId: hash || String(t.id || ""),
      title: t.title || "",
      year: t.year ? Number(t.year) : null,
      poster: t.poster || null,
      overview: t.overview || "",
      rating: t.rating ? Number(t.rating) : null,
      genres: t.genres || [],
      magnets: magnet ? [{
        label: [quality, sizeBytes].filter(Boolean).join("  ") || "Kickass",
        magnet,
        hash,
        seeds: t.seeds || 0,
        peers: t.peers || 0,
        size: sizeBytes,
        quality,
        source: "Kickass"
      }] : []
    };
  }

  async function kickassSearch(query, category = "all", page = 1) {
    const cacheKey = `kickass-search:${query}:${category}:${page}`;
    const cached = cache.get(cacheKey);
    if (cached && Date.now() - cached.at < CACHE_TTL) return cached.value;
    
    for (const proxy of PROXIES) {
      try {
        const categories = {
          "movies": "movies",
          "tv": "tv",
          "anime": "anime",
          "all": "all"
        };
        const cat = categories[category] || "all";
        
        const url = `https://${proxy}/api/search?query=${encodeURIComponent(query)}&category=${cat}&page=${page}&limit=50`;
        const data = await fetchJson(url, { timeout: 10000 });
        
        const list = data.results || [];
        const items = list.map(kickassItem).filter(Boolean);
        
        cache.set(cacheKey, { at: Date.now(), value: items });
        return items;
      } catch (e) {
        continue;
      }
    }
    return [];
  }

  return { kickassSearch, kickassItem };
}

export { createKickassTorrentsProvider };
