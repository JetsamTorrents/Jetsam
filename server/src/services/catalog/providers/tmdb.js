/* SPDX-License-Identifier: GPL-3.0-or-later */
function createTmdbProvider({ config, fetchJson, normalizeName }) {
  const tmdbTvCache = new Map();
  async function tmdbMovieMeta(title, year) {
    const apiKey = config.integrations.tmdbApiKey;
    const clean = String(title || "").replace(/\s*\(\d{4}\)\s*$/, "").trim();
    if (!apiKey || !clean) return null;
    const cacheKey = `movie:${normalizeName(clean)}:${year || ""}`;
    const cached = tmdbTvCache.get(cacheKey);
    if (cached && Date.now() - cached.at < 12 * 3600000) return cached.value;
    const query = new URLSearchParams({ api_key: apiKey, query: clean });
    if (year) query.set("year", String(year));
    const search = await fetchJson(`https://api.themoviedb.org/3/search/movie?${query}`, { timeout: 8000 });
    const target = normalizeName(clean);
    const candidates = (search.results || []).map((movie) => {
      const name = normalizeName(movie.title || "");
      const released = Number(String(movie.release_date || "").slice(0, 4)) || null;
      let score = name === target ? 100 : 0;
      if (year && released && Math.abs(Number(year) - released) > 1) score = 0;
      return { movie, score };
    }).sort((a, b) => b.score - a.score);
    const best = candidates[0];
    if (!best || best.score < 90 || !best.movie.id) {
      tmdbTvCache.set(cacheKey, { at: Date.now(), value: null });
      return null;
    }
    const details = await fetchJson(`https://api.themoviedb.org/3/movie/${encodeURIComponent(best.movie.id)}?api_key=${encodeURIComponent(apiKey)}&append_to_response=external_ids`, { timeout: 8000 });
    const meta = {
      tmdbId: details.id,
      imdbId: details.imdb_id || (details.external_ids && details.external_ids.imdb_id) || null,
      poster: details.poster_path ? `https://image.tmdb.org/t/p/w500${details.poster_path}` : null,
      backdrop: details.backdrop_path ? `https://image.tmdb.org/t/p/w1280${details.backdrop_path}` : null,
      overview: String(details.overview || "").trim(),
      rating: details.vote_average != null && details.vote_average !== "" && Number.isFinite(Number(details.vote_average)) && Number(details.vote_count) >= 10 ? Number(details.vote_average) : null,
      year: Number(String(details.release_date || "").slice(0, 4)) || null,
      runtime: Number(details.runtime) || null,
      genres: (details.genres || []).map((genre) => genre && genre.name).filter(Boolean),
    };
    tmdbTvCache.set(cacheKey, { at: Date.now(), value: meta });
    return meta;
  }

  async function tmdbTvMeta(showTitle, year) {
    const apiKey = config.integrations.tmdbApiKey;
    const clean = String(showTitle || "").trim();
    if (!apiKey || !clean) return null;
    const cacheKey = `tv:${normalizeName(clean)}:${year || ""}`;
    const cached = tmdbTvCache.get(cacheKey);
    if (cached && Date.now() - cached.at < 12 * 3600000) return cached.value;
    const query = new URLSearchParams({ api_key: apiKey, query: clean });
    if (year) query.set("first_air_date_year", String(year));
    const search = await fetchJson(`https://api.themoviedb.org/3/search/tv?${query}`, { timeout: 8000 });
    const target = normalizeName(clean);
    const candidates = (search.results || []).map((show) => {
      const name = normalizeName(show.name || "");
      const premiered = Number(String(show.first_air_date || "").slice(0, 4)) || null;
      let score = name === target ? 100 : name && target.includes(name) ? 75 : target && name.includes(target) ? 65 : 0;
      if (year && premiered) score += premiered === Number(year) ? 15 : Math.max(-20, 10 - Math.abs(premiered - Number(year)) * 2);
      return { show, score };
    }).sort((a, b) => b.score - a.score);
    const best = candidates[0];
    if (!best || best.score < 55 || !best.show.id) return null;
    const details = await fetchJson(`https://api.themoviedb.org/3/tv/${encodeURIComponent(best.show.id)}?api_key=${encodeURIComponent(apiKey)}&append_to_response=images,external_ids`, { timeout: 8000 });
    const logos = (details.images && details.images.logos) || [];
    logos.sort((a, b) => ((b.iso_639_1 === "en" ? 2 : b.iso_639_1 == null ? 1 : 0) - (a.iso_639_1 === "en" ? 2 : a.iso_639_1 == null ? 1 : 0)) || (Number(b.vote_average) || 0) - (Number(a.vote_average) || 0));
    const logoPath = logos.find((entry) => entry && entry.file_path)?.file_path || null;
    const meta = {
      tmdbId: details.id || best.show.id,
      tvdbId: details.external_ids && details.external_ids.tvdb_id || null,
      imdbId: details.external_ids && details.external_ids.imdb_id || null,
      poster: details.poster_path ? `https://image.tmdb.org/t/p/w500${details.poster_path}` : null,
      backdrop: details.backdrop_path ? `https://image.tmdb.org/t/p/w1280${details.backdrop_path}` : null,
      logo: logoPath ? `https://image.tmdb.org/t/p/w500${logoPath}` : null,
      overview: String(details.overview || best.show.overview || "").trim(),
      rating: details.vote_average != null && details.vote_average !== "" && Number.isFinite(Number(details.vote_average)) && Number(details.vote_count) >= 10 ? Number(details.vote_average) : null,
      year: Number(String(details.first_air_date || best.show.first_air_date || "").slice(0, 4)) || null,
      genres: (details.genres || []).map((genre) => genre && genre.name).filter(Boolean),
    };
    tmdbTvCache.set(cacheKey, { at: Date.now(), value: meta });
    return meta;
  }
  return { tmdbMovieMeta, tmdbTvMeta };
}

export { createTmdbProvider };
