/* SPDX-License-Identifier: GPL-3.0-or-later */
"use strict";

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

  return { ytsFetchJson, ytsItem, ytsList, ytsListPages };
}

module.exports = { createYtsProvider };
