/* SPDX-License-Identifier: GPL-3.0-or-later */
function createJikanProvider({ fetchJson, parseJikanAge }) {
  const jikanCache = new Map();
  async function jikanAnimeMeta(idMal) {
    if (!idMal) return null;
    const key = String(idMal);
    const cached = jikanCache.get(key);
    if (cached && Date.now() - cached.at < 12 * 3600000) return cached.value;
    const response = await fetchJson(`https://api.jikan.moe/v4/anime/${encodeURIComponent(key)}`, { timeout: 6000 });
    const anime = response && response.data;
    if (!anime) return null;
    const meta = {
      poster: anime.images && anime.images.jpg && (anime.images.jpg.large_image_url || anime.images.jpg.image_url) || null,
      overview: String(anime.synopsis || "").trim(),
      rating: anime.score != null && anime.score !== "" && Number.isFinite(Number(anime.score)) ? Number(anime.score) : null,
      year: Number(anime.year || String(anime.aired && anime.aired.from || "").slice(0, 4)) || null,
      genres: (anime.genres || []).map((genre) => genre && genre.name).filter(Boolean),
      ageRating: parseJikanAge(anime.rating),
      trailerUrl: anime.trailer && anime.trailer.url || null,
      episodes: Number(anime.episodes) || null,
      duration: Number(String(anime.duration || "").match(/\d+/)?.[0]) || null,
    };
    jikanCache.set(key, { at: Date.now(), value: meta });
    return meta;
  }

  return { jikanAnimeMeta };
}

export { createJikanProvider };
