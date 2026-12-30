/* SPDX-License-Identifier: GPL-3.0-or-later */
/**
 * 2Embed Provider
 * Free streaming API for movies and TV shows
 * Shows ads in the player
 * Quality from API field only, with video metadata fallback
 */

// Quality mapping - direct mapping from common API quality values
const QUALITY_MAP = {
  "4k": "4K",
  "2160p": "4K",
  "2160": "4K",
  "1080p": "1080p",
  "1080": "1080p",
  "fullhd": "1080p",
  "full hd": "1080p",
  "720p": "720p",
  "720": "720p",
  "hd": "720p",
  "480p": "480p",
  "480": "480p",
  "sd": "480p",
  "360p": "360p",
  "360": "360p",
};

// Will be set by the factory function
let videoMetadataUtils = null;

function createTwoEmbedProvider({ fetchJson }) {
  const cache = new Map();
  const CACHE_TTL = 15 * 60 * 1000; // 15 minutes

  // Lazy import video metadata utilities
  async function getVideoMetadataUtils() {
    if (!videoMetadataUtils) {
      try {
        const utils = await import("../utils/videoMetadata.js");
        videoMetadataUtils = utils;
      } catch (e) {
        console.error("Failed to load videoMetadata utils:", e);
        videoMetadataUtils = null;
      }
    }
    return videoMetadataUtils;
  }

  /**
   * Get quality from API field only
   */
  function extractQuality(streamData) {
    if (!streamData) return null;
    
    const qualityField = streamData.quality;
    if (qualityField) {
      const normalized = String(qualityField).toLowerCase().trim();
      return QUALITY_MAP[normalized] || null;
    }
    
    return null;
  }

  /**
   * Get quality with video metadata fallback
   */
  async function getQualityWithFallback(streamData) {
    const apiQuality = extractQuality(streamData);
    if (apiQuality) {
      return apiQuality;
    }
    
    if (streamData.streamUrl) {
      try {
        const utils = await getVideoMetadataUtils();
        if (utils && utils.getVideoQuality) {
          return await utils.getVideoQuality(streamData.streamUrl);
        }
      } catch (e) {
        console.error("Failed to get video quality:", e);
      }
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
        
        const quality = await getQualityWithFallback(provider.data);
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
        
        const quality = await getQualityWithFallback(provider.data);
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
