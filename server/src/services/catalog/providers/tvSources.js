/* SPDX-License-Identifier: GPL-3.0-or-later */
"use strict";

function createTvSources({ fetchJson, fetchText, decodeEntities, magnetFromHash, hashFromMagnet, slugify }) {
  function eztvItem(t) {
    const magnet = t.magnet_url || magnetFromHash(hashFromMagnet(t.magnet_url), t.title);
    const hash = hashFromMagnet(magnet);
    const sizeBytes = t.size_bytes ? `${(Number(t.size_bytes) / 1073741824).toFixed(2)} GB` : "";
    // EZTV no longer reliably hosts per-torrent images; use the API's image_url
    // when it exists, otherwise leave poster null (client shows a title card).
    const poster = t.image_url || null;
    const titleStr = String(t.title || "");
    const qm = titleStr.match(/\b(2160p|1080p|720p|480p|4K)\b/i);
    const quality = qm ? qm[1].toUpperCase() : "";
    return { key: `tv:eztv:${hash || t.id}`, kind: "tv", source: "eztv", sourceId: hash || String(t.id || ""),
      title: t.title || "", year: null, poster,
      overview: "", rating: null, genres: [], magnets: magnet ? [{ label: sizeBytes || "EZTV", magnet, hash, seeds: t.seeds || 0, peers: t.peers || 0, size: sizeBytes, quality, source: "EZTV" }] : [] };
  }
  async function eztvList(params = {}) {
    const domains = ["eztv.re", "eztv.yt", "eztvx.to"];
    let lastErr;
    for (const d of domains) {
      try {
        const qs = new URLSearchParams({ limit: "48", ...params });
        const data = await fetchJson(`https://${d}/api/get-torrents?${qs}`);
        const list = data.torrents || [];
        if (list.length) return list.map(eztvItem);
      } catch (e) { lastErr = e; }
    }
    throw lastErr || new Error("EZTV empty");
  }
  // LimeTorrents: a general-purpose index EZTV/YTS don't cover (e.g. Korean /
  // Asian dramas like "Teach You a Lesson"). Search pages are seed-sorted and
  // every row carries an itorrents.net download link whose URL path is the
  // info hash, so magnets can be built without fetching detail pages.
  function parseLimeRows(html) {
    const out = [];
    const re = /<a href="https?:\/\/itorrents\.net\/torrent\/([A-Fa-f0-9]{40})\.torrent[^"]*"[^>]*><\/a><a href="\/[^"]+-torrent-\d+\.html">([^<]+)<\/a>/g;
    let m;
    const hits = [];
    while ((m = re.exec(String(html || "")))) hits.push(m);
    for (let i = 0; i < hits.length; i++) {
      const hit = hits[i];
      const seg = String(html).slice(hit.index, hits[i + 1] ? hits[i + 1].index : hit.index + 1500);
      const size = (seg.match(/<td class="tdnormal">\s*([^<]*\d(?:\.\d+)?\s*(?:GiB|MiB|KiB|GB|MB)[^<]*?)<\/td>/) || [])[1] || "";
      const category = ((seg.match(/in ([^<]+)<\/a>/) || [])[1] || "").trim();
      const seeds = Number((seg.match(/<td class="tdseed">\s*(\d+)\s*<\/td>/) || [])[1] || 0);
      const peers = Number((seg.match(/<td class="tdleech">\s*(\d+)\s*<\/td>/) || [])[1] || 0);
      const title = decodeEntities(hit[2]).replace(/\s+/g, " ").trim();
      const hash = hit[1].toLowerCase();
      if (!title || !hash) continue;
      out.push({ title, magnet: magnetFromHash(hash, title), hash, seeds, peers, size: String(size).trim(), source: "LimeTorrents", category });
    }
    return out;
  }
  async function limeSearch(query, pages = 1) {
    const slug = String(query || "").toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
    if (!slug) return [];
    const byHash = new Map();
    for (let p = 1; p <= Math.max(1, Number(pages) || 1); p++) {
      try {
        const html = await fetchText(`https://www.limetorrents.fun/search/all/${slug}/seeds/${p}/`, {
          timeout: 20000,
          headers: { "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/126.0 Safari/537.36", Accept: "text/html" },
        });
        for (const rel of parseLimeRows(html)) if (!byHash.has(rel.hash)) byHash.set(rel.hash, rel);
      } catch (_) { break; }
    }
    return [...byHash.values()];
  }
  // Group LimeTorrents movie releases by title+year into catalogue movie
  // items (usually several qualities/uploaders per film).
  function limeMovieItems(releases) {
    const byKey = new Map();
    // Cut a release name at the first quality/codec/group token: everything
    // from there on ("2024 YTS.MX", "DDP5.1 -GalaxyRG") is release junk, not
    // part of the film's title.
    const JUNK_AT = /\b(2160p|1080p|720p|480p|4K|WEB[- ]?DL|WEBRip|BluRay|BDRip|HDRip|BRRip|DVDRip|HDR10\+?|HDR|DV|REMUX|x264|x265|XviD|HEVC|H\.?264|AAC|DTS|TrueHD|DDP\d|DD5|Atmos|TRUEFRENCH|FRENCH|YTS\.?MX|YIFY|GalaxyRG|RARBG|FGT|EXTREME|Proper|REPACK|10bit|10-bit)\b/i;
    for (const rel of releases || []) {
      if (!rel.magnet) continue;
      // Movies rail only: LimeTorrents categories keep ebooks/software/games
      // and TV episodes out of the movie results (the "math" junk flood).
      if (!/movie/i.test(String(rel.category || ""))) continue;
      if (/\bS\d{1,3}E\d{1,4}\b/i.test(rel.title)) continue;
      if (/\bseason\s*\d/i.test(rel.title) && !/\b(movie|film)\b/i.test(rel.title)) continue;
      if (/\b(crack|keygen|portable|EPUB|PDF|\.zip\b|NDS\b|ESPALNDS|100% Working|EXTENDED GRAPHICS)/i.test(rel.title)) continue;
      const yearM = rel.title.match(/\b(19|20)\d{2}\b/);
      const year = yearM ? Number(yearM[0]) : null;
      let base = rel.title;
      const junkM = base.match(JUNK_AT);
      if (junkM) base = base.slice(0, junkM.index);
      if (year) {
        const yIdx = base.search(/\b(19|20)\d{2}\b/);
        if (yIdx > 0) base = base.slice(0, yIdx);
      }
      base = base
        .replace(/[\[\]()]/g, " ")
        .replace(/[.\-_]+/g, " ")
        .replace(/\s+/g, " ")
        .replace(/[\s.\-]+$/, "")
        .trim();
      if (!base || base.length < 2) continue;
      const slug = slugify(base);
      const gk = `${slug}:${year || ""}`;
      if (!byKey.has(gk)) {
        byKey.set(gk, {
          key: `movie:lime:${slug}:${year || "x"}`, kind: "movie", source: "lime", sourceId: `${slug}:${year || ""}`,
          title: year ? `${base} (${year})` : base, year, poster: null, backdrop: null, overview: "",
          rating: null, ageRating: null, imdbId: null, trailerUrl: null, genres: [], magnets: [],
          _slug: slug, _year: year,
        });
      }
      const qm = rel.title.match(/\b(2160p|1080p|720p|480p|4K)\b/i);
      byKey.get(gk).magnets.push({
        label: rel.size || "LimeTorrents", magnet: rel.magnet, hash: rel.hash,
        seeds: rel.seeds || 0, peers: rel.peers || 0, size: rel.size || "",
        quality: qm ? qm[1].toUpperCase() : "", source: "LimeTorrents",
      });
    }
    return [...byKey.values()];
  }

  return { eztvItem, eztvList, parseLimeRows, limeSearch, limeMovieItems };
}

module.exports = { createTvSources };
