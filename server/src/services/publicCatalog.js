/* SPDX-License-Identifier: GPL-3.0-or-later */
function createPublicCatalogService({ db, catalog }) {
  function normalizeRating(r) {
    const n = Number(r);
    if (!Number.isFinite(n) || n <= 0) return null;
    // Legacy TV rows stored TVMaze's 0-10 score divided by 10. Values <=1 in
    // the public API are that legacy scale; real catalogue ratings are 0-10.
    const v = n <= 1 ? n * 10 : n;
    return Math.round(v * 10) / 10;
  }
  function normalizeAgeRating(age, kind) {
    let s = String(age || "").trim();
    if (!s || /^(not rated|unrated|n\/a|none)$/i.test(s)) return null;
    // Some movie sources return TV ratings in the certificate field. Map
    // those to the closest film classification instead of showing TV-14 etc.
    // on a movie card.
    if (kind === "movie" && /^tv-/i.test(s)) {
      const map = { "TV-Y": "G", "TV-Y7": "PG", "TV-PG": "PG", "TV-14": "PG-13", "TV-MA": "R" };
      s = map[s.toUpperCase()] || s;
    }
    return s.length <= 12 ? s : null;
  }
  function cleanTitle(title) {
    const t = String(title || "").trim();
    // Some upstream TV rails append their own brand to release-style titles.
    // Keep the display title clean; internal catalog rows are unchanged.
    return t.replace(/\s*\[?(?:eztvx\.to|eztv|yts(?:\.(?:am|pw|ag|gg|lt|rs))?|nyaa(?:\.si)?)\]?\s*$/i, "").trim() || t;
  }
  function cleanMagnet(magnet, title) {
    // Kept for internal builds of display strings only. No route sends a magnet
    // to the client any more.
    const m = String(magnet || "");
    if (!m.startsWith("magnet:?")) return m;
    const parts = m.slice("magnet:?".length).split("&").filter((p) => p && !p.startsWith("dn="));
    parts.push(`dn=${encodeURIComponent(cleanTitle(title) || "Jetsam")}`);
    return `magnet:?${parts.join("&")}`;
  }
  function publicItem(item, includeMagnets = true) {
    if (!item) return item;
    const publicId = item.publicId || null;
    const title = cleanTitle(item.title || "");
    return {
      publicId,
      kind: item.kind || null,
      title,
      year: item.year || null,
      poster: publicId && item.poster ? `/api/image?id=${encodeURIComponent(publicId)}` : null,
      backdrop: publicId && item.backdrop ? `/api/image?id=${encodeURIComponent(publicId)}&type=backdrop` : null,
      logo: publicId && item.logo ? `/api/image?id=${encodeURIComponent(publicId)}&type=logo` : null,
      banner: publicId && item.banner ? `/api/image?id=${encodeURIComponent(publicId)}&type=banner` : null,
      ageRating: normalizeAgeRating(item.ageRating, item.kind),
      format: item.format || null,
      imdbId: /^tt\d{7,10}$/i.test(String(item.imdbId || "")) ? String(item.imdbId) : null,
      wikidataId: /^Q\d+$/.test(String(item.wikidataId || "")) ? String(item.wikidataId) : null,
      wikidataUrl: /^https:\/\/www\.wikidata\.org\/wiki\/Q\d+$/.test(String(item.wikidataUrl || "")) ? String(item.wikidataUrl) : null,
      wikipediaUrl: /^https:\/\/en\.wikipedia\.org\/wiki\//.test(String(item.wikipediaUrl || "")) ? String(item.wikipediaUrl) : null,
      trailerUrl: /^https:\/\/(www\.)?youtube\.com\/watch\?v=[A-Za-z0-9_-]{6,20}$/.test(String(item.trailerUrl || "")) ? String(item.trailerUrl) : null,
      season: Number.isFinite(Number(item.season)) && item.season !== null && item.season !== undefined ? Math.floor(Number(item.season)) : null,
      episode: Number.isFinite(Number(item.episode)) && item.episode !== null && item.episode !== undefined ? Math.floor(Number(item.episode)) : null,
      overview: item.overview || "",
      rating: normalizeRating(item.rating),
      rtCriticsScore: Number.isFinite(Number(item.rtCriticsScore)) && item.rtCriticsScore !== null && item.rtCriticsScore !== undefined ? Math.max(0, Math.min(100, Math.round(Number(item.rtCriticsScore)))) : null,
      rtCriticsRating: item.rtCriticsRating || null,
      rtAudienceScore: Number.isFinite(Number(item.rtAudienceScore)) && item.rtAudienceScore !== null && item.rtAudienceScore !== undefined ? Math.max(0, Math.min(100, Math.round(Number(item.rtAudienceScore)))) : null,
      rtAudienceRating: item.rtAudienceRating || null,
      genres: item.genres || [],
      countries: Array.isArray(item.countries) ? item.countries : [],
      directors: Array.isArray(item.directors) ? item.directors : [],
      cast: Array.isArray(item.cast) ? item.cast : [],
      runtime: item.runtime ?? null,
      duration: item.duration ?? null,
      episodes: item.episodes || null,
      seasonsCount: item.seasonsCount && Number(item.seasonsCount) > 1 ? Math.floor(Number(item.seasonsCount)) : null,
      episodeList: (item.episodeList || [])
        .map((ep) => ({
          publicId: ep.publicId || null,
          season: ep.season ?? null,
          episode: ep.episode ?? null,
          special: ep.episode == null,
          fileEpisode: ep.fileEpisode != null && Number.isFinite(Number(ep.fileEpisode)) ? Math.floor(Number(ep.fileEpisode)) : null,
          code: ep.code || null,
          label: ep.label || ep.code || null,
          title: cleanTitle(ep.title || ""),
          poster: ep.publicId && ep.poster ? `/api/image?id=${encodeURIComponent(ep.publicId)}` : null,
        }))
        .filter((ep) => ep.publicId),
      nextEpisode: item.nextEpisode && item.nextEpisode.publicId ? {
        publicId: item.nextEpisode.publicId,
        season: item.nextEpisode.season ?? null,
        episode: item.nextEpisode.episode ?? null,
        fileEpisode: item.nextEpisode.fileEpisode != null && Number.isFinite(Number(item.nextEpisode.fileEpisode)) ? Math.floor(Number(item.nextEpisode.fileEpisode)) : null,
        label: item.nextEpisode.label || null,
        title: cleanTitle(item.nextEpisode.title || ""),
      } : null,
      rangeFrom: item.rangeFrom != null && Number.isFinite(Number(item.rangeFrom)) ? Math.floor(Number(item.rangeFrom)) : null,
      rangeTo: item.rangeTo != null && Number.isFinite(Number(item.rangeTo)) ? Math.floor(Number(item.rangeTo)) : null,
      // Stable source fingerprints only. Release quality, sizes, seed counts,
      // provider internals and magnet links never cross the public API.
      sources: (item.magnets || [])
        .filter((m) => m && /^magnet:\?/i.test(String(m.magnet || "")))
        .sort((a, b) => (Number(b.seeds) || 0) - (Number(a.seeds) || 0))
        .map((m, index) => catalog.sourceEntry(m, index)),
    };
  }
  async function resolvePublicItemKey(value) {
    const v = String(value || "").trim();
    if (!v) return "";
    if (v.includes(":")) {
      try {
        const row = await db.prepare("SELECT public_id FROM catalog_cache WHERE key=?").get(v);
        if (row && row.public_id) return row.public_id;
      } catch (_) {}
    }
    return v;
  }
  function publicItems(list, includeMagnets = false) { return (list || []).map((i) => publicItem(i, includeMagnets)); }
  
  const HOME_GENRES = ["Action", "Adventure", "Sci-Fi", "Drama", "Comedy", "Thriller", "Horror", "Animation", "Crime", "Fantasy"];
  function normalizeHomeGenre(value) {
    const key = String(value || "").trim().toLowerCase().replace(/[._-]+/g, " ").replace(/\s+/g, " ");
    const aliases = { "sci fi": "Sci-Fi", "science fiction": "Sci-Fi", scifi: "Sci-Fi" };
    return aliases[key] || HOME_GENRES.find((genre) => genre.toLowerCase() === key) || "";
  }
  function buildHomeGenreRows(items, excludeItems = []) {
    const source = Array.isArray(items) ? items : [];
    const identity = (item) => String(item && (item.publicId || item.key || item.title) || "");
    const used = new Set((Array.isArray(excludeItems) ? excludeItems : []).map(identity).filter(Boolean));
    const rows = [];
    const addRow = (title, genre, more, candidates, limit) => {
      const selected = [];
      for (const item of candidates) {
        const id = identity(item);
        if (!id || used.has(id)) continue;
        used.add(id);
        selected.push(item);
        if (selected.length >= limit) break;
      }
      if (selected.length >= 4) rows.push({ title, genre: genre || null, more, items: selected });
    };

    const rated = source.filter((item) => Number.isFinite(Number(item.rating)) && Number(item.rating) >= 7.5)
      .sort((a, b) => (Number(b.rating) - Number(a.rating)) || (Number(b.year) - Number(a.year)));
    addRow("Top Rated", null, "/browse/movie?sort=rating", rated, 12);
    addRow("Recently Added", null, "/browse/movie?sort=updated", source, 12);

    for (const genre of HOME_GENRES) {
      const matches = source.filter((item) => Array.isArray(item.genres)
        && item.genres.some((value) => normalizeHomeGenre(value) === genre));
      addRow(genre, genre, `/browse/movie?genre=${encodeURIComponent(genre)}`, matches, 16);
    }
    return rows;
  }
  
  
  return {
    normalizeRating,
    normalizeAgeRating,
    cleanTitle,
    cleanMagnet,
    publicItem,
    resolvePublicItemKey,
    publicItems,
    normalizeHomeGenre,
    buildHomeGenreRows,
  };
}

export { createPublicCatalogService };
