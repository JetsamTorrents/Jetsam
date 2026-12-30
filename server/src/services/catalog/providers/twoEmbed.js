/* SPDX-License-Identifier: GPL-3.0-or-later */
/**
 * 2Embed Provider
 * Free streaming API for movies and TV shows
 * Shows ads in the player
 * Quality information extracted from API responses
 */

function createTwoEmbedProvider({ fetchJson }) {
  const cache = new Map();
  const CACHE_TTL = 15 * 60 * 1000; // 15 minutes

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

  async function getMovieSources(imdbId, tmdbId) {
    const id = imdbId ? imdbId.replace(/^tt/, "") : tmdbId;
    if (!id) return [];
    
    const cacheKey = `2embed-movie:${id}`;
    const cached = cache.get(cacheKey);
    if (cached && Date.now() - cached.at < CACHE_TTL) return cached.value;
    
    try {
      const url = `https://2embed.to/api/sources/movie/${encodeURIComponent(id)}`;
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
          hasAds: true, // 2Embed shows ads
          subtitles: provider.data.subtitles || [],
          domain: "2embed.to",
          source: "2embed",
        });
      }
      
      cache.set(cacheKey, { at: Date.now(), value: sources });
      return sources;
    } catch (e) {
      return [];
    }
  }

  async function getTvSources(imdbId, tmdbId, season, episode) {
    const id = imdbId ? imdbId.replace(/^tt/, "") : tmdbId;
    if (!id || !season || !episode) return [];
    
    const cacheKey = `2embed-tv:${id}:${season}:${episode}`;
    const cached = cache.get(cacheKey);
    if (cached && Date.now() - cached.at < CACHE_TTL) return cached.value;
    
    try {
      const url = `https://2embed.to/api/sources/tv/${encodeURIComponent(id)}/${season}/${episode}`;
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
          domain: "2embed.to",
          source: "2embed",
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

export { createTwoEmbedProvider };
