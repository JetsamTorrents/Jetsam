/* SPDX-License-Identifier: GPL-3.0-or-later */
/**
 * Torrent Galaxy Provider
 * Torrent provider for movies, TV shows, and more
 */

function createTorrentGalaxyProvider({ fetchJson, magnetFromHash, hashFromMagnet }) {
  const cache = new Map();
  const CACHE_TTL = 30 * 60 * 1000;

  function torrentGalaxyItem(t) {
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
      key: `${kind}:torrentgalaxy:${hash || t.id}`,
      kind,
      source: "torrentgalaxy",
      sourceId: hash || String(t.id || ""),
      title: t.title || "",
      year: t.year ? Number(t.year) : null,
      poster: t.poster || null,
      overview: t.overview || "",
      rating: t.rating ? Number(t.rating) : null,
      genres: t.genres || [],
      magnets: magnet ? [{
        label: [quality, sizeBytes].filter(Boolean).join("  ") || "TorrentGalaxy",
        magnet,
        hash,
        seeds: t.seeds || 0,
        peers: t.peers || 0,
        size: sizeBytes,
        quality,
        source: "TorrentGalaxy"
      }] : []
    };
  }

  async function torrentGalaxySearch(query, category = "all", page = 1) {
    const cacheKey = `torrentgalaxy-search:${query}:${category}:${page}`;
    const cached = cache.get(cacheKey);
    if (cached && Date.now() - cached.at < CACHE_TTL) return cached.value;
    
    try {
      const categories = {
        "movies": "1",
        "tv": "2",
        "anime": "3",
        "all": "0"
      };
      const cat = categories[category] || "0";
      
      const url = `https://torrentgalaxy.to/api/v2/torrents/search?query=${encodeURIComponent(query)}&category=${cat}&page=${page}&limit=50`;
      const data = await fetchJson(url, { timeout: 10000 });
      
      const list = data.results || [];
      const items = list.map(torrentGalaxyItem).filter(Boolean);
      
      cache.set(cacheKey, { at: Date.now(), value: items });
      return items;
    } catch (e) {
      return [];
    }
  }

  return { torrentGalaxySearch, torrentGalaxyItem };
}

export { createTorrentGalaxyProvider };
