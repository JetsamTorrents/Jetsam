/* SPDX-License-Identifier: GPL-3.0-or-later */
/**
 * VidLink Provider
 * Free streaming API - requires TMDB IDs
 * Shows ads in the player
 * Quality from API field only, with video metadata fallback
 */

// Quality mapping
const QUALITY_MAP = {
  "4k": "4K",
  "2160p": "4K",
  "2160": "4K",
  "1080p": "1080p",
  "1080": "1080p",
  "720p": "720p",
  "720": "720p",
  "480p": "480p",
  "480": "480p",
};

let videoMetadataUtils = null;

function createVidlinkProvider({ fetchJson }) {
  const cache = new Map();
  const CACHE_TTL = 15 * 60 * 1000;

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

  function extractQuality(streamData) {
    if (!streamData) return null;
    const qualityField = streamData.quality;
    if (qualityField) {
      const normalized = String(qualityField).toLowerCase().trim();
      return QUALITY_MAP[normalized] || null;
    }
    return null;
  }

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

  async function getMovieSources(tmdbId) {
    if (!tmdbId) return [];
    
    const cacheKey = `vidlink-movie:${tmdbId}`;
    const cached = cache.get(cacheKey);
    if (cached && Date.now() - cached.at < CACHE_TTL) return cached.value;
    
    try {
      const url = `https://vidlink.pro/api/sources/movie/${encodeURIComponent(tmdbId)}`;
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
          domain: "vidlink.pro",
          source: "vidlink",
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
    
    const cacheKey = `vidlink-tv:${tmdbId}:${season}:${episode}`;
    const cached = cache.get(cacheKey);
    if (cached && Date.now() - cached.at < CACHE_TTL) return cached.value;
    
    try {
      const url = `https://vidlink.pro/api/sources/tv/${encodeURIComponent(tmdbId)}/${season}/${episode}`;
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
          domain: "vidlink.pro",
          source: "vidlink",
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

export { createVidlinkProvider };
