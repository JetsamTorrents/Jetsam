/* SPDX-License-Identifier: GPL-3.0-or-later */
function createImdbSuggestionsProvider({ fetchJson, normalizeName }) {
  const imdbSuggestionCache = new Map();
  async function imdbSuggestionMeta(titleOrId, year, kind = "movie") {
    const clean = String(titleOrId || "").trim();
    if (!clean) return null;
    const isId = /^tt\d{7,10}$/i.test(clean);
    const cacheKey = kind + ":" + normalizeName(clean) + ":" + (year || "");
    const cached = imdbSuggestionCache.get(cacheKey);
    if (cached && Date.now() - cached.at < (cached.value ? 12 : 2) * 3600000) return cached.value;
    const bucket = isId ? "t" : ((clean.match(/[a-z0-9]/i) || ["x"])[0].toLowerCase());
    try {
      const response = await fetchJson(
        "https://v2.sg.media-imdb.com/suggestion/" + bucket + "/" + encodeURIComponent(clean) + ".json",
        { timeout: 7000 },
      );
      const allowed = kind === "tv"
        ? new Set(["tvSeries", "tvMiniSeries", "tvMovie"])
        : new Set(["movie", "tvMovie"]);
      const target = normalizeName(clean);
      const candidates = (Array.isArray(response && response.d) ? response.d : [])
        .filter((entry) => entry && /^tt\d{7,10}$/i.test(String(entry.id || "")) && allowed.has(entry.qid))
        .map((entry) => {
          const entryId = String(entry.id || "").toLowerCase();
          const name = normalizeName(entry.l || "");
          let score = isId
            ? (entryId === clean.toLowerCase() ? 100 : 0)
            : (name === target ? 100 : 0);
          const candidateYear = Number(entry.y) || null;
          if (year && candidateYear) {
            const difference = Math.abs(Number(year) - candidateYear);
            if (difference > 2) score = 0;
            else if (difference === 1) score -= 5;
          }
          return { entry, score, candidateYear };
        })
        .sort((a, b) => b.score - a.score);
      const best = candidates[0];
      if (!best || best.score < 90) {
        imdbSuggestionCache.set(cacheKey, { at: Date.now(), value: null });
        return null;
      }
      const meta = {
        imdbId: String(best.entry.id),
        poster: best.entry.i && /^https:\/\//i.test(String(best.entry.i.imageUrl || "")) ? best.entry.i.imageUrl : null,
        year: best.candidateYear,
        cast: String(best.entry.s || "").split(/,\s*/).map((value) => value.trim()).filter(Boolean),
        imdbType: best.entry.qid || null,
      };
      imdbSuggestionCache.set(cacheKey, { at: Date.now(), value: meta });
      return meta;
    } catch (_) {
      imdbSuggestionCache.set(cacheKey, { at: Date.now(), value: null });
      return null;
    }
  }
  return { imdbSuggestionMeta };
}

export { createImdbSuggestionsProvider };
