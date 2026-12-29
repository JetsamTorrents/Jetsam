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

  const tmdbTvCache = new Map();
  const fanartCache = new Map();
  const tvmazeShowCache = new Map();

  const cinemetaCache = new Map();
  async function cinemetaMeta(kind, imdbId) {
    const id = String(imdbId || "").trim();
    const type = kind === "tv" || kind === "series" ? "series" : "movie";
    if (!/^tt\d{7,10}$/i.test(id)) return null;
    const key = `${type}:${id}`;
    const cached = cinemetaCache.get(key);
    if (cached && Date.now() - cached.at < 12 * 3600000) return cached.value;
    try {
      const response = await fetchJson(`https://v3-cinemeta.strem.io/meta/${type}/${encodeURIComponent(id)}.json`, { timeout: 7000 });
      const data = response && response.meta;
      if (!data) return null;
      const runtimeText = String(data.runtime || "");
      const hours = Number((runtimeText.match(/(\d+)\s*h(?:ours?)?/i) || [])[1]) || 0;
      const minutes = Number((runtimeText.match(/(\d+)\s*min/i) || [])[1]) || 0;
      const runtime = hours ? hours * 60 + minutes : minutes || Number(runtimeText.match(/^\s*(\d+)\s*$/)?.[1]) || null;
      const meta = {
        poster: data.poster || null,
        backdrop: data.background || null,
        logo: data.logo || null,
        overview: String(data.description || data.overview || "").trim(),
        rating: data.imdbRating != null && Number.isFinite(Number(data.imdbRating)) ? Number(data.imdbRating) : null,
        year: Number(String(data.releaseInfo || data.year || "").match(/\d{4}/)?.[0]) || null,
        genres: Array.isArray(data.genres) ? data.genres.filter((value) => typeof value === "string" && value.trim()) : [],
        runtime,
        imdbId: id,
      };
      cinemetaCache.set(key, { at: Date.now(), value: meta });
      return meta;
    } catch (_) {
      return null;
    }
  }


  // IMDb's public suggestion endpoint is undocumented. Treat it as a best-effort
  // title resolver only: exact normalized title + compatible media type/year.
  const imdbSuggestionCache = new Map();
  async function imdbSuggestionMeta(titleOrId, year, kind = "movie") {
    const clean = String(titleOrId || "").trim();
    if (!clean) return null;
    const isId = /^tt\d{7,10}$/i.test(clean);
    const cacheKey = kind + ":" + normalizeName(clean) + ":" + (year || "");
    const cached = imdbSuggestionCache.get(cacheKey);
    if (cached && Date.now() - cached.at < (cached.value ? 12 : 2) * 3600000) return cached.value;
    const bucket = isId ? "t" : ((clean.match(/[a-z0-9]/i) || ["x"])[0].toLowerCase());
    try {
      const response = await fetchJson(
        "https://v2.sg.media-imdb.com/suggestion/" + bucket + "/" + encodeURIComponent(clean) + ".json",
        { timeout: 7000 },
      );
      const allowed = kind === "tv"
        ? new Set(["tvSeries", "tvMiniSeries", "tvMovie"])
        : new Set(["movie", "tvMovie"]);
      const target = normalizeName(clean);
      const candidates = (Array.isArray(response && response.d) ? response.d : [])
        .filter((entry) => entry && /^tt\d{7,10}$/i.test(String(entry.id || "")) && allowed.has(entry.qid))
        .map((entry) => {
          const entryId = String(entry.id || "").toLowerCase();
          const name = normalizeName(entry.l || "");
          let score = isId
            ? (entryId === clean.toLowerCase() ? 100 : 0)
            : (name === target ? 100 : 0);
          const candidateYear = Number(entry.y) || null;
          if (year && candidateYear) {
            const difference = Math.abs(Number(year) - candidateYear);
            if (difference > 2) score = 0;
            else if (difference === 1) score -= 5;
          }
          return { entry, score, candidateYear };
        })
        .sort((a, b) => b.score - a.score);
      const best = candidates[0];
      if (!best || best.score < 90) {
        imdbSuggestionCache.set(cacheKey, { at: Date.now(), value: null });
        return null;
      }
      const meta = {
        imdbId: String(best.entry.id),
        poster: best.entry.i && /^https:\/\//i.test(String(best.entry.i.imageUrl || "")) ? best.entry.i.imageUrl : null,
        year: best.candidateYear,
        cast: String(best.entry.s || "").split(/,\s*/).map((value) => value.trim()).filter(Boolean),
        imdbType: best.entry.qid || null,
      };
      imdbSuggestionCache.set(cacheKey, { at: Date.now(), value: meta });
      return meta;
    } catch (_) {
      imdbSuggestionCache.set(cacheKey, { at: Date.now(), value: null });
      return null;
    }
  }

  // MediaWiki's public Action API supplies an exact-title summary, page image,
  // canonical article URL and the linked Wikidata entity without an API key.
  const wikipediaCache = new Map();
  async function wikipediaMeta(title, year) {
    const clean = String(title || "").trim();
    if (!clean) return null;
    const key = normalizeName(clean) + ":" + (year || "");
    const cached = wikipediaCache.get(key);
    if (cached && Date.now() - cached.at < (cached.value ? 24 : 3) * 3600000) return cached.value;
    try {
      const params = new URLSearchParams({
        action: "query",
        generator: "search",
        gsrsearch: clean,
        gsrnamespace: "0",
        gsrlimit: "8",
        prop: "pageimages|pageprops|extracts|info",
        piprop: "original|thumbnail",
        pithumbsize: "1280",
        exintro: "1",
        explaintext: "1",
        inprop: "url",
        format: "json",
        formatversion: "2",
      });
      const response = await fetchJson("https://en.wikipedia.org/w/api.php?" + params, { timeout: 7000 });
      const pages = Array.isArray(response && response.query && response.query.pages)
        ? response.query.pages : Object.values((response && response.query && response.query.pages) || {});
      const target = normalizeName(clean);
      const matches = pages.map((page) => {
        const titleWithoutDisambiguator = String(page.title || "").replace(/\s+\([^)]*\)\s*$/, "");
        const exact = normalizeName(titleWithoutDisambiguator) === target;
        const pageYear = Number((String(page.title || "").match(/\b(19|20)\d{2}\b/) || [])[0]) || null;
        if (year && pageYear && Math.abs(Number(year) - pageYear) > 1) return null;
        return exact ? { page, pageYear } : null;
      }).filter(Boolean);
      const best = matches[0];
      if (!best) {
        wikipediaCache.set(key, { at: Date.now(), value: null });
        return null;
      }
      const page = best.page;
      const image = page.original || page.thumbnail || null;
      const imageUrl = image && /^https:\/\//i.test(String(image.source || "")) ? image.source : null;
      const ratio = image && Number(image.width) > 0 && Number(image.height) > 0
        ? Number(image.width) / Number(image.height) : 0;
      const meta = {
        overview: stripHtml(page.extract).slice(0, 6000),
        poster: imageUrl && ratio > 0 && ratio < 1.15 ? imageUrl : null,
        backdrop: imageUrl && ratio >= 1.15 ? imageUrl : null,
        wikipediaUrl: /^https:\/\//i.test(String(page.fullurl || "")) ? page.fullurl : null,
        wikidataId: page.pageprops && /^Q\d+$/.test(String(page.pageprops.wikibase_item || ""))
          ? page.pageprops.wikibase_item : null,
        year: best.pageYear,
      };
      wikipediaCache.set(key, { at: Date.now(), value: meta });
      return meta;
    } catch (_) {
      wikipediaCache.set(key, { at: Date.now(), value: null });
      return null;
    }
  }

  // Wikidata is a keyless structured-data fallback keyed by the IMDb external ID.
  // Keep the query narrow and cache both hits and misses to avoid hammering WDQS.
  const wikidataCache = new Map();
  async function wikidataMeta(imdbId) {
    const id = String(imdbId || "").trim();
    if (!/^tt\d{7,10}$/i.test(id)) return null;
    const cached = wikidataCache.get(id);
    if (cached && Date.now() - cached.at < (cached.value ? 24 : 6) * 3600000) return cached.value;
    const query = [
      "SELECT ?item ?itemLabel ?itemDescription ?image ?logo ?banner ?publicationDate ?duration ?genreLabel ?countryLabel ?directorLabel WHERE {",
      '?item wdt:P345 "' + id + '".',
      "OPTIONAL { ?item wdt:P18 ?image. }",
      "OPTIONAL { ?item wdt:P154 ?logo. }",
      "OPTIONAL { ?item wdt:P948 ?banner. }",
      "OPTIONAL { ?item wdt:P577 ?publicationDate. }",
      "OPTIONAL { ?item wdt:P2047 ?duration. }",
      "OPTIONAL { ?item wdt:P136 ?genre. }",
      "OPTIONAL { ?item wdt:P495 ?country. }",
      "OPTIONAL { ?item wdt:P57 ?director. }",
      'SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }',
      "} LIMIT 8",
    ].join(" ");
    const params = new URLSearchParams({ query, format: "json" });
    try {
      const response = await fetchJson("https://query-next.wikidata.org/sparql?" + params, {
        timeout: 9000,
        headers: { Accept: "application/sparql-results+json" },
      });
      const rows = response && response.results && Array.isArray(response.results.bindings)
        ? response.results.bindings : [];
      if (!rows.length) {
        wikidataCache.set(id, { at: Date.now(), value: null });
        return null;
      }
      const first = rows[0];
      const values = (field) => [...new Set(rows.map((row) => row[field] && row[field].value).filter(Boolean))];
      const secureUrl = (field) => {
        const value = first[field] && String(first[field].value || "");
        return /^https?:\/\//i.test(value) ? value.replace(/^http:/i, "https:") : null;
      };
      const entityUrl = String(first.item && first.item.value || "");
      const entityId = entityUrl.match(/\bQ\d+$/)?.[0] || null;
      const publication = first.publicationDate && first.publicationDate.value || "";
      const duration = first.duration && first.duration.value || "";
      const meta = {
        wikidataId: entityId,
        wikidataUrl: entityId ? "https://www.wikidata.org/wiki/" + entityId : null,
        description: String(first.itemDescription && first.itemDescription.value || "").trim(),
        poster: secureUrl("image"),
        logo: secureUrl("logo"),
        banner: secureUrl("banner"),
        year: Number(String(publication).match(/\d{4}/)?.[0]) || null,
        runtime: Number(String(duration).replace(/^\+/, "")) || null,
        genres: values("genreLabel"),
        countries: values("countryLabel"),
        directors: values("directorLabel"),
      };
      wikidataCache.set(id, { at: Date.now(), value: meta });
      return meta;
    } catch (_) {
      wikidataCache.set(id, { at: Date.now(), value: null });
      return null;
    }
  }

  async function enrichPublicMetadata(item, kind = "movie") {
    if (!item || !String(item.title || "").trim()) return false;
    let changed = false;
    const assign = (field, value) => {
      if (value == null || value === "") return;
      const missing = item[field] == null || item[field] === ""
        || (Array.isArray(item[field]) && item[field].length === 0);
      if (missing) {
        item[field] = value;
        changed = true;
      }
    };

    let imdb = null;
    if (!item.imdbId || !item.poster) {
      imdb = await imdbSuggestionMeta(item.imdbId || item.title, item.year, kind).catch(() => null);
      if (imdb) {
        assign("imdbId", imdb.imdbId);
        assign("poster", imdb.poster);
        assign("year", imdb.year);
        assign("cast", imdb.cast);
      }
    }

    const imdbId = String(item.imdbId || (imdb && imdb.imdbId) || "");
    const needCinemeta = !item.poster || !item.backdrop || !item.logo || !item.overview
      || item.rating == null || !item.year || !item.runtime || !(item.genres && item.genres.length);
    const needWikidata = Boolean(imdbId) && (!item.wikidataId || !item.logo || !item.banner
      || !item.runtime || !(item.genres && item.genres.length) || !(item.countries && item.countries.length)
      || !(item.directors && item.directors.length));
    const needWikipedia = !item.overview || !item.poster || !item.backdrop;
    const results = await Promise.allSettled([
      imdbId && needCinemeta ? cinemetaMeta(kind, imdbId) : Promise.resolve(null),
      imdbId && needWikidata ? wikidataMeta(imdbId) : Promise.resolve(null),
      needWikipedia ? wikipediaMeta(item.title, item.year) : Promise.resolve(null),
    ]);
    const cinemeta = results[0].status === "fulfilled" ? results[0].value : null;
    const wikidata = results[1].status === "fulfilled" ? results[1].value : null;
    const wikipedia = results[2].status === "fulfilled" ? results[2].value : null;

    if (cinemeta) {
      for (const field of ["poster", "backdrop", "logo", "overview", "rating", "year", "runtime", "genres", "imdbId"]) {
        assign(field, cinemeta[field]);
      }
    }
    if (wikidata) {
      for (const field of ["wikidataId", "wikidataUrl", "description", "poster", "logo", "banner", "year", "runtime", "genres", "countries", "directors"]) {
        assign(field, wikidata[field]);
      }
      if (!item.overview && wikidata.description) assign("overview", wikidata.description);
    }
    if (wikipedia) {
      for (const field of ["overview", "poster", "backdrop", "wikipediaUrl", "wikidataId", "year"]) {
        assign(field, wikipedia[field]);
      }
    }
    if (kind === "movie" && config.integrations.tmdbApiKey && (!item.poster || !item.backdrop || !item.overview)) {
      const tmdb = await tmdbMovieMeta(item.title, item.year).catch(() => null);
      if (tmdb) {
        for (const field of ["tmdbId", "imdbId", "poster", "backdrop", "overview", "rating", "year", "runtime", "genres"]) {
          assign(field, tmdb[field]);
        }
      }
    }
    return changed;
  }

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
      rating: Number.isFinite(Number(details.vote_average)) && Number(details.vote_count) >= 10 ? Number(details.vote_average) : null,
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
      rating: Number.isFinite(Number(details.vote_average)) && Number(details.vote_count) >= 10 ? Number(details.vote_average) : null,
      year: Number(String(details.first_air_date || best.show.first_air_date || "").slice(0, 4)) || null,
      genres: (details.genres || []).map((genre) => genre && genre.name).filter(Boolean),
    };
    tmdbTvCache.set(cacheKey, { at: Date.now(), value: meta });
    return meta;
  }

  function bestFanartImage(entries) {
    return (Array.isArray(entries) ? [...entries] : [])
      .filter((entry) => entry && /^https?:\/\//i.test(String(entry.url || "")))
      .sort((a, b) => ((b.lang === "en" ? 2 : !b.lang ? 1 : 0) - (a.lang === "en" ? 2 : !a.lang ? 1 : 0)) || (Number(b.likes) || 0) - (Number(a.likes) || 0))
      .map((entry) => String(entry.url))[0] || null;
  }

  async function fanartTvArtwork(tvdbId) {
    const apiKey = config.integrations.fanartApiKey;
    if (!apiKey || !tvdbId) return null;
    const key = `tv:${tvdbId}`;
    const cached = fanartCache.get(key);
    if (cached && Date.now() - cached.at < 24 * 3600000) return cached.value;
    const data = await fetchJson(`https://webservice.fanart.tv/v3.2/tv/${encodeURIComponent(tvdbId)}?api_key=${encodeURIComponent(apiKey)}`, { timeout: 7000 });
    const value = {
      logo: bestFanartImage(data.hdtvlogo) || bestFanartImage(data.clearlogo),
      banner: bestFanartImage(data.tvbanner),
      backdrop: bestFanartImage(data.showbackground),
      poster: bestFanartImage(data.tvposter),
    };
    fanartCache.set(key, { at: Date.now(), value });
    return value;
  }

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

  return { tvmazeShowMeta, tmdbTvMeta, fanartTvArtwork, cinemetaMeta, imdbSuggestionMeta, wikipediaMeta, wikidataMeta, enrichPublicMetadata, findYoutubeTrailer, tvmazeEpisodeMeta, enrichAnimeAgeRating, omdbAgeRating, jikanAnimeMeta, kitsuAnimeMeta };
}

export { createMetadataProviders };
