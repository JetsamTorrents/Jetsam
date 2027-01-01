/* SPDX-License-Identifier: GPL-3.0-or-later */

function createKinoCheckProvider({ fetchJson }) {
  async function findKinoCheckTrailers({ imdbId, tmdbId, kind = "movie" } = {}) {
    const endpoint = kind === "tv" || kind === "show" || kind === "anime"
      ? "https://api.kinocheck.com/shows"
      : "https://api.kinocheck.com/movies";
    let url = null;
    if (imdbId) url = `${endpoint}?imdb_id=${encodeURIComponent(imdbId)}&language=en`;
    else if (tmdbId) url = `${endpoint}?tmdb_id=${encodeURIComponent(tmdbId)}&language=en`;
    if (!url) return [];
    let data;
    try {
      data = await fetchJson(url, { timeout: 10000 });
    } catch (_) {
      return [];
    }
    if (!data) return [];
    const out = [];
    const push = (v) => {
      const yid = v && v.youtube_video_id;
      if (!yid || !/^[A-Za-z0-9_-]{6,20}$/.test(yid)) return;
      if (out.some((x) => x.youtubeId === yid)) return;
      out.push({
        provider: "kinocheck",
        youtubeId: yid,
        title: v.title || "",
        url: `https://www.youtube.com/watch?v=${yid}`,
      });
    };
    if (data.trailer) push(data.trailer);
    for (const v of data.videos || []) {
      const cats = Array.isArray(v.categories) ? v.categories : [v.categories].filter(Boolean);
      if (!cats.length || cats.some((c) => /trailer|teaser/i.test(String(c || "")))) push(v);
    }
    return out;
  }
  return { findKinoCheckTrailers };
}

export { createKinoCheckProvider };
