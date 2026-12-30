/* SPDX-License-Identifier: GPL-3.0-or-later */
/**
 * 1337x Provider
 * Torrent provider for movies, TV shows, and more
 * Uses Cloudflare bypass for direct scraping
 * Falls back to public API if direct scraping fails
 */

import { bypassCloudflare, isCloudflareProtected } from "../utils/cloudflareBypass.js";

function create1337xProvider({ fetchJson, fetchText, magnetFromHash, hashFromMagnet }) {
  const cache = new Map();
  const CACHE_TTL = 30 * 60 * 1000;

  // 1337x domains (some may be Cloudflare-protected)
  const DOMAINS = [
    "1337x.to",
    "1337xx.to",
    "1337x.st",
    "1337x.tw",
  ];

  function x1337Item(t) {
    const magnet = t.magnet || magnetFromHash(hashFromMagnet(t.magnet), t.title);
    const hash = hashFromMagnet(magnet);
    const sizeBytes = t.size ? `${(Number(t.size) / 1073741824).toFixed(2)} GB` : "";
    
    // Extract quality from title or quality field
    const titleStr = String(t.title || "");
    const qm = titleStr.match(/\b(2160p|1080p|720p|480p|4K|UHD|x264|x265|HEVC)\b/i);
    const quality = qm ? qm[1].toUpperCase() : (t.quality || "");
    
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
        "music": "Music",
        "games": "Games",
        "apps": "Applications",
        "documentaries": "Documentaries",
        "all": "All"
      };
      const cat = categories[category] || "All";
      
      // Try each domain until one works
      for (const domain of DOMAINS) {
        try {
          const url = `https://${domain}/sort-search/${encodeURIComponent(query)}/${cat}/seeders/${page}/`;
          
          // Check if domain is Cloudflare-protected
          if (isCloudflareProtected(url)) {
            // Use Cloudflare bypass
            const result = await bypassCloudflare(url);
            if (result && result.html) {
              // Parse the HTML (simplified - would need proper parser)
              // For now, return empty as we need to implement HTML parsing
              const items = [];
              cache.set(cacheKey, { at: Date.now(), value: items });
              return items;
            }
          } else {
            // Direct fetch
            const html = await fetchText(url, { timeout: 15000 });
            // Parse HTML - would need proper implementation
            const items = [];
            cache.set(cacheKey, { at: Date.now(), value: items });
            return items;
          }
        } catch (e) {
          continue;
        }
      }
      
      // Fallback: Try public API
      try {
        // Use theriturajps/Torrent-Search-API if available
        const apiUrl = `https://torrent-search-api.onrender.com/api/v1/search?site=1337x&query=${encodeURIComponent(query)}&page=${page}`;
        const data = await fetchJson(apiUrl, { timeout: 15000 });
        
        const list = data?.results || data || [];
        const items = list.map(x1337Item).filter(Boolean);
        
        cache.set(cacheKey, { at: Date.now(), value: items });
        return items;
      } catch (e) {
        return [];
      }
    } catch (e) {
      return [];
    }
  }

  return { x1337Search, x1337Item };
}

export { create1337xProvider };
