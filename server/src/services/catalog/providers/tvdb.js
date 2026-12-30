/* SPDX-License-Identifier: GPL-3.0-or-later */
/**
 * TheTVDB Provider
 * Metadata provider for TV shows
 * Note: TVDB v4 API requires authentication
 */

function createTvdbProvider({ config, fetchJson }) {
  const cache = new Map();
  const CACHE_TTL = 24 * 3600 * 1000;

  const API_BASE = "https://api4.thetvdb.com/v4";
  const API_KEY = config.integrations.tvdbApiKey;

  async function getAuthToken() {
    if (!API_KEY) return null;
    
    const cacheKey = "tvdb-auth-token";
    const cached = cache.get(cacheKey);
    if (cached && Date.now() - cached.expiresAt < 0) return cached.token;
    
    try {
      const url = `${API_BASE}/login`;
      const data = await fetchJson(url, {
        method: "POST",
        timeout: 10000,
        headers: {
          "Content-Type": "application/json",
          "apikey": API_KEY,
        },
        body: JSON.stringify({
          apikey: API_KEY,
        }),
      });
      
      const token = data?.token;
      if (!token) return null;
      
      // TVDB tokens expire after 24 hours
      cache.set(cacheKey, { token, expiresAt: Date.now() + 24 * 3600 * 1000 });
      return token;
    } catch (e) {
      return null;
    }
  }

  async function tvdbShowMeta(tvdbId, imdbId) {
    if (!tvdbId && !imdbId) return null;
    
    const token = await getAuthToken();
    if (!token) return null;
    
    const cacheKey = `tvdb-show:${tvdbId || imdbId}`;
    const cached = cache.get(cacheKey);
    if (cached && Date.now() - cached.at < CACHE_TTL) return cached.value;
    
    try {
      // Try by TVDB ID first
      let url;
      if (tvdbId) {
        url = `${API_BASE}/series/${tvdbId}`;
      } else if (imdbId) {
        // Search by IMDb ID
        url = `${API_BASE}/search?type=series&imdbId=${encodeURIComponent(imdbId)}`;
      } else {
        return null;
      }
      
      const data = await fetchJson(url, {
        timeout: 10000,
        headers: {
          "Authorization": `Bearer ${token}`,
          "apikey": API_KEY,
        },
      });
      
      const show = data?.data || data;
      if (!show) return null;
      
      const meta = {
        tvdbId: show.id,
        imdbId: show.imdbId || null,
        title: show.name,
        year: show.firstAirDate ? Number(show.firstAirDate.slice(0, 4)) : null,
        overview: show.overview || "",
        rating: show.rating != null && Number.isFinite(Number(show.rating)) ? Number(show.rating) : null,
        runtime: show.runtime != null && Number.isFinite(Number(show.runtime)) ? Number(show.runtime) : null,
        genres: show.genres || [],
        poster: show.image ? `https://www.thetvdb.com/banners/${show.image}` : null,
        backdrop: show.fanart ? `https://www.thetvdb.com/banners/${show.fanart}` : null,
        status: show.status || null,
        network: show.network || null,
      };
      
      cache.set(cacheKey, { at: Date.now(), value: meta });
      return meta;
    } catch (e) {
      return null;
    }
  }

  async function tvdbEpisodeMeta(tvdbId, season, episode) {
    if (!tvdbId || !season || !episode) return null;
    
    const token = await getAuthToken();
    if (!token) return null;
    
    const cacheKey = `tvdb-episode:${tvdbId}:${season}:${episode}`;
    const cached = cache.get(cacheKey);
    if (cached && Date.now() - cached.at < CACHE_TTL) return cached.value;
    
    try {
      const url = `${API_BASE}/episodes/${tvdbId}/season/${season}/episode/${episode}`;
      const data = await fetchJson(url, {
        timeout: 10000,
        headers: {
          "Authorization": `Bearer ${token}`,
          "apikey": API_KEY,
        },
      });
      
      const ep = data?.data || data;
      if (!ep) return null;
      
      const meta = {
        tvdbId: ep.id,
        title: ep.name,
        overview: ep.overview || "",
        episode: ep.number,
        season: ep.seasonNumber,
        airDate: ep.firstAirDate || null,
        rating: ep.rating != null && Number.isFinite(Number(ep.rating)) ? Number(ep.rating) : null,
        image: ep.image ? `https://www.thetvdb.com/banners/${ep.image}` : null,
      };
      
      cache.set(cacheKey, { at: Date.now(), value: meta });
      return meta;
    } catch (e) {
      return null;
    }
  }

  return { tvdbShowMeta, tvdbEpisodeMeta };
}

export { createTvdbProvider };
