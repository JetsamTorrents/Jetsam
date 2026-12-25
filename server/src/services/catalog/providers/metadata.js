/* SPDX-License-Identifier: GPL-3.0-or-later */
"use strict";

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

  async function enrichAnimeAgeRating(item) {
    if (!item || item.ageRating || !item.idMal) return;
    try {
      const response = await fetchJson(`https://api.jikan.moe/v4/anime/${item.idMal}`, { timeout: 4000 });
      const age = parseJikanAge(response && response.data && response.data.rating);
      if (age) item.ageRating = age;
    } catch (_) {}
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

  return { tvmazeShowMeta, findYoutubeTrailer, tvmazeEpisodeMeta, enrichAnimeAgeRating, omdbAgeRating };
}

module.exports = { createMetadataProviders };
