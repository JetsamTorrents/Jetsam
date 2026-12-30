/* SPDX-License-Identifier: GPL-3.0-or-later */
/**
 * VidSrc Provider
 * Provides streaming links for movies and TV shows from multiple VidSrc domains
 * Supports: vidsrc.sh, vidsrc.to, vidsrc.cc, vidsrc.pk, vidsrc.mov
 * Quality information is extracted from API responses, not text matching
 * Providers with ads are marked in the servers list
 */

// Official VidSrc domains - these show ads by default
const VIDSRC_DOMAINS = [
  "vidsrc.sh",
  "vidsrc.to",
  "vidsrc.cc",
  "vidsrc.pk",
  "vidsrc.mov",
];

// Additional streaming provider domains (family of vidsrc)
const STREAMING_PROVIDERS = [
  { id: "2embed", domain: "2embed.to", hasAds: true },
  { id: "vidlink", domain: "vidlink.pro", hasAds: true },
  { id: "vidcore", domain: "vidcore.pro", hasAds: true },
  { id: "vidfast", domain: "vidfast.co", hasAds: true },
  { id: "embedmaster", domain: "embedmaster.net", hasAds: true },
  { id: "superembed", domain: "superembed.stream", hasAds: true },
  { id: "primesrc", domain: "primesrc.me", hasAds: true },
  { id: "autembed", domain: "autoembed.to", hasAds: true },
  { id: "smashystream", domain: "smashystream.com", hasAds: true },
  { id: "vidplus", domain: "vidplus.co", hasAds: true },
];

