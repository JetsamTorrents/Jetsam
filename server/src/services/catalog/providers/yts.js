/* SPDX-License-Identifier: GPL-3.0-or-later */
function createYtsProvider({ config, fetchJson, magnetFromHash, cleanAgeRating, youtubeTrailerUrl }) {
  const fallbacks = [
    ...(config.integrations.ytsBaseHost ? [config.integrations.ytsBaseHost] : []),
    "movies-api.accel.li",
    "yts.pw",
    "yts.am",
    "yts.ag",
    "yts.gg",
    "yts.lt",
    "yts.rs",
  ];
  const hosts = [...new Set(fallbacks.map((host) => String(host).trim()).filter(Boolean))];
  let goodHost = null;

  async function ytsFetchJson(path) {
    const order = goodHost ? [goodHost, ...hosts.filter((host) => host !== goodHost)] : hosts;
    let lastError;
    for (const host of order) {
      try {
        const data = await fetchJson(`https://${host}/api/v2${path}`);
        if (data && data.data && (Array.isArray(data.data.movies) || data.data.movie)) {
          goodHost = host;
          if (data.data.movie) {
            const enriched = await enrichMovieMeta(ytsItem(data.data.movie));
            data.data.movie = {
              ...data.data.movie,
              large_cover_image: enriched.poster || data.data.movie.large_cover_image,
              background_image_original: enriched.backdrop || data.data.movie.background_image_original,
              logo_url: enriched.logo || data.data.movie.logo_url,
              banner_url: enriched.banner || data.data.movie.banner_url,
              tmdb_id: enriched.tmdbId || data.data.movie.tmdb_id,
              rt_critics_score: enriched.rtCriticsScore ?? data.data.movie.rt_critics_score,
              rt_critics_rating: enriched.rtCriticsRating || data.data.movie.rt_critics_rating,
              rt_audience_score: enriched.rtAudienceScore ?? data.data.movie.rt_audience_score,
              rt_audience_rating: enriched.rtAudienceRating || data.data.movie.rt_audience_rating,
              summary: enriched.overview || data.data.movie.summary,
              rating: enriched.rating,
              mpa_rating: enriched.ageRating || data.data.movie.mpa_rating,
              runtime: enriched.runtime ?? data.data.movie.runtime,
              genres: enriched.genres && enriched.genres.length ? enriched.genres : data.data.movie.genres,
            };
          }
          return data;
        }
        throw new Error(`unexpected YTS shape from ${host}`);
      } catch (error) {
        lastError = error;
      }
    }
    goodHost = null;
    throw lastError || new Error("all YTS hosts failed");
  }

  function ytsItem(movie) {
    const id = movie.id ?? movie._id ?? movie.tmdb_id;
    const magnets = (movie.torrents || []).map((torrent) => ({
      label: `${torrent.quality || ""} ${torrent.type || ""}`.trim() || "YTS",
      magnet: magnetFromHash(torrent.hash, movie.title_long || movie.title),
      hash: torrent.hash,
      seeds: torrent.seeds || 0,
      peers: torrent.peers || 0,
      size: torrent.size || "",
      quality: torrent.quality || "",
      source: "YTS",
    })).filter((source) => source.magnet);
    return {
      key: `movie:yts:${id}`,
      kind: "movie",
      source: "yts",
      sourceId: id,
      title: movie.title_long || movie.title,
      year: movie.year || null,
      poster: movie.large_cover_image || movie.medium_cover_image || null,
      backdrop: movie.background_image_original || movie.background_image || movie.large_screenshot_image1 || null,
      overview: movie.summary || movie.description_full || "",
      rating: movie.rating ?? null,
      ageRating: cleanAgeRating(movie.mpa_rating, "movie"),
      imdbId: movie.imdb_code || null,
      trailerUrl: youtubeTrailerUrl(movie.yt_trailer_code),
      runtime: movie.runtime || null,
      genres: movie.genres || [],
      tmdbId: movie.tmdb_id || null,
      logo: movie.logo_url || null,
      banner: movie.banner_url || null,
      rtCriticsScore: movie.rt_critics_score != null && Number.isFinite(Number(movie.rt_critics_score)) ? Math.max(0, Math.min(100, Math.round(Number(movie.rt_critics_score)))) : null,
      rtCriticsRating: movie.rt_critics_rating || null,
      rtAudienceScore: movie.rt_audience_score != null && Number.isFinite(Number(movie.rt_audience_score)) ? Math.max(0, Math.min(100, Math.round(Number(movie.rt_audience_score)))) : null,
      rtAudienceRating: movie.rt_audience_rating || null,
      magnets,
    };
  }

  async function ytsList(params) {
    const query = new URLSearchParams({
      limit: "48",
      sort_by: "download_count",
      with_rt_ratings: "true",
      ...params,
    });
    const data = await ytsFetchJson(`/list_movies.json?${query}`);
    if (data.status && data.status !== "ok" && !data.data) throw new Error("YTS status " + data.status);
    return ((data.data && data.data.movies) || []).map(ytsItem);
  }

  async function ytsRtMeta(imdbId) {
    const id = String(imdbId || "").trim();
    if (!/^tt\d{7,10}$/i.test(id)) return null;
    const cached = rtCache.get(id);
    if (cached && Date.now() - cached.at < 12 * 3600000) return cached.value;
    try {
      const params = new URLSearchParams({ query_term: id, limit: "5", with_rt_ratings: "true" });
      const response = await ytsFetchJson(`/list_movies.json?${params}`);
      const hit = ((response.data && response.data.movies) || []).find((movie) => String(movie.imdb_code || "").toLowerCase() === id.toLowerCase());
      const value = hit ? ytsItem(hit) : null;
      rtCache.set(id, { at: Date.now(), value });
      return value;
    } catch (_) {
      rtCache.set(id, { at: Date.now(), value: null });
      return null;
    }
  }

  async function ytsListPages(pages, limit = "50") {
    const results = await Promise.allSettled((pages || []).map((page) => ytsList({ page: String(page), limit: String(limit) })));
    const seen = new Set();
    const out = [];
    for (const result of results) {
      if (result.status !== "fulfilled") continue;
      for (const item of result.value) {
        const key = item.key || item.publicId || item.title;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(item);
      }
    }
    return out;
  }


  const tmdbCache = new Map();
  const omdbCache = new Map();
  const fanartCache = new Map();
  const rtCache = new Map();

  async function tmdbMovieMeta(imdbId) {
    const apiKey = config.integrations.tmdbApiKey;
    if (!apiKey || !imdbId) return null;
    const key = String(imdbId);
    const cached = tmdbCache.get(key);
    if (cached && Date.now() - cached.at < 12 * 3600000) return cached.value;
    const find = await fetchJson(
      `https://api.themoviedb.org/3/find/${encodeURIComponent(key)}?api_key=${encodeURIComponent(apiKey)}&external_source=imdb_id`,
      { timeout: 8000 },
    );
    const match = (find.movie_results || [])[0];
    if (!match || !match.id) return null;
    const details = await fetchJson(
      `https://api.themoviedb.org/3/movie/${encodeURIComponent(match.id)}?api_key=${encodeURIComponent(apiKey)}&append_to_response=images,external_ids`,
      { timeout: 8000 },
    );
    const votes = Number(details.vote_count || match.vote_count || 0);
    const logos = (details.images && details.images.logos) || [];
    logos.sort((a, b) => ((b.iso_639_1 === "en" ? 2 : b.iso_639_1 == null ? 1 : 0) - (a.iso_639_1 === "en" ? 2 : a.iso_639_1 == null ? 1 : 0)) || (Number(b.vote_average) || 0) - (Number(a.vote_average) || 0));
    const logoPath = logos.find((entry) => entry && entry.file_path)?.file_path || null;
    const meta = {
      tmdbId: details.id || match.id,
      logo: logoPath ? `https://image.tmdb.org/t/p/w500${logoPath}` : null,
      poster: details.poster_path ? `https://image.tmdb.org/t/p/w500${details.poster_path}` : null,
      backdrop: details.backdrop_path ? `https://image.tmdb.org/t/p/w1280${details.backdrop_path}` : null,
      overview: String(details.overview || match.overview || "").trim(),
      rating: votes >= 25 && details.vote_average != null && details.vote_average !== "" && Number.isFinite(Number(details.vote_average)) ? Number(details.vote_average) : null,
      ratingVotes: votes,
      year: Number(String(details.release_date || match.release_date || "").slice(0, 4)) || null,
      runtime: Number(details.runtime) || null,
      genres: (details.genres || []).map((genre) => genre && genre.name).filter(Boolean),
    };
    tmdbCache.set(key, { at: Date.now(), value: meta });
    return meta;
  }

  async function omdbMovieMeta(imdbId) {
    const apiKey = config.integrations.omdbApiKey;
    if (!apiKey || !imdbId) return null;
    const key = String(imdbId);
    const cached = omdbCache.get(key);
    if (cached && Date.now() - cached.at < 12 * 3600000) return cached.value;
    const data = await fetchJson(
      `https://www.omdbapi.com/?i=${encodeURIComponent(key)}&apikey=${encodeURIComponent(apiKey)}`,
      { timeout: 8000 },
    );
    if (!data || data.Response === "False") return null;
    const votes = Number(String(data.imdbVotes || "").replace(/[^0-9]/g, "")) || 0;
    const rating = Number(data.imdbRating);
    const runtime = Number(String(data.Runtime || "").match(/\d+/)?.[0]) || null;
    const meta = {
      poster: data.Poster && data.Poster !== "N/A" ? data.Poster : null,
      overview: data.Plot && data.Plot !== "N/A" ? data.Plot : "",
      rating: votes >= 100 && data.imdbRating != null && data.imdbRating !== "" && Number.isFinite(rating) ? rating : null,
      ratingVotes: votes,
      ageRating: data.Rated && data.Rated !== "N/A" ? data.Rated : null,
      year: Number(String(data.Year || "").slice(0, 4)) || null,
      runtime,
      genres: String(data.Genre || "").split(",").map((genre) => genre.trim()).filter(Boolean),
    };
    omdbCache.set(key, { at: Date.now(), value: meta });
    return meta;
  }

  async function fanartMovieMeta(tmdbId) {
    const apiKey = config.integrations.fanartApiKey;
    if (!apiKey || !tmdbId) return null;
    const key = `movie:${tmdbId}`;
    const cached = fanartCache.get(key);
    if (cached && Date.now() - cached.at < 24 * 3600000) return cached.value;
    const data = await fetchJson(`https://webservice.fanart.tv/v3.2/movies/${encodeURIComponent(tmdbId)}?api_key=${encodeURIComponent(apiKey)}`, { timeout: 7000 });
    const pick = (entries) => (Array.isArray(entries) ? [...entries] : [])
      .filter((entry) => entry && /^https?:\/\//i.test(String(entry.url || "")))
      .sort((a, b) => ((b.lang === "en" ? 2 : !b.lang ? 1 : 0) - (a.lang === "en" ? 2 : !a.lang ? 1 : 0)) || (Number(b.likes) || 0) - (Number(a.likes) || 0))
      .map((entry) => String(entry.url))[0] || null;
    const value = {
      logo: pick(data.hdmovielogo) || pick(data.movielogo),
      banner: pick(data.moviebanner),
      backdrop: pick(data.moviebackground),
      poster: pick(data.movieposter),
    };
    fanartCache.set(key, { at: Date.now(), value });
    return value;
  }

  async function enrichMovieMeta(item) {
    if (!item || !item.imdbId) return item;
    const [tmdbResult, omdbResult] = await Promise.allSettled([
      tmdbMovieMeta(item.imdbId),
      omdbMovieMeta(item.imdbId),
    ]);
    const tmdb = tmdbResult.status === "fulfilled" ? tmdbResult.value : null;
    const omdb = omdbResult.status === "fulfilled" ? omdbResult.value : null;
    const fanart = tmdb && tmdb.tmdbId ? await fanartMovieMeta(tmdb.tmdbId).catch(() => null) : null;
    return {
      ...item,
      tmdbId: (tmdb && tmdb.tmdbId) || item.tmdbId || null,
      logo: (fanart && fanart.logo) || (tmdb && tmdb.logo) || item.logo || null,
      banner: (fanart && fanart.banner) || item.banner || null,
      poster: (tmdb && tmdb.poster) || (fanart && fanart.poster) || (omdb && omdb.poster) || item.poster,
      backdrop: (fanart && fanart.backdrop) || (tmdb && tmdb.backdrop) || item.backdrop,
      rtCriticsScore: item.rtCriticsScore ?? null,
      rtCriticsRating: item.rtCriticsRating || null,
      rtAudienceScore: item.rtAudienceScore ?? null,
      rtAudienceRating: item.rtAudienceRating || null,
      overview: (tmdb && tmdb.overview) || (omdb && omdb.overview) || item.overview,
      rating: (tmdb && tmdb.rating != null ? tmdb.rating : null)
        ?? (omdb && omdb.rating != null ? omdb.rating : null)
        ?? (tmdb || omdb ? null : item.rating),
      ageRating: (omdb && omdb.ageRating) || item.ageRating,
      year: (tmdb && tmdb.year) || (omdb && omdb.year) || item.year,
      runtime: (tmdb && tmdb.runtime) || (omdb && omdb.runtime) || item.runtime,
      genres: (tmdb && tmdb.genres && tmdb.genres.length ? tmdb.genres : null)
        || (omdb && omdb.genres && omdb.genres.length ? omdb.genres : null)
        || item.genres,
    };
  }

  return { ytsFetchJson, ytsItem, ytsList, ytsListPages, ytsRtMeta, tmdbMovieMeta, omdbMovieMeta, fanartMovieMeta, enrichMovieMeta };
}

export { createYtsProvider };
