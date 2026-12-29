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
              summary: enriched.overview || data.data.movie.summary,
              rating: enriched.rating ?? data.data.movie.rating,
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
      magnets,
    };
  }

  async function ytsList(params) {
    const query = new URLSearchParams({
      limit: "48",
      sort_by: "download_count",
      with_rt_ratings: "false",
      ...params,
    });
    const data = await ytsFetchJson(`/list_movies.json?${query}`);
    if (data.status && data.status !== "ok" && !data.data) throw new Error("YTS status " + data.status);
    return ((data.data && data.data.movies) || []).map(ytsItem);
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
      `https://api.themoviedb.org/3/movie/${encodeURIComponent(match.id)}?api_key=${encodeURIComponent(apiKey)}`,
      { timeout: 8000 },
    );
    const votes = Number(details.vote_count || match.vote_count || 0);
    const meta = {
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

  async function enrichMovieMeta(item) {
    if (!item || !item.imdbId) return item;
    const [tmdbResult, omdbResult] = await Promise.allSettled([
      tmdbMovieMeta(item.imdbId),
      omdbMovieMeta(item.imdbId),
    ]);
    const tmdb = tmdbResult.status === "fulfilled" ? tmdbResult.value : null;
    const omdb = omdbResult.status === "fulfilled" ? omdbResult.value : null;
    return {
      ...item,
      poster: (tmdb && tmdb.poster) || (omdb && omdb.poster) || item.poster,
      backdrop: (tmdb && tmdb.backdrop) || item.backdrop,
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

  return { ytsFetchJson, ytsItem, ytsList, ytsListPages, tmdbMovieMeta, omdbMovieMeta, enrichMovieMeta };
}

export { createYtsProvider };
