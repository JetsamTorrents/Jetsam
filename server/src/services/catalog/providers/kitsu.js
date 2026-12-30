/* SPDX-License-Identifier: GPL-3.0-or-later */
function createKitsuProvider({ fetchJson, normalizeName, cleanAgeRating }) {
  const kitsuCache = new Map();
  async function kitsuAnimeMeta(title) {
    const clean = String(title || "").trim();
    if (!clean) return null;
    const key = normalizeName(clean);
    const cached = kitsuCache.get(key);
    if (cached && Date.now() - cached.at < 12 * 3600000) return cached.value;
    const response = await fetchJson(
      `https://kitsu.io/api/edge/anime?filter[text]=${encodeURIComponent(clean)}&page[limit]=8&include=genres`,
      { timeout: 7000, headers: { Accept: "application/vnd.api+json" } },
    );
    const included = Array.isArray(response.included) ? response.included : [];
    const candidates = (response.data || []).map((entry) => {
      const attributes = entry.attributes || {};
      const titles = Object.values(attributes.titles || {}).filter(Boolean);
      const names = [attributes.canonicalTitle, ...titles].filter(Boolean);
      const normalized = names.map(normalizeName);
      const score = normalized.includes(key) ? 100
        : Math.max(0, ...normalized.map((name) => {
          const wanted = new Set(key.split(" ").filter(Boolean));
          const common = name.split(" ").filter((word) => wanted.has(word)).length;
          return wanted.size ? Math.round(common / wanted.size * 80) : 0;
        }));
      return { attributes, score, names };
    }).sort((a, b) => b.score - a.score);
    const best = candidates[0];
    if (!best || best.score < 40) return null;
    const attributes = best.attributes;
    const genreIds = new Set(
      (((response.data || []).find((entry) => entry.attributes === attributes) || {}).relationships || {}).genres?.data?.map((entry) => String(entry.id)) || [],
    );
    const genres = included
      .filter((entry) => entry.type === "genres" && genreIds.has(String(entry.id)))
      .map((entry) => entry.attributes && entry.attributes.name)
      .filter(Boolean);
    const average = Number(attributes.averageRating);
    const meta = {
      poster: attributes.posterImage && (attributes.posterImage.original || attributes.posterImage.large || attributes.posterImage.medium) || null,
      backdrop: attributes.coverImage && (attributes.coverImage.original || attributes.coverImage.large || attributes.coverImage.small) || null,
      overview: String(attributes.synopsis || "").trim(),
      rating: attributes.averageRating != null && attributes.averageRating !== "" && Number.isFinite(average) ? average / 10 : null,
      year: Number(String(attributes.startDate || "").slice(0, 4)) || null,
      genres,
      ageRating: cleanAgeRating(attributes.ageRating, "anime"),
      episodes: Number(attributes.episodeCount) || null,
      duration: Number(attributes.episodeLength) || null,
      format: attributes.subtype || null,
      altTitles: best.names,
    };
    kitsuCache.set(key, { at: Date.now(), value: meta });
    return meta;
  }
  return { kitsuAnimeMeta };
}

export { createKitsuProvider };
