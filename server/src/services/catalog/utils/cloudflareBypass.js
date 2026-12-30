/* SPDX-License-Identifier: GPL-3.0-or-later */
/**
 * Cloudflare Bypass Utility
 * Provides methods to bypass Cloudflare protection for torrent sites
 * Uses multiple strategies: public APIs, FlareSolverr, and direct bypass
 */

import { createPublicClient, http } from "viem";

// List of known Cloudflare-protected torrent sites
const CLOUDFLARE_SITES = {
  "1337x": ["1337x.to", "1337x.st", "1337xx.to", "1337x.tw"],
  "piratebay": ["thepiratebay.org", "piratebay.to", "pirateproxy.live"],
  "rarbg": ["rarbg.to", "rarbgcom.org", "rarbgmirror.com"],
  "kickass": ["kickasstorrents.to", "katcr.co", "kickass.cd"],
  "torrentgalaxy": ["torrentgalaxy.to", "torrentgalaxy.tv"],
  "eztv": ["eztv.re", "eztv.yt", "eztvx.to"],
};

// Public torrent APIs that handle Cloudflare
const PUBLIC_APIS = {
  // theriturajps/Torrent-Search-API
  torrentSearchApi: "https://torrent-search-api.onrender.com",
  
  // Ryuk-me/Torrent-Api-py (if self-hosted)
  // torrentApiPy: "http://localhost:8000",
  
  // Alternative public APIs
  allDebrid: "https://api.alldebrid.com/v4",
};

// FlareSolverr configuration
const FLARESOLVERR_CONFIG = {
  enabled: false,
  url: process.env.FLARESOLVERR_URL || "http://localhost:8191",
  timeout: 30000,
};

/**
 * Check if a URL is Cloudflare-protected
 */
function isCloudflareProtected(url) {
  try {
    const hostname = new URL(url).hostname;
    for (const [site, domains] of Object.entries(CLOUDFLARE_SITES)) {
      if (domains.includes(hostname)) {
        return true;
      }
    }
    return false;
  } catch (e) {
    return false;
  }
}

/**
 * Use FlareSolverr to bypass Cloudflare
 */
async function bypassWithFlareSolverr(url, options = {}) {
  if (!FLARESOLVERR_CONFIG.enabled || !FLARESOLVERR_CONFIG.url) {
    return null;
  }
  
  try {
    const response = await fetch(`${FLARESOLVERR_CONFIG.url}/v1`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        cmd: "request.get",
        url,
        maxTimeout: FLARESOLVERR_CONFIG.timeout,
        ...options,
      }),
      timeout: FLARESOLVERR_CONFIG.timeout + 5000,
    });
    
    const data = await response.json();
    
    if (data.status === "ok" && data.solution) {
      return {
        html: data.solution.response,
        cookies: data.solution.cookies,
        userAgent: data.solution.userAgent,
      };
    }
    
    return null;
  } catch (e) {
    console.error("FlareSolverr error:", e);
    return null;
  }
}

/**
 * Use public torrent API to bypass Cloudflare
 */
async function bypassWithPublicApi(site, query, category = "all", page = 1) {
  const apiUrl = PUBLIC_APIS.torrentSearchApi;
  
  try {
    const params = new URLSearchParams({
      site,
      query,
      page: String(page),
    });
    
    if (category !== "all") {
      params.set("category", category);
    }
    
    const url = `${apiUrl}/api/v1/search?${params}`;
    const response = await fetch(url, {
      timeout: 30000,
      headers: {
        "User-Agent": "Jetsam/1.0",
      },
    });
    
    if (!response.ok) {
      throw new Error(`Public API error: ${response.status}`);
    }
    
    const data = await response.json();
    return data;
  } catch (e) {
    console.error("Public API error:", e);
    return null;
  }
}

/**
 * Generic Cloudflare bypass using fetch with special headers
 * This works for some Cloudflare challenges
 */
async function fetchWithCloudflareBypass(url, options = {}) {
  const headers = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8",
    "Accept-Language": "en-US,en;q=0.9",
    "Accept-Encoding": "gzip, deflate, br",
    "Connection": "keep-alive",
    "Upgrade-Insecure-Requests": "1",
    "Sec-Fetch-Dest": "document",
    "Sec-Fetch-Mode": "navigate",
    "Sec-Fetch-Site": "none",
    "Sec-Fetch-User": "?1",
    "Cache-Control": "max-age=0",
    ...(options.headers || {}),
  };
  
  try {
    const response = await fetch(url, {
      ...options,
      headers,
      timeout: options.timeout || 30000,
    });
    
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    
    return await response.text();
  } catch (e) {
    console.error("Direct bypass error:", e);
    return null;
  }
}

/**
 * Try multiple strategies to bypass Cloudflare
 */
async function bypassCloudflare(url, options = {}) {
  // Strategy 1: Try FlareSolverr first
  const flareResult = await bypassWithFlareSolverr(url, options);
  if (flareResult) {
    return flareResult;
  }
  
  // Strategy 2: Try public API
  // Extract site name from URL
  try {
    const urlObj = new URL(url);
    const hostname = urlObj.hostname;
    
    for (const [site, domains] of Object.entries(CLOUDFLARE_SITES)) {
      if (domains.includes(hostname)) {
        const query = urlObj.searchParams.get("q") || urlObj.searchParams.get("query") || "";
        const apiResult = await bypassWithPublicApi(site, query);
        if (apiResult) {
          return apiResult;
        }
        break;
      }
    }
  } catch (e) {
    // URL parsing failed, continue
  }
  
  // Strategy 3: Try direct bypass with headers
  const directResult = await fetchWithCloudflareBypass(url, options);
  if (directResult) {
    return { html: directResult };
  }
  
  return null;
}

/**
 * Get a fetch function that automatically bypasses Cloudflare
 */
function createCloudflareFetch(fetchFn = fetch) {
  return async (url, options = {}) => {
    const isProtected = isCloudflareProtected(url);
    
    if (!isProtected) {
      return fetchFn(url, options);
    }
    
    // Try bypass
    const result = await bypassCloudflare(url, options);
    
    if (result) {
      // Return a mock response
      return {
        ok: true,
        status: 200,
        text: async () => result.html || "",
        json: async () => {
          try {
            return JSON.parse(result.html || "{}");
          } catch (e) {
            return {};
          }
        },
      };
    }
    
    // Fallback to original fetch
    return fetchFn(url, options);
  };
}

export {
  isCloudflareProtected,
  bypassWithFlareSolverr,
  bypassWithPublicApi,
  fetchWithCloudflareBypass,
  bypassCloudflare,
  createCloudflareFetch,
  CLOUDFLARE_SITES,
  FLARESOLVERR_CONFIG,
};
