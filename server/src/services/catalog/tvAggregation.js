/* SPDX-License-Identifier: GPL-3.0-or-later */
function createTvAggregator({
  parseRelease,
  hashFromMagnet,
  rowToItem,
  cacheItem,
  normalizeStoredRating,
  tvmazeShowMeta,
  findYoutubeTrailer,
  omdbAgeRating,
  tvmazeEpisodeMeta,
}) {
  async function aggregateEztv(db, releases) {
    const shows = new Map();
    for (const r of releases || []) {
      const p = parseRelease(r.title);
      if (!p) continue;
      // EZTV list entries are release items carrying a magnets[] array
      // (usually one magnet per release at a given quality).
      const magnets = Array.isArray(r.magnets) && r.magnets.length ? r.magnets : (r.magnet ? [r] : []);
      if (!shows.has(p.slug)) shows.set(p.slug, { slug: p.slug, showTitle: p.showTitle, episodes: new Map() });
      const show = shows.get(p.slug);
      if (!show.episodes.has(p.code)) {
        show.episodes.set(p.code, {
          season: p.season,
          episode: p.episode,
          code: p.code,
          label: p.code.startsWith("d") ? p.code.slice(1) : p.code.toUpperCase(),
          magnets: [],
        });
      }
      const ep = show.episodes.get(p.code);
      for (const m of magnets) {
        if (!m || !m.magnet) continue;
        const mh = String(m.hash || hashFromMagnet(m.magnet) || "").toLowerCase();
        if (mh && ep.magnets.some((x) => String(x.hash || "").toLowerCase() === mh)) continue;
        ep.magnets.push({
          label: m.label || m.size || p.quality || "Source",
          magnet: m.magnet,
          hash: m.hash || "",
          seeds: m.seeds || 0,
          peers: m.peers || 0,
          size: m.size || "",
          quality: m.quality || p.quality || "",
          source: m.source || "EZTV",
        });
      }
    }
    const showList = [...shows.values()];
    await Promise.all(showList.map(async (show) => {
      let meta = null;
      const row = await db.prepare("SELECT * FROM catalog_cache WHERE key=?").get(`tv:show:${show.slug}`);
      if (row && row.poster) meta = rowToItem(row);
      if (!meta || !(meta.tvmazeId || meta.id) || meta.rating == null || !meta.backdrop || !meta.logo || !meta.banner || !meta.wikidataId) {
        try {
          const fresh = await tvmazeShowMeta(show.showTitle);
          if (fresh) meta = fresh;
        } catch (_) {}
      }
      show.meta = meta || {};
      show.tvmazeId = (meta && (meta.tvmazeId || meta.id)) || null;
      show.poster = meta && meta.poster ? meta.poster : null;
      show.overview = meta && meta.overview ? meta.overview : "";
      show.rating = meta ? normalizeStoredRating(meta.rating) : null;
      show.year = meta && meta.year ? meta.year : null;
      show.genres = meta && meta.genres ? meta.genres : [];
      show.ageRating = (meta && meta.ageRating) || ((meta && meta.genres || []).includes("Adult") ? "18+" : null);
      show.imdbId = (meta && meta.imdbId) || null;
      show.backdrop = (meta && meta.backdrop) || null;
      show.logo = (meta && meta.logo) || null;
      show.banner = (meta && meta.banner) || null;
      show.wikidataId = (meta && meta.wikidataId) || null;
      show.wikidataUrl = (meta && meta.wikidataUrl) || null;
      show.wikipediaUrl = (meta && meta.wikipediaUrl) || null;
      show.countries = (meta && meta.countries) || [];
      show.directors = (meta && meta.directors) || [];
      show.cast = (meta && meta.cast) || [];
      show.trailerUrl = (meta && meta.trailerUrl) || null;
      if (!show.trailerUrl) {
        try { show.trailerUrl = await findYoutubeTrailer(show.showTitle, "tv"); } catch (_) {}
      }
      if (!show.ageRating && show.imdbId) {
        try { show.ageRating = await omdbAgeRating(show.imdbId); } catch (_) {}
      }
    }));
    // Episode stills/titles from TVMaze where available; the UI falls back
    // to a numbered placeholder when a still is missing.
    await Promise.all(showList.map(async (show) => {
      await Promise.all([...show.episodes.values()].map(async (ep) => {
        const row = await db.prepare("SELECT * FROM catalog_cache WHERE key=?").get(`tv:eztv:${show.slug}:${ep.code}`);
        if (row) {
          const item = rowToItem(row);
          if (item.backdrop || item.overview) {
            ep.meta = {
              poster: item.backdrop || null,
              title: (String(item.title || "").split(" — ").slice(1).join(" — ") || null),
              overview: item.overview || "",
            };
            return;
          }
        }
        ep.meta = await tvmazeEpisodeMeta(show.tvmazeId, ep.season, ep.episode);
      }));
    }));
    const out = [];
    for (const show of showList) {
      const eps = [...show.episodes.values()].sort((a, b) => a.season - b.season || a.episode - b.episode || String(a.code).localeCompare(String(b.code)));
      const episodeItems = await Promise.all(eps.map(async (ep) => {
        const magnets = [...ep.magnets].sort((a, b) => (b.seeds || 0) - (a.seeds || 0));
        const epTitle = ep.meta && ep.meta.title ? ep.meta.title : ep.label;
        const title = `${show.showTitle} — ${epTitle}`;
        const still = ep.meta && ep.meta.poster ? ep.meta.poster : null;
        const item = {
          key: `tv:eztv:${show.slug}:${ep.code}`,
          kind: "tv",
          source: "eztv",
          sourceId: `${show.slug}:${ep.code}`,
          title,
          year: show.year,
          poster: still || show.poster,
          overview: (ep.meta && ep.meta.overview) || show.overview,
          rating: show.rating,
          ageRating: show.ageRating || null,
          imdbId: show.imdbId || null,
          trailerUrl: show.trailerUrl || null,
          backdrop: still || null,
          season: ep.season,
          episode: ep.episode,
          genres: show.genres,
          magnets,
          episodes: null,
        };
        await cacheItem(db, item);
        return { ...ep, title, publicId: item.publicId, still };
      }));
      // Merge with any previously discovered episodes for this show so a
      // home-page refresh (latest releases only) does not shrink the
      // episode guide built from earlier searches.
      const mergedEntries = new Map();
      const prev = await db.prepare("SELECT * FROM catalog_cache WHERE key=?").get(`tv:show:${show.slug}`);
      if (prev) {
        const prevItem = rowToItem(prev);
        for (const entry of prevItem.episodeList || []) {
          if (entry && entry.code && entry.publicId) mergedEntries.set(entry.code, entry);
        }
      }
      for (const ep of episodeItems) {
        const entry = { publicId: ep.publicId, season: ep.season, episode: ep.episode, code: ep.code, label: ep.label, title: ep.title, poster: ep.still || null };
        const prevE = mergedEntries.get(ep.code);
        if (prevE && !entry.poster && prevE.poster) entry.poster = prevE.poster;
        mergedEntries.set(ep.code, entry);
      }
      const mergedEpisodes = [...mergedEntries.values()].sort((a, b) => a.season - b.season || a.episode - b.episode || String(a.code).localeCompare(String(b.code)));
      const showItem = {
        key: `tv:show:${show.slug}`,
        kind: "tv",
        source: "show",
        sourceId: show.slug,
        title: show.showTitle,
        year: show.year,
        poster: show.poster,
        overview: show.overview,
        rating: show.rating,
        ageRating: show.ageRating || null,
        imdbId: show.imdbId || null,
        trailerUrl: show.trailerUrl || null,
        backdrop: show.backdrop || null,
        logo: show.logo || null,
        banner: show.banner || null,
        wikidataId: show.wikidataId || null,
        wikidataUrl: show.wikidataUrl || null,
        wikipediaUrl: show.wikipediaUrl || null,
        countries: show.countries || [],
        directors: show.directors || [],
        cast: show.cast || [],
        genres: show.genres,
        episodes: mergedEpisodes.length,
        magnets: [],
        episodeList: mergedEpisodes,
        network: show.meta && show.meta.network ? show.meta.network : null,
        showStatus: show.meta && show.meta.status ? show.meta.status : null,
        tvmazeId: show.tvmazeId || null,
      };
      await cacheItem(db, showItem);
      out.push(showItem);
    }
    return out;
  }

  return { aggregateEztv };
}

export { createTvAggregator };
