/* SPDX-License-Identifier: GPL-3.0-or-later */
function createTvmazeProvider({ fetchJson, normalizeName, stripHtml, tmdbTvMeta, cinemetaMeta, fanartTvArtwork, enrichPublicMetadata }) {
  const tvmazeShowCache = new Map();
  async function tvmazeShowMeta(showTitle, options = {}) {
    const cacheKey = normalizeName(showTitle);
    const cached = tvmazeShowCache.get(cacheKey);
    if (cached && Date.now() - cached.at < 12 * 3600000) {
      if (options.enrichPublic) await enrichPublicMetadata(cached.value, "tv").catch(() => false);
      return cached.value;
    }
    const queries = [];
    const addQuery = (query) => {
      const value = String(query || "").trim();
      if (value && !queries.includes(value)) queries.push(value);
    };
    addQuery(showTitle);
    addQuery(String(showTitle || "").replace(/\b(AU|US|UK)\s*$/i, "").trim());
    addQuery(String(showTitle || "").split(" ").slice(0, 4).join(" "));
    addQuery(String(showTitle || "").split(" ").slice(0, 2).join(" "));
    const target = normalizeName(showTitle);
    let best = null;
    let bestScore = -1;

    for (const query of queries) {
      try {
        const results = await fetchJson(`https://api.tvmaze.com/search/shows?q=${encodeURIComponent(query)}`, { timeout: 6000 });
        for (const hit of results || []) {
          const show = hit && hit.show;
          if (!show) continue;
          const name = normalizeName(show.name || "");
          let score = 0;
          if (name === target) score = 100;
          else if (name && target.includes(name)) score = 80 + name.length;
          else if (target && name.includes(target)) score = 70;
          else {
            const targetWords = new Set(target.split(" ").filter(Boolean));
            const nameWords = new Set(name.split(" ").filter(Boolean));
            score = [...targetWords].filter((word) => nameWords.has(word)).length * 10;
          }
          if (score > bestScore) {
            bestScore = score;
            best = show;
          }
        }
        if (bestScore >= 80) break;
      } catch (_) {}
    }

    if (!best) {
      tvmazeShowCache.set(cacheKey, { at: Date.now(), value: null });
      return null;
    }
    const meta = {
      id: best.id || null,
      tvmazeId: best.id || null,
      poster: (best.image && (best.image.original || best.image.medium)) || null,
      overview: stripHtml(best.summary),
      rating: best.rating && best.rating.average ? Number(best.rating.average) : null,
      year: best.premiered ? Number(String(best.premiered).slice(0, 4)) : null,
      genres: best.genres || [],
      status: best.status || null,
      network: (best.network && best.network.name) || (best.webChannel && best.webChannel.name) || null,
      ageRating: (best.genres || []).includes("Adult") ? "18+" : null,
      imdbId: (best.externals && best.externals.imdb) || null,
      tvdbId: (best.externals && best.externals.thetvdb) || null,
      trailerUrl: null,
    };
    const tmdb = await tmdbTvMeta(best.name || showTitle, meta.year).catch(() => null);
    if (tmdb) {
      meta.tmdbId = tmdb.tmdbId || null;
      meta.tvdbId = meta.tvdbId || tmdb.tvdbId || null;
      meta.imdbId = meta.imdbId || tmdb.imdbId || null;
      if (!meta.poster) meta.poster = tmdb.poster;
      if (!meta.backdrop) meta.backdrop = tmdb.backdrop;
      if (!meta.logo) meta.logo = tmdb.logo;
      if (!meta.overview) meta.overview = tmdb.overview;
      if (!meta.rating && tmdb.rating != null) meta.rating = tmdb.rating;
      if (!meta.year) meta.year = tmdb.year;
      if (!meta.genres.length && tmdb.genres.length) meta.genres = tmdb.genres;
    }
    const cinemeta = await cinemetaMeta("tv", meta.imdbId).catch(() => null);
    if (cinemeta) {
      if (!meta.poster) meta.poster = cinemeta.poster;
      if (!meta.backdrop) meta.backdrop = cinemeta.backdrop;
      if (!meta.logo) meta.logo = cinemeta.logo;
      if (!meta.overview) meta.overview = cinemeta.overview;
      if (!meta.rating && cinemeta.rating != null) meta.rating = cinemeta.rating;
      if (!meta.year) meta.year = cinemeta.year;
      if (!meta.genres.length && cinemeta.genres.length) meta.genres = cinemeta.genres;
    }
    const fanart = await fanartTvArtwork(meta.tvdbId).catch(() => null);
    if (fanart) {
      if (!meta.poster) meta.poster = fanart.poster;
      if (fanart.backdrop) meta.backdrop = fanart.backdrop;
      if (fanart.logo) meta.logo = fanart.logo;
      if (fanart.banner) meta.banner = fanart.banner;
    }
    if (options.enrichPublic) await enrichPublicMetadata(meta, "tv").catch(() => false);
    tvmazeShowCache.set(cacheKey, { at: Date.now(), value: meta });
    return meta;
  }
  const tvmazeEpisodeCache = new Map();
  async function tvmazeEpisodeMeta(tvmazeId, season, episode) {
    if (!tvmazeId || !season || !episode) return null;
    const key = `${tvmazeId}:${season}x${episode}`;
    const cached = tvmazeEpisodeCache.get(key);
    if (cached && Date.now() - cached.at < 3600000) return cached.meta;
    try {
      const episodeData = await fetchJson(
        `https://api.tvmaze.com/shows/${tvmazeId}/episodebynumber?season=${season}&number=${episode}`,
        { timeout: 6000 },
      );
      const meta = {
        poster: (episodeData.image && (episodeData.image.original || episodeData.image.medium)) || null,
        title: episodeData.name || null,
        overview: stripHtml(episodeData.summary),
        airdate: episodeData.airdate || null,
      };
      tvmazeEpisodeCache.set(key, { at: Date.now(), meta });
      return meta;
    } catch (_) {
      return null;
    }
  }
  return { tvmazeShowMeta, tvmazeEpisodeMeta };
}

export { createTvmazeProvider };