function createVidsrcProvider({ config, fetchJson, fetchText }) {
  const providerCache = new Map();
  const CACHE_TTL = 15 * 60 * 1000; // 15 minutes

  /**
   * Extract quality from stream data or source label
   * Uses API-provided quality field when available, not text matching
   */
  function extractQuality(streamData) {
    if (!streamData) return null;
    
    // Check for explicit quality field from API
    if (streamData.quality) {
      const q = String(streamData.quality).toLowerCase();
      if (q.includes("4k") || q.includes("2160p")) return "4K";
      if (q.includes("1080p")) return "1080p";
      if (q.includes("720p")) return "720p";
      if (q.includes("480p")) return "480p";
      if (q.includes("360p")) return "360p";
    }
    
    // Check label for quality indicators
    if (streamData.label) {
      const label = String(streamData.label).toLowerCase();
      if (label.includes("4k") || label.includes("2160p")) return "4K";
      if (label.includes("1080p")) return "1080p";
      if (label.includes("720p")) return "720p";
      if (label.includes("480p")) return "480p";
    }
    
    return null;
  }

  /**
   * Get list of available providers from a VidSrc domain
   */
  async function getVidsrcProviders(domain) {
    const cacheKey = `vidsrc-providers:${domain}`;
    const cached = providerCache.get(cacheKey);
    if (cached && Date.now() - cached.at < CACHE_TTL) return cached.value;
    
    try {
      const url = `https://${domain}/api/providers`;
      const data = await fetchJson(url, { timeout: 10000 });
      
      // Normalize provider list with ad information
      const providers = (data.providers || []).map((p) => ({
        id: p.id || p.name,
        name: p.name || p.id,
        domain: p.domain || domain,
        hasAds: p.hasAds !== false, // Default to true if not specified
        available: p.available !== false,
      }));
      
      providerCache.set(cacheKey, { at: Date.now(), value: providers });
      return providers;
    } catch (e) {
      // Fallback to known providers if API fails
      const fallback = STREAMING_PROVIDERS.map((p) => ({
        id: p.id,
        name: p.id,
        domain: p.domain,
        hasAds: p.hasAds,
        available: true,
      }));
      providerCache.set(cacheKey, { at: Date.now(), value: fallback });
      return fallback;
    }
  }

  /**
   * Get streaming sources for a movie from VidSrc
   */
  async function vidsrcMovieSources(imdbId, tmdbId, domainIndex = 0) {
    const domain = VIDSRC_DOMAINS[domainIndex % VIDSRC_DOMAINS.length];
    const cacheKey = `vidsrc-movie:${domain}:${imdbId || tmdbId}`;
    const cached = providerCache.get(cacheKey);
    if (cached && Date.now() - cached.at < CACHE_TTL) return cached.value;
    
    try {
      const id = imdbId || tmdbId;
      if (!id) return [];
      
      const url = `https://${domain}/api/sources/movie/${encodeURIComponent(id)}`;
      const data = await fetchJson(url, { timeout: 10000 });
      
      const sources = [];
      for (const provider of data.providers || []) {
        if (!provider.data || !provider.data.stream) continue;
        
        const quality = extractQuality(provider.data);
        const hasAds = provider.hasAds !== false; // Default to true
        
        sources.push({
          name: provider.name || provider.id,
          providerId: provider.id,
          streamUrl: provider.data.stream,
          quality: quality || "Unknown",
          hasAds,
          subtitles: provider.data.subtitles || [],
          domain,
          source: "vidsrc",
        });
      }
      
      providerCache.set(cacheKey, { at: Date.now(), value: sources });
      return sources;
    } catch (e) {
      // Try next domain if this one fails
      if (domainIndex < VIDSRC_DOMAINS.length - 1) {
        return vidsrcMovieSources(imdbId, tmdbId, domainIndex + 1);
      }
      return [];
    }
  }

  /**
   * Get streaming sources for a TV episode from VidSrc
   */
  async function vidsrcTvSources(imdbId, tmdbId, season, episode, domainIndex = 0) {
    const domain = VIDSRC_DOMAINS[domainIndex % VIDSRC_DOMAINS.length];
    const cacheKey = `vidsrc-tv:${domain}:${imdbId || tmdbId}:${season}:${episode}`;
    const cached = providerCache.get(cacheKey);
    if (cached && Date.now() - cached.at < CACHE_TTL) return cached.value;
    
    try {
      const id = imdbId || tmdbId;
      if (!id || !season || !episode) return [];
      
      const url = `https://${domain}/api/sources/tv/${encodeURIComponent(id)}/${season}/${episode}`;
      const data = await fetchJson(url, { timeout: 10000 });
      
      const sources = [];
      for (const provider of data.providers || []) {
        if (!provider.data || !provider.data.stream) continue;
        
        const quality = extractQuality(provider.data);
        const hasAds = provider.hasAds !== false;
        
        sources.push({
          name: provider.name || provider.id,
          providerId: provider.id,
          streamUrl: provider.data.stream,
          quality: quality || "Unknown",
          hasAds,
          subtitles: provider.data.subtitles || [],
          domain,
          source: "vidsrc",
        });
      }
      
      providerCache.set(cacheKey, { at: Date.now(), value: sources });
      return sources;
    } catch (e) {
      if (domainIndex < VIDSRC_DOMAINS.length - 1) {
        return vidsrcTvSources(imdbId, tmdbId, season, episode, domainIndex + 1);
      }
      return [];
    }
  }

  /**
   * Get sources from 2Embed provider
   */
  async function embedTwoMovieSources(imdbId, tmdbId) {
    const cacheKey = `2embed-movie:${imdbId || tmdbId}`;
    const cached = providerCache.get(cacheKey);
    if (cached && Date.now() - cached.at < CACHE_TTL) return cached.value;
    
    try {
      const id = imdbId ? imdbId.replace(/^tt/, "") : tmdbId;
      if (!id) return [];
      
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
      
      providerCache.set(cacheKey, { at: Date.now(), value: sources });
      return sources;
    } catch (e) {
      return [];
    }
  }

  /**
   * Get sources from VidLink provider
   */
  async function vidlinkMovieSources(tmdbId) {
    const cacheKey = `vidlink-movie:${tmdbId}`;
    const cached = providerCache.get(cacheKey);
    if (cached && Date.now() - cached.at < CACHE_TTL) return cached.value;
    
    try {
      if (!tmdbId) return [];
      
      // VidLink requires TMDB ID
      const url = `https://vidlink.pro/api/sources/movie/${encodeURIComponent(tmdbId)}`;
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
          hasAds: true, // VidLink shows ads
          subtitles: provider.data.subtitles || [],
          domain: "vidlink.pro",
          source: "vidlink",
        });
      }
      
      providerCache.set(cacheKey, { at: Date.now(), value: sources });
      return sources;
    } catch (e) {
      return [];
    }
  }

  /**
   * Get sources from VidCore provider
   */
  async function vidcoreMovieSources(tmdbId) {
    const cacheKey = `vidcore-movie:${tmdbId}`;
    const cached = providerCache.get(cacheKey);
    if (cached && Date.now() - cached.at < CACHE_TTL) return cached.value;
    
    try {
      if (!tmdbId) return [];
      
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
      
      providerCache.set(cacheKey, { at: Date.now(), value: sources });
      return sources;
    } catch (e) {
      return [];
    }
  }

  /**
   * Get sources from VidFast provider
   */
  async function vidfastMovieSources(imdbId, tmdbId) {
    const cacheKey = `vidfast-movie:${imdbId || tmdbId}`;
    const cached = providerCache.get(cacheKey);
    if (cached && Date.now() - cached.at < CACHE_TTL) return cached.value;
    
    try {
      const id = imdbId ? imdbId.replace(/^tt/, "") : tmdbId;
      if (!id) return [];
      
      const url = `https://vidfast.co/api/sources/movie/${encodeURIComponent(id)}`;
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
          domain: "vidfast.co",
          source: "vidfast",
        });
      }
      
      providerCache.set(cacheKey, { at: Date.now(), value: sources });
      return sources;
    } catch (e) {
      return [];
    }
  }

  /**
   * Aggregate sources from all vidsrc-family providers for a movie
   */
  async function getAllMovieSources(imdbId, tmdbId) {
    const allSources = [];
    
    // Get from primary VidSrc domains
    const vidsrcSources = await vidsrcMovieSources(imdbId, tmdbId);
    allSources.push(...vidsrcSources);
    
    // Get from 2Embed
    const embedTwoSources = await embedTwoMovieSources(imdbId, tmdbId);
    allSources.push(...embedTwoSources);
    
    // Get from VidLink (requires TMDB)
    if (tmdbId) {
      const vidlinkSources = await vidlinkMovieSources(tmdbId);
      allSources.push(...vidlinkSources);
    }
    
    // Get from VidCore (requires TMDB)
    if (tmdbId) {
      const vidcoreSources = await vidcoreMovieSources(tmdbId);
      allSources.push(...vidcoreSources);
    }
    
    // Get from VidFast
    const vidfastSources = await vidfastMovieSources(imdbId, tmdbId);
    allSources.push(...vidfastSources);
    
    // Deduplicate by stream URL
    const uniqueSources = [];
    const seenUrls = new Set();
    for (const source of allSources) {
      if (!seenUrls.has(source.streamUrl)) {
        seenUrls.add(source.streamUrl);
        uniqueSources.push(source);
      }
    }
    
    // Sort by quality (best first) and then by provider
    return uniqueSources.sort((a, b) => {
      const qualityOrder = { "4K": 4, "1080p": 3, "720p": 2, "480p": 1, "Unknown": 0 };
      const aQ = qualityOrder[a.quality] || 0;
      const bQ = qualityOrder[b.quality] || 0;
      return bQ - aQ || a.name.localeCompare(b.name);
    });
  }

  /**
   * Aggregate sources from all vidsrc-family providers for a TV episode
   */
  async function getAllTvSources(imdbId, tmdbId, season, episode) {
    const allSources = [];
    
    // Get from primary VidSrc domains
    const vidsrcSources = await vidsrcTvSources(imdbId, tmdbId, season, episode);
    allSources.push(...vidsrcSources);
    
    // Get from 2Embed for TV
    try {
      const id = imdbId ? imdbId.replace(/^tt/, "") : tmdbId;
      if (id && season && episode) {
        const url = `https://2embed.to/api/sources/tv/${encodeURIComponent(id)}/${season}/${episode}`;
        const data = await fetchJson(url, { timeout: 10000 });
        
        for (const provider of data.providers || []) {
          if (!provider.data || !provider.data.stream) continue;
          const quality = extractQuality(provider.data);
          allSources.push({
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
      }
    } catch (e) {}
    
    // Deduplicate by stream URL
    const uniqueSources = [];
    const seenUrls = new Set();
    for (const source of allSources) {
      if (!seenUrls.has(source.streamUrl)) {
        seenUrls.add(source.streamUrl);
        uniqueSources.push(source);
      }
    }
    
    return uniqueSources.sort((a, b) => {
      const qualityOrder = { "4K": 4, "1080p": 3, "720p": 2, "480p": 1, "Unknown": 0 };
      const aQ = qualityOrder[a.quality] || 0;
      const bQ = qualityOrder[b.quality] || 0;
      return bQ - aQ || a.name.localeCompare(b.name);
    });
  }

  /**
   * Get list of all available streaming providers with their ad status
   */
  async function getAllProviders() {
    const providers = [];
    
    // Add primary VidSrc domains
    for (const domain of VIDSRC_DOMAINS) {
      providers.push({
        id: `vidsrc-${domain.replace(/\./g, "-")}`,
        name: `VidSrc (${domain})`,
        domain,
        hasAds: true,
        type: "movie,tv",
      });
    }
    
    // Add other streaming providers
    for (const p of STREAMING_PROVIDERS) {
      providers.push({
        id: p.id,
        name: p.id.charAt(0).toUpperCase() + p.id.slice(1),
        domain: p.domain,
        hasAds: p.hasAds,
        type: "movie,tv",
      });
    }
    
    return providers;
  }

  return {
    getAllMovieSources,
    getAllTvSources,
    getAllProviders,
    vidsrcMovieSources,
    vidsrcTvSources,
    extractQuality,
  };
}

export { createVidsrcProvider };
