/* SPDX-License-Identifier: GPL-3.0-or-later */
function createMetadataProviders({
  config,
  fetchJson,
  fetchText,
  normalizeName,
  decodeEntities,
  youtubeTrailerUrl,
  parseJikanAge,
  cleanAgeRating,
}) {
  function stripHtml(value) {
    return decodeEntities(String(value || "").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
  }

  async function tvmazeShowMeta(showTitle) {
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

    if (!best) return null;
    return {
      id: best.id || null,
      poster: (best.image && (best.image.original || best.image.medium)) || null,
      overview: stripHtml(best.summary),
      rating: best.rating && best.rating.average ? Number(best.rating.average) : null,
      year: best.premiered ? Number(String(best.premiered).slice(0, 4)) : null,
      genres: best.genres || [],
      status: best.status || null,
      network: (best.network && best.network.name) || (best.webChannel && best.webChannel.name) || null,
      ageRating: (best.genres || []).includes("Adult") ? "18+" : null,
      imdbId: (best.externals && best.externals.imdb) || null,
      trailerUrl: null,
    };
  }

  function pickTrailerFromResults(html, title) {
    const expression = /"videoId":"([A-Za-z0-9_-]{11})"[\s\S]{0,600}?"title":\{"runs":\[\{"text":"([^"]+)"/g;
    const wanted = new Set(normalizeName(title).split(" ").filter((word) => word.length >= 3));
    const seen = new Set();
    let best = null;
    let match;
    let order = 0;
    while ((match = expression.exec(html)) && order < 40) {
      order += 1;
      const [id, rawTitle] = [match[1], match[2]];
      if (seen.has(id)) continue;
      seen.add(id);
      const candidateTitle = String(rawTitle || "");
      const lower = candidateTitle.toLowerCase();
      let score = 0;
      if (/trailer|teaser/.test(lower)) score += 50;
      else if (/\bpv\b|preview|promo/.test(lower)) score += 25;
      else continue;
      if (/official|aniplex|crunchyroll|disney|netflix|hulu|hbo|prime video|trailer/.test(lower)) score += 10;
      const normalizedTitle = normalizeName(candidateTitle);
      for (const word of wanted) if (normalizedTitle.includes(word)) score += 12;
      if (/deutsch|german|staffel|spanisch|español|français/.test(lower)) score -= 35;
      if (/\d{4}/.test(candidateTitle) && /trailer/i.test(candidateTitle)) score += 2;
      if (!best || score > best.score) best = { id, score };
    }
    return best && best.score > 0 ? youtubeTrailerUrl(best.id) : null;
  }

  const trailerCache = new Map();
  async function findYoutubeTrailer(title, kindHint) {
    const clean = String(title || "").replace(/\s+/g, " ").trim();
    if (!clean) return null;
    const key = normalizeName(clean) + "|" + (kindHint || "");
    const cached = trailerCache.get(key);
    if (cached && Date.now() - cached.at < 6 * 3600000) return cached.url;
    const queries = [`${clean} official trailer`];
    if (kindHint === "anime") queries.push(`${clean} PV`, `${clean} teaser trailer`);
    else queries.push(`${clean} trailer`);

    for (const query of queries) {
      try {
        const html = await fetchText(`https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`, {
          timeout: 10000,
          headers: {
            "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36",
            Accept: "text/html",
          },
        });
        const url = pickTrailerFromResults(html, clean);
        if (url) {
          trailerCache.set(key, { at: Date.now(), url });
          return url;
        }
      } catch (_) {}
    }
    trailerCache.set(key, { at: Date.now(), url: null });
    return null;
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

  const jikanCache = new Map();
  const kitsuCache = new Map();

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

  async function enrichAnimeAgeRating(item) {
    if (!item) return;
    const missing = !item.poster || !item.overview || !item.year || item.rating == null
      || !(item.genres && item.genres.length) || !item.ageRating;
    const jobs = [];
    if (item.idMal && missing) jobs.push(jikanAnimeMeta(item.idMal));
    if (missing) jobs.push(kitsuAnimeMeta(item.title));
    const results = await Promise.allSettled(jobs);
    for (const result of results) {
      if (result.status !== "fulfilled" || !result.value) continue;
      const meta = result.value;
      if (!item.poster && meta.poster) item.poster = meta.poster;
      if (!item.backdrop && meta.backdrop) item.backdrop = meta.backdrop;
      if (!item.overview && meta.overview) item.overview = meta.overview;
      if (item.rating == null && meta.rating != null) item.rating = meta.rating;
      if (!item.year && meta.year) item.year = meta.year;
      if (!(item.genres && item.genres.length) && meta.genres && meta.genres.length) item.genres = meta.genres;
      if (!item.ageRating && meta.ageRating) item.ageRating = meta.ageRating;
      if (!item.trailerUrl && meta.trailerUrl) item.trailerUrl = meta.trailerUrl;
      if (!item.episodes && meta.episodes) item.episodes = meta.episodes;
      if (!item.duration && meta.duration) item.duration = meta.duration;
      if (!item.format && meta.format) item.format = meta.format;
      if (!(item.altTitles && item.altTitles.length) && meta.altTitles && meta.altTitles.length) item.altTitles = meta.altTitles;
    }
  }

  async function omdbAgeRating(imdbId) {
    const key = config.integrations.omdbApiKey;
    if (!key || !imdbId) return null;
    try {
      const response = await fetchJson(
        `https://www.omdbapi.com/?i=${encodeURIComponent(imdbId)}&apikey=${encodeURIComponent(key)}`,
        { timeout: 6000 },
      );
      return cleanAgeRating(response && response.Rated);
    } catch (_) {
      return null;
    }
  }

  return { tvmazeShowMeta, findYoutubeTrailer, tvmazeEpisodeMeta, enrichAnimeAgeRating, omdbAgeRating, jikanAnimeMeta, kitsuAnimeMeta };
}

export { createMetadataProviders };
