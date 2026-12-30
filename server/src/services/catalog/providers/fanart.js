/* SPDX-License-Identifier: GPL-3.0-or-later */
function createFanartProvider({ config, fetchJson }) {
  const fanartCache = new Map();
  function bestFanartImage(entries) {
    return (Array.isArray(entries) ? [...entries] : [])
      .filter((entry) => entry && /^https?:\/\//i.test(String(entry.url || "")))
      .sort((a, b) => ((b.lang === "en" ? 2 : !b.lang ? 1 : 0) - (a.lang === "en" ? 2 : !a.lang ? 1 : 0)) || (Number(b.likes) || 0) - (Number(a.likes) || 0))
      .map((entry) => String(entry.url))[0] || null;
  }

  async function fanartTvArtwork(tvdbId) {
    const apiKey = config.integrations.fanartApiKey;
    if (!apiKey || !tvdbId) return null;
    const key = `tv:${tvdbId}`;
    const cached = fanartCache.get(key);
    if (cached && Date.now() - cached.at < 24 * 3600000) return cached.value;
    const data = await fetchJson(`https://webservice.fanart.tv/v3.2/tv/${encodeURIComponent(tvdbId)}?api_key=${encodeURIComponent(apiKey)}`, { timeout: 7000 });
    const value = {
      logo: bestFanartImage(data.hdtvlogo) || bestFanartImage(data.clearlogo),
      banner: bestFanartImage(data.tvbanner),
      backdrop: bestFanartImage(data.showbackground),
      poster: bestFanartImage(data.tvposter),
    };
    fanartCache.set(key, { at: Date.now(), value });
    return value;
  }
  return { fanartTvArtwork };
}

export { createFanartProvider };
