/* SPDX-License-Identifier: GPL-3.0-or-later */
/**
 * VidCore Provider
 * Free streaming API
 * Shows ads in the player
 */

function createVidcoreProvider({ fetchJson }) {
  const cache = new Map();
  const CACHE_TTL = 15 * 60 * 1000;

  function extractQuality(streamData) {
    if (!streamData) return null;
    if (streamData.quality) {
      const q = String(streamData.quality).toLowerCase();
      if (q.includes("4k") || q.includes("2160p")) return "4K";
      if (q.includes("1080p")) return "1080p";
      if (q.includes("720p")) return "720p";
      if (q.includes("480p")) return "480p";
    }
    if (streamData.label) {
      const label = String(streamData.label).toLowerCase();
      if (label.includes("4k") || label.includes("2160p")) return "4K";
      if (label.includes("1080p")) return "1080p";
      if (label.includes("720p")) return "720p";
      if (label.includes("480p")) return "480p";
    }
    return null;
  }

  async function getMovieSources(tmdbId) {
    if (!tmdbId) return [];
    
    const cacheKey = `vidcore-movie:${tmdbId}`;
    const cached = cache.get(cacheKey);
    if (cached && Date.now() - cached.at < CACHE_TTL) return cached.value;
    
    try {
      const url = `https://vidcore.pro/api/sources/movie/${encodeURIComponent(tmdbId)}`;
      const data = await fetchJson(url, { timeout: 10000 });
      
      const sources = [];
      for (const provider of data.providers || []) {
        if (!provider.data || !provider.data.stream) continue;
        
        const quality = extractQuality(provider.data);
        sources.push({
          name: provider.name || provider.id,
          providerId: provider.id,
          streamUrl: provider.data.stream,
          quality: quality || "Unknown",
          hasAds: true,
          subtitles: provider.data.subtitles || [],
          domain: "vidcore.pro",
          source: "vidcore",
        });
      }
      
      cache.set(cacheKey, { at: Date.now(), value: sources });
      return sources;
    } catch (e) {
      return [];
    }
  }

  async function getTvSources(tmdbId, season, episode) {
    if (!tmdbId || !season || !episode) return [];
    
    const cacheKey = `vidcore-tv:${tmdbId}:${season}:${episode}`;
    const cached = cache.get(cacheKey);
    if (cached && Date.now() - cached.at < CACHE_TTL) return cached.value;
    
    try {
      const url = `https://vidcore.pro/api/sources/tv/${encodeURIComponent(tmdbId)}/${season}/${episode}`;
      const data = await fetchJson(url, { timeout: 10000 });
      
      const sources = [];
      for (const provider of data.providers || []) {
        if (!provider.data || !provider.data.stream) continue;
        
        const quality = extractQuality(provider.data);
        sources.push({
          name: provider.name || provider.id,
          providerId: provider.id,
          streamUrl: provider.data.stream,
          quality: quality || "Unknown",
          hasAds: true,
          subtitles: provider.data.subtitles || [],
          domain: "vidcore.pro",
          source: "vidcore",
        });
      }
      
      cache.set(cacheKey, { at: Date.now(), value: sources });
      return sources;
    } catch (e) {
      return [];
    }
  }

  return { getMovieSources, getTvSources };
}

export { createVidcoreProvider };
