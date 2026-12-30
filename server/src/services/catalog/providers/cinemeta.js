/* SPDX-License-Identifier: GPL-3.0-or-later */
function createCinemetaProvider({ fetchJson }) {
  const cinemetaCache = new Map();
  async function cinemetaMeta(kind, imdbId) {
    const id = String(imdbId || "").trim();
    const type = kind === "tv" || kind === "series" ? "series" : "movie";
    if (!/^tt\d{7,10}$/i.test(id)) return null;
    const key = `${type}:${id}`;
    const cached = cinemetaCache.get(key);
    if (cached && Date.now() - cached.at < 12 * 3600000) return cached.value;
    try {
      const response = await fetchJson(`https://v3-cinemeta.strem.io/meta/${type}/${encodeURIComponent(id)}.json`, { timeout: 7000 });
      const data = response && response.meta;
      if (!data) return null;
      const runtimeText = String(data.runtime || "");
      const hours = Number((runtimeText.match(/(\d+)\s*h(?:ours?)?/i) || [])[1]) || 0;
      const minutes = Number((runtimeText.match(/(\d+)\s*min/i) || [])[1]) || 0;
      const runtime = hours ? hours * 60 + minutes : minutes || Number(runtimeText.match(/^\s*(\d+)\s*$/)?.[1]) || null;
      const meta = {
        poster: data.poster || null,
        backdrop: data.background || null,
        logo: data.logo || null,
        overview: String(data.description || data.overview || "").trim(),
        rating: data.imdbRating != null && Number.isFinite(Number(data.imdbRating)) ? Number(data.imdbRating) : null,
        year: Number(String(data.releaseInfo || data.year || "").match(/\d{4}/)?.[0]) || null,
        genres: Array.isArray(data.genres) ? data.genres.filter((value) => typeof value === "string" && value.trim()) : [],
        runtime,
        imdbId: id,
      };
      cinemetaCache.set(key, { at: Date.now(), value: meta });
      return meta;
    } catch (_) {
      return null;
    }
  }
  return { cinemetaMeta };
}

export { createCinemetaProvider };
