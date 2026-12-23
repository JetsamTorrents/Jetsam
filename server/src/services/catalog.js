/* SPDX-License-Identifier: GPL-3.0-or-later */
const crypto = require("crypto");
const config = require("../config");
const UA = "Jetsam/1.0 (+" + config.publicUrl + ")";
const TRACKERS = [
  "udp://tracker.opentrackr.org:1337/announce",
  "udp://open.stealth.si:80/announce",
  "udp://tracker.torrent.eu.org:451/announce",
  "udp://tracker.dler.org:6969/announce",
  "udp://public.popcornvec.org:6969/announce",
  "udp://open.demonii.com:1337/announce",
  "udp://exodus.desync.com:6969/announce",
  "udp://tracker.openbittorrent.com:80/announce",
  "udp://tracker.leechers-paradise.org:6969/announce",
  "udp://p4p.arenabg.com:1337/announce",
  "udp://tracker.acgnx.se/announce",
];

async function fetchText(url, opts = {}) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), opts.timeout || 15000);
  try {
    const r = await fetch(url, {
      signal: ctrl.signal,
      headers: { "User-Agent": UA, Accept: "application/json,application/xml,text/xml,text/html,*/*", ...(opts.headers || {}) },
      method: opts.method || "GET",
      body: opts.body,
    });
    const text = await r.text();
    if (!r.ok) throw new Error(`HTTP ${r.status} ${url.slice(0, 80)}`);
    return text;
  } finally { clearTimeout(t); }
}
async function fetchJson(url, opts = {}) {
  const text = await fetchText(url, opts);
  return JSON.parse(text);
}
// YTS base host rotates frequently (ISP blocks / takedowns). The API base is
// configurable via YTS_BASE_HOST, with an ordered fallback list. Selection is
// sticky: once a host answers, it is remembered and tried first next time; if
// it fails, we fall through to the rest.
const YTS_FALLBACKS = [
  ...(config.integrations.ytsBaseHost ? [config.integrations.ytsBaseHost] : []),
  "movies-api.accel.li",
  "yts.pw",
  "yts.am", "yts.ag", "yts.gg", "yts.lt",
  "yts.rs",
];
const YTS_HOSTS = [...new Set(YTS_FALLBACKS.map((s) => String(s).trim()).filter(Boolean))];
let ytsGoodHost = null;
async function ytsFetchJson(path) {
  const order = ytsGoodHost ? [ytsGoodHost, ...YTS_HOSTS.filter((h) => h !== ytsGoodHost)] : YTS_HOSTS;
  let lastErr;
  for (const host of order) {
    try {
      const data = await fetchJson(`https://${host}/api/v2${path}`);
      // Accept either legacy shape (data.movies) or the new Mongo shape.
      // Detail responses carry data.movie instead of data.movies.
      if (data && data.data && (Array.isArray(data.data.movies) || data.data.movie)) {
        ytsGoodHost = host;
        return data;
      }
      throw new Error(`unexpected YTS shape from ${host}`);
    } catch (e) { lastErr = e; }
  }
  ytsGoodHost = null;
  throw lastErr || new Error("all YTS hosts failed");
}
function magnetFromHash(hash, title) {
  if (!hash) return null;
  const dn = title ? `&dn=${encodeURIComponent(title)}` : "";
  const tr = TRACKERS.map((x) => `&tr=${encodeURIComponent(x)}`).join("");
  return `magnet:?xt=urn:btih:${String(hash).toLowerCase()}${dn}${tr}`;
}
function hashFromMagnet(m) {
  const mm = String(m || "").match(/btih:([a-zA-Z0-9]+)/);
  return mm ? decodeURIComponent(mm[1]) : "";
}
function decodeEntities(s) {
  return String(s || "")
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<[^>]+>/g, "").trim();
}
async function mintPublicId(db) {
  let pid = "";
  do { pid = crypto.randomBytes(18).toString("base64url"); } while (await db.prepare("SELECT 1 FROM catalog_cache WHERE public_id=?").get(pid));
  return pid;
}
async function cacheItem(db, item) {
  if (!item || !item.key) return;
  try {
    const existing = await db.prepare("SELECT public_id FROM catalog_cache WHERE key=?").get(item.key);
    if (existing && existing.public_id) item.publicId = existing.public_id;
    else if (!item.publicId) item.publicId = await mintPublicId(db);
    await db.prepare(`INSERT INTO catalog_cache(key,public_id,kind,source,source_id,title,year,poster,overview,rating,genres,meta,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(key) DO UPDATE SET public_id=excluded.public_id,title=excluded.title,year=excluded.year,poster=excluded.poster,
      overview=excluded.overview,rating=excluded.rating,genres=excluded.genres,meta=excluded.meta,updated_at=excluded.updated_at`)
      .run(
      item.key,
      item.publicId,
      item.kind,
      item.source,
      String(item.sourceId),
      item.title,
      item.year || null,
      item.poster || null,
      item.overview || "",
      item.rating ?? null,
      JSON.stringify(item.genres || []),
      JSON.stringify({ magnets: item.magnets || [], episodes: item.episodes || null, format: item.format || null, runtime: item.runtime ?? null, duration: item.duration ?? null, episodeList: item.episodeList || [], network: item.network || null, showStatus: item.showStatus || null, tvmazeId: item.tvmazeId || null, ageRating: item.ageRating || null, imdbId: item.imdbId || null, trailerUrl: item.trailerUrl || null, backdrop: item.backdrop || null, season: item.season ?? null, episode: item.episode ?? null, rangeFrom: item.rangeFrom ?? null, rangeTo: item.rangeTo ?? null, idMal: item.idMal || null, altTitles: item.altTitles || [] }),
      Date.now()
    );
  } catch (_) {
    try {
      const row = await db.prepare("SELECT public_id FROM catalog_cache WHERE key=?").get(item.key);
      if (row && row.public_id) item.publicId = row.public_id;
    } catch (_) {}
  }
}
function rowToItem(row) {
  if (!row) return null;
  let genres = [], meta = {};
  try { genres = JSON.parse(row.genres || "[]"); } catch (_) {}
  try { meta = JSON.parse(row.meta || "{}"); } catch (_) {}
  return { key: row.key, publicId: row.public_id || null, kind: row.kind, source: row.source, sourceId: row.source_id, title: row.title,
    year: row.year, poster: row.poster, overview: row.overview, rating: row.rating, genres,
    magnets: meta.magnets || [], episodes: meta.episodes || null, format: meta.format || null, runtime: meta.runtime ?? null, duration: meta.duration ?? null,
    // Legacy cached lists used 9999 as the specials sort key; normalize on
    // read so no client ever sees it.
    episodeList: (meta.episodeList || []).map((e) => (e && Number(e.episode) >= 9999 ? { ...e, episode: null } : e)), network: meta.network || null, showStatus: meta.showStatus || null, tvmazeId: meta.tvmazeId || null,
    ageRating: meta.ageRating || null, imdbId: meta.imdbId || null, trailerUrl: meta.trailerUrl || null, backdrop: meta.backdrop || null, season: meta.season ?? null, episode: meta.episode ?? null, rangeFrom: meta.rangeFrom ?? null, rangeTo: meta.rangeTo ?? null, idMal: meta.idMal || null, altTitles: meta.altTitles || [], updatedAt: row.updated_at || null };
}
async function cachedByKind(db, kind, limit = 48) {
  if (kind === "tv") {
    const shows = await db.prepare("SELECT * FROM catalog_cache WHERE kind=? AND source='show' ORDER BY updated_at DESC LIMIT ?").all(kind, limit);
    if (shows.length) return shows.map(rowToItem).filter(Boolean);
  }
  if (kind === "anime") {
    // AniList rows are real titles with artwork. Nyaa rows are raw release
    // names ("[SubsPlease] Show - 02 (1080p) [ABC].mkv") and must never fill a
    // rail: they render as unreadable text cards with no poster. Episode rows
    // (source anilist-ep) are likewise excluded — only whole titles belong.
    const anilist = await db.prepare("SELECT * FROM catalog_cache WHERE kind=? AND source='anilist' ORDER BY updated_at DESC LIMIT ?").all(kind, limit);
    if (anilist.length) return anilist.map(rowToItem).filter(Boolean);
    const grouped = await db.prepare("SELECT * FROM catalog_cache WHERE kind=? AND source='nyaa-show' ORDER BY updated_at DESC LIMIT ?").all(kind, limit);
    if (grouped.length) return grouped.map(rowToItem).filter(Boolean);
    return [];
  }
  const rows = await db.prepare("SELECT * FROM catalog_cache WHERE kind=? ORDER BY updated_at DESC LIMIT ?").all(kind, limit);
  return rows.map(rowToItem).filter(Boolean);
}

function cleanAgeRating(v, kind) {
  let s = String(v || "").trim();
  if (!s || /^(not rated|unrated|n\/a|none)$/i.test(s)) return null;
  if (kind === "movie" && /^tv-/i.test(s)) {
    const map = { "TV-Y": "G", "TV-Y7": "PG", "TV-PG": "PG", "TV-14": "PG-13", "TV-MA": "R" };
    s = map[s.toUpperCase()] || s;
  }
  return s.length <= 12 ? s : null;
}
function youtubeTrailerUrl(id) {
  const vid = String(id || "").trim();
  return /^[A-Za-z0-9_-]{6,20}$/.test(vid) ? `https://www.youtube.com/watch?v=${vid}` : null;
}
function ytsItem(m) {
  // Legacy YTS uses `id`, the newer Mongo-backed mirror uses `_id`.
  const id = m.id ?? m._id ?? m.tmdb_id;
  const magnets = (m.torrents || []).map((t) => ({
    label: `${t.quality || ""} ${t.type || ""}`.trim() || "YTS",
    magnet: magnetFromHash(t.hash, m.title_long || m.title),
    hash: t.hash, seeds: t.seeds || 0, peers: t.peers || 0, size: t.size || "", quality: t.quality || "", source: "YTS",
  })).filter((x) => x.magnet);
  return { key: `movie:yts:${id}`, kind: "movie", source: "yts", sourceId: id,
    title: m.title_long || m.title, year: m.year || null,
    poster: m.large_cover_image || m.medium_cover_image || null,
    backdrop: m.background_image_original || m.background_image || m.large_screenshot_image1 || null,
    overview: m.summary || m.description_full || "", rating: m.rating ?? null,
    ageRating: cleanAgeRating(m.mpa_rating, "movie"),
    imdbId: m.imdb_code || null,
    trailerUrl: youtubeTrailerUrl(m.yt_trailer_code),
    runtime: m.runtime || null,
    genres: m.genres || [], magnets };
}
async function ytsList(params) {
  const qs = new URLSearchParams({ limit: "48", sort_by: "download_count", with_rt_ratings: "false", ...params });
  const data = await ytsFetchJson(`/list_movies.json?${qs}`);
  if (data.status && data.status !== "ok" && !data.data) throw new Error("YTS status " + data.status);
  return ((data.data && data.data.movies) || []).map(ytsItem);
}
async function ytsListPages(pages, limit = "50") {
  const results = await Promise.allSettled((pages || []).map((p) => ytsList({ page: String(p), limit: String(limit) })));
  const seen = new Set();
  const out = [];
  for (const r of results) {
    if (r.status !== "fulfilled") continue;
    for (const it of r.value) {
      const k = it.key || it.publicId || it.title;
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(it);
    }
  }
  return out;
}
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
function normalizeName(s) {
  return String(s || "").toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim().replace(/\s+/g, " ");
}
function slugify(s) { return normalizeName(s).replace(/ /g, "-"); }
function parseRelease(title) {
  const t = String(title || "");
  let season = 0;
  let episode = 0;
  let code = "";
  let showPart = t;
  const se = t.match(/\bS(\d{1,3})E(\d{1,3})\b/i);
  const alt = t.match(/\b(\d{1,2})x(\d{2,3})\b/);
  const epCode = t.match(/(?:^|[\s._\-])EP?\s*(\d{1,4})\b/i);
  const date = t.match(/\b((?:19|20)\d{2})[ ._-](\d{2})[ ._-](\d{2})\b/);
  const m = se || alt;
  if (m) {
    season = Number(m[1]);
    episode = Number(m[2]);
    code = `s${String(season).padStart(2, "0")}e${String(episode).padStart(2, "0")}`;
    showPart = t.slice(0, m.index);
  } else if (epCode && Number(epCode[1]) < 1900) {
    // Bare episode codes ("Show EP123", "Show E08"): season unknown (0), but
    // the release still groups under its show instead of being dropped.
    season = 0;
    episode = Number(epCode[1]);
    code = `s00e${String(episode).padStart(2, "0")}`;
    showPart = t.slice(0, epCode.index);
  } else if (date) {
    code = `d${date[1]}-${date[2]}-${date[3]}`;
    showPart = t.slice(0, date.index);
  } else {
    return null;
  }
  let showClean = showPart.replace(/[.]+/g, " ").replace(/[_]+/g, " ").replace(/\s+/g, " ").trim();
  showClean = showClean.replace(/\b(720p|1080p|2160p|480p|4k|hdtv|web|webrip|web-dl|bluray|bdrip|dvdrip|x264|x265|hevc|h\.?264|h\.?265|aac|ac3|dts)\b.*$/i, "").trim();
  const yearM = showClean.match(/\s+((?:19|20)\d{2})\s*$/);
  const showTitle = (yearM ? showClean.slice(0, yearM.index) : showClean).trim() || t.trim();
  const slug = slugify(showTitle);
  if (!slug) return null;
  const qm = t.match(/\b(2160p|1080p|720p|480p|4K)\b/i);
  return { season, episode, code, showTitle, slug, quality: qm ? qm[1].toUpperCase() : "" };
}
function stripHtml(s) {
  return decodeEntities(String(s || "").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
}
async function tvmazeShowMeta(showTitle) {
  const queries = [];
  const addQ = (q) => { const v = String(q || "").trim(); if (v && !queries.includes(v)) queries.push(v); };
  addQ(showTitle);
  addQ(String(showTitle || "").replace(/\b(AU|US|UK)\s*$/i, "").trim());
  addQ(String(showTitle || "").split(" ").slice(0, 4).join(" "));
  addQ(String(showTitle || "").split(" ").slice(0, 2).join(" "));
  const target = normalizeName(showTitle);
  let best = null;
  let bestScore = -1;
  for (const q of queries) {
    try {
      const list = await fetchJson(`https://api.tvmaze.com/search/shows?q=${encodeURIComponent(q)}`, { timeout: 6000 });
      for (const hit of list || []) {
        const show = hit && hit.show;
        if (!show) continue;
        const name = normalizeName(show.name || "");
        let score = 0;
        if (name === target) score = 100;
        else if (name && target.includes(name)) score = 80 + name.length;
        else if (target && name.includes(target)) score = 70;
        else {
          const a = new Set(target.split(" ").filter(Boolean));
          const b = new Set(name.split(" ").filter(Boolean));
          score = [...a].filter((x) => b.has(x)).length * 10;
        }
        if (score > bestScore) { bestScore = score; best = show; }
      }
      if (bestScore >= 80) break;
    } catch (_) {}
  }
  if (!best) return null;
  return {
    id: best.id || null,
    poster: (best.image && (best.image.original || best.image.medium)) || null,
    overview: stripHtml(best.summary),
    // TVMaze ratings are already on a 0-10 scale. (An earlier build divided
    // by 10; the API normalizes legacy cached values on the way out.)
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
const trailerCache = new Map();
// Movies carry a real promo id (YTS yt_trailer_code) and AniList carries one
// too, but TVMaze has no trailer ids at all — and the public Invidious
// instances this used before are now down or gated. YouTube's own search
// results page is the reliable source left: each result is a videoId followed
// shortly by its title run, which is regular enough to pair up with a regex.
// Pick the best-scoring trailer-looking result; callers persist a hit with
// cacheItem and the client only ever shows a real watch link.
function pickTrailerFromResults(html, title) {
  const re = /"videoId":"([A-Za-z0-9_-]{11})"[\s\S]{0,600}?"title":\{"runs":\[\{"text":"([^"]+)"/g;
  const wanted = new Set(normalizeName(title).split(" ").filter((w) => w.length >= 3));
  const seen = new Set();
  let best = null;
  let m;
  let order = 0;
  while ((m = re.exec(html)) && order < 40) {
    order++;
    const [id, rawTitle] = [m[1], m[2]];
    if (seen.has(id)) continue;
    seen.add(id);
    const t = String(rawTitle || "");
    const low = t.toLowerCase();
    let score = 0;
    if (/trailer|teaser/.test(low)) score += 50;
    else if (/\bpv\b|preview|promo/.test(low)) score += 25;
    else continue; // a review/clip is not a trailer link
    if (/official|aniplex|crunchyroll|disney|netflix|hulu|hbo|prime video|trailer/.test(low)) score += 10;
    const nt = normalizeName(t);
    for (const w of wanted) if (nt.includes(w)) score += 12;
    // Non-English dubs usually mean a different territory's channel bytes;
    // only accept one if nothing better exists (score still beats nothing).
    if (/deutsch|german|staffel|spanisch|español|français/.test(low)) score -= 35;
    if (/\d{4}/.test(t) && /trailer/i.test(t)) score += 2;
    if (!best || score > best.score) best = { id, score };
  }
  return best && best.score > 0 ? youtubeTrailerUrl(best.id) : null;
}
async function findYoutubeTrailer(title, kindHint) {
  const clean = String(title || "").replace(/\s+/g, " ").trim();
  if (!clean) return null;
  const key = normalizeName(clean) + "|" + (kindHint || "");
  const hit = trailerCache.get(key);
  if (hit && Date.now() - hit.at < 6 * 3600000) return hit.url;
  const queries = [`${clean} official trailer`];
  // Anime promos are usually labelled PV/teaser, rarely "official trailer".
  if (kindHint === "anime") queries.push(`${clean} PV`, `${clean} teaser trailer`);
  else queries.push(`${clean} trailer`);
  for (const query of queries) {
    try {
      const html = await fetchText(`https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`, {
        timeout: 10000,
        headers: { "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36", Accept: "text/html" },
      });
      const url = pickTrailerFromResults(html, clean);
      if (url) {
        trailerCache.set(key, { at: Date.now(), url });
        return url;
      }
    } catch (_) {}
    // A hit on an early query wins; don't burn two more page fetches on a miss
    // unless the first query found nothing at all.
  }
  trailerCache.set(key, { at: Date.now(), url: null });
  return null;
}
const tvmazeEpisodeCache = new Map();
async function tvmazeEpisodeMeta(tvmazeId, season, episode) {
  if (!tvmazeId || !season || !episode) return null;
  const key = `${tvmazeId}:${season}x${episode}`;
  const hit = tvmazeEpisodeCache.get(key);
  if (hit && Date.now() - hit.at < 3600000) return hit.meta;
  try {
    const ep = await fetchJson(`https://api.tvmaze.com/shows/${tvmazeId}/episodebynumber?season=${season}&number=${episode}`, { timeout: 6000 });
    const meta = {
      poster: (ep.image && (ep.image.original || ep.image.medium)) || null,
      title: ep.name || null,
      overview: stripHtml(ep.summary),
      airdate: ep.airdate || null,
    };
    tvmazeEpisodeCache.set(key, { at: Date.now(), meta });
    return meta;
  } catch (_) {
    return null;
  }
}
function parseJikanAge(rating) {
  const m = String(rating || "").match(/^([A-Za-z0-9+]+)\s*-/);
  if (!m) return null;
  const token = m[1].toUpperCase();
  if (token === "RX") return "18+";
  if (token === "R+") return "17+";
  if (token === "R") return "17+";
  if (["G", "PG", "PG-13"].includes(token)) return token;
  return null;
}
async function enrichAnimeAgeRating(item) {
  if (!item || item.ageRating || !item.idMal) return;
  try {
    const j = await fetchJson(`https://api.jikan.moe/v4/anime/${item.idMal}`, { timeout: 4000 });
    const age = parseJikanAge(j && j.data && j.data.rating);
    if (age) item.ageRating = age;
  } catch (_) {}
}
async function omdbAgeRating(imdbId) {
  const key = config.integrations.omdbApiKey;
  if (!key || !imdbId) return null;
  try {
    const j = await fetchJson(`https://www.omdbapi.com/?i=${encodeURIComponent(imdbId)}&apikey=${encodeURIComponent(key)}`, { timeout: 6000 });
    const rated = cleanAgeRating(j && j.Rated);
    return rated;
  } catch (_) {
    return null;
  }
}
function normalizeStoredRating(v) {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.round((n <= 1 ? n * 10 : n) * 10) / 10;
}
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
    try {
      const row = await db.prepare("SELECT * FROM catalog_cache WHERE key=?").get(`tv:show:${show.slug}`);
      if (row && row.poster) meta = rowToItem(row);
    } catch (_) {}
    if (!meta || !(meta.tvmazeId || meta.id) || meta.rating == null) {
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
      try {
        const row = await db.prepare("SELECT * FROM catalog_cache WHERE key=?").get(`tv:eztv:${show.slug}:${ep.code}`);
        if (row) {
          const it = rowToItem(row);
          if (it.backdrop || it.overview) {
            ep.meta = {
              poster: it.backdrop || null,
              title: (String(it.title || "").split(" — ").slice(1).join(" — ") || null),
              overview: it.overview || "",
            };
            return;
          }
        }
      } catch (_) {}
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
    try {
      const prev = await db.prepare("SELECT * FROM catalog_cache WHERE key=?").get(`tv:show:${show.slug}`);
      if (prev) {
        const prevItem = rowToItem(prev);
        for (const e of prevItem.episodeList || []) {
          if (e && e.code && e.publicId) mergedEntries.set(e.code, e);
        }
      }
    } catch (_) {}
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
      backdrop: null,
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
const ANILIST_FIELDS = "id idMal title{english romaji native} coverImage{large extraLarge} bannerImage averageScore seasonYear episodes duration genres description format isAdult trailer{id site thumbnail}";
async function anilistQuery(query, variables) {
  const text = await fetchText("https://graphql.anilist.co", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query, variables }), timeout: 20000,
  });
  const j = JSON.parse(text);
  if (j.errors) throw new Error("AniList " + JSON.stringify(j.errors).slice(0, 200));
  return j.data;
}
function anilistItem(m) {
  const title = (m.title && (m.title.english || m.title.romaji || m.title.native)) || "Anime";
  const altTitles = [m.title && m.title.english, m.title && m.title.romaji, m.title && m.title.native]
    .filter(Boolean)
    .filter((v, i, a) => a.indexOf(v) === i);
  return { key: `anime:anilist:${m.id}`, kind: "anime", source: "anilist", sourceId: m.id,
    title, year: m.seasonYear || null, altTitles,
    poster: (m.coverImage && (m.coverImage.extraLarge || m.coverImage.large)) || null,
    backdrop: m.bannerImage || null,
    ageRating: m.isAdult ? "18+" : null,
    idMal: m.idMal || null,
    imdbId: null,
    // AniList's MediaTrailer.id is the video id; only YouTube ids become a
    // watch-page trailer link (the client validates youtube.com URLs).
    trailerUrl: m.trailer && String(m.trailer.site || "").toLowerCase() === "youtube" ? youtubeTrailerUrl(m.trailer.id) : null,
    overview: decodeEntities(m.description || ""), rating: m.averageScore ? m.averageScore / 10 : null,
    genres: m.genres || [], episodes: m.episodes || null, format: m.format || null, duration: m.duration || null, magnets: [] };
}
async function anilistTrending(page = 1, perPage = 48) {
  const q = `query($p:Int,$pp:Int){Page(page:$p,perPage:$pp){media(type:ANIME,sort:TRENDING_DESC,isAdult:false){${ANILIST_FIELDS}}}}`;
  const d = await anilistQuery(q, { p: Math.max(1, Number(page) || 1), pp: Math.min(50, Math.max(1, Number(perPage) || 48)) });
  return (((d.Page || {}).media) || []).map(anilistItem);
}
async function anilistTrendingPages(pages, perPage = 48) {
  const results = await Promise.allSettled((pages || []).map((p) => anilistTrending(p, perPage)));
  const seen = new Set();
  const out = [];
  for (const r of results) {
    if (r.status !== "fulfilled") continue;
    for (const it of r.value) {
      if (seen.has(it.key)) continue;
      seen.add(it.key);
      out.push(it);
    }
  }
  return out;
}
async function anilistSearch(q) {
  const query = `query($s:String){Page(page:1,perPage:32){media(type:ANIME,search:$s,sort:SEARCH_MATCH,isAdult:false){${ANILIST_FIELDS}}}}`;
  const d = await anilistQuery(query, { s: q });
  return (((d.Page || {}).media) || []).map(anilistItem);
}
function parseNyaaRss(xml) {
  const items = [];
  const blocks = String(xml).match(/<item>[\s\S]*?<\/item>/g) || [];
  for (const b of blocks.slice(0, 100)) {
    const title = decodeEntities((b.match(/<title>([\s\S]*?)<\/title>/) || [])[1] || "");
    const enc = (b.match(/<enclosure[^>]*url="([^"]+)"/) || [])[1] || "";
    const link = decodeEntities((b.match(/<link>([\s\S]*?)<\/link>/) || [])[1] || "");
    // Current Nyaa RSS carries no magnet enclosure: the link is a .torrent
    // download and the hash lives in <nyaa:infoHash>. Build the magnet from
    // the hash (older feeds with a magnet enclosure still work via enc).
    const infoHash = String((b.match(/<nyaa:infoHash>([^<]+)<\/nyaa:infoHash>/) || [])[1] || "").trim();
    const magnet = enc.startsWith("magnet:") ? enc : (link.startsWith("magnet:") ? link : (infoHash ? magnetFromHash(infoHash, title) : ""));
    const seeders = Number((b.match(/<nyaa:seeders>([^<]+)<\/nyaa:seeders>/) || [])[1] || 0);
    const leechers = Number((b.match(/<nyaa:leechers>([^<]+)<\/nyaa:leechers>/) || [])[1] || 0);
    const size = decodeEntities((b.match(/<nyaa:size>([^<]+)<\/nyaa:size>/) || [])[1] || "");
    const hash = hashFromMagnet(magnet) || infoHash.toLowerCase();
    if (!title) continue;
    items.push({ title, magnet, hash, seeds: seeders, peers: leechers, size });
  }
  return items;
}
function cleanNyaaQuery(q) {
  // Curly apostrophes (AniList English titles) make Nyaa return an empty
  // page; CJK native-title aliases match nothing there either.
  return String(q || "")
    .replace(/[’‘′]/g, "'")
    .replace(/[　-鿿＀-￯]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
async function nyaaSearch(q) {
  const url = `https://nyaa.si/?page=rss&q=${encodeURIComponent(cleanNyaaQuery(q))}&c=1_2&f=0`;
  const xml = await fetchText(url, { timeout: 20000 });
  return parseNyaaRss(xml);
}
// Nyaa's RSS feed ignores pagination (always the newest 75), so complete
// episode collection has to walk the HTML search pages, which carry the same
// title/magnet/size/seed columns per row. Rows are <tr> chunks containing a
// /view/<id> title anchor, a magnet anchor, then size/date/seeds/leechers.
function parseNyaaHtml(html) {
  const out = [];
  const chunks = String(html || "").split(/<tr[\s>]/).slice(1);
  for (const ch of chunks) {
    const tm = ch.match(/<a href="\/view\/\d+" title="([^"]+)"/);
    if (!tm) continue;
    const mm = ch.match(/href="(magnet:[^"]+)"/);
    if (!mm) continue;
    const title = decodeEntities(tm[1]);
    const magnet = mm[1].replace(/&amp;/g, "&").replace(/&quot;/g, '"');
    const cells = [...ch.matchAll(/<td[^>]*class="text-center"[^>]*>([\s\S]*?)<\/td>/g)]
      .map((c) => decodeEntities(c[1].replace(/<[^>]+>/g, "")).trim());
    const sizeIdx = cells.findIndex((c) => /\d+(\.\d+)?\s*(GiB|MiB|KiB)/.test(c));
    const size = sizeIdx >= 0 ? cells[sizeIdx] : "";
    const seeds = sizeIdx >= 0 ? Number(cells[sizeIdx + 2]) || 0 : 0;
    const peers = sizeIdx >= 0 ? Number(cells[sizeIdx + 3]) || 0 : 0;
    if (!title) continue;
    out.push({ title, magnet, hash: hashFromMagnet(magnet), seeds, peers, size, source: "Nyaa" });
  }
  return out;
}
async function nyaaHtmlPage(q, page, sort, order, filter, category) {
  const cleanQ = cleanNyaaQuery(q);
  if (!cleanQ) return [];
  const params = new URLSearchParams({ q: cleanQ, c: String(category || "1_2"), f: String(filter || "0"), p: String(page || 1) });
  if (sort) params.set("s", sort);
  if (order) params.set("o", order);
  const html = await fetchText(`https://nyaa.si/?${params}`, {
    timeout: 20000,
    headers: { "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36", Accept: "text/html" },
  });
  return parseNyaaHtml(html);
}
// Walk search pages (newest-first by default) until exhaustion or the page
// budget runs out; batches run in parallel so a deep walk stays interactive.
async function nyaaSearchPaged(q, maxPages, opts = {}) {
  const byHash = new Map();
  const budget = Math.max(1, Math.floor(Number(maxPages) || 1));
  for (let start = 1; start <= budget; start += 4) {
    const pages = [];
    for (let p = start; p < Math.min(start + 4, budget + 1); p++) pages.push(p);
    const results = await Promise.allSettled(pages.map((p) => nyaaHtmlPage(q, p, opts.sort, opts.order, opts.filter, opts.category)));
    let fresh = 0;
    let anyRows = false;
    for (const r of results) {
      if (r.status !== "fulfilled") continue;
      if (r.value.length) anyRows = true;
      for (const rel of r.value) {
        const k = rel.hash || rel.magnet || rel.title;
        if (k && !byHash.has(k)) { byHash.set(k, rel); fresh++; }
      }
    }
    if (!anyRows || fresh === 0) break;
  }
  return [...byHash.values()];
}
// Second source: SubsPlease's recent-release RSS (JSON API returns empty
// from here). Only recent episodes, but with real magnets and no Nyaa noise.
async function subspleaseRecentReleases() {
  try {
    const xml = await fetchText("https://subsplease.org/rss/?r=1080", {
      timeout: 15000,
      headers: { "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/126.0 Safari/537.36" },
    });
    const out = [];
    const blocks = String(xml).match(/<item>[\s\S]*?<\/item>/g) || [];
    for (const b of blocks) {
      const title = decodeEntities((b.match(/<title>([\s\S]*?)<\/title>/) || [])[1] || "");
      const link = decodeEntities((b.match(/<link>([\s\S]*?)<\/link>/) || [])[1] || "");
      const magnet = link.startsWith("magnet:") ? link : "";
      if (!title || !magnet) continue;
      const encLen = Number((b.match(/<enclosure[^>]*length="(\d+)"/) || [])[1] || 0);
      out.push({
        title, magnet, hash: hashFromMagnet(magnet), seeds: 0, peers: 0,
        size: encLen ? `${(encLen / 1073741824).toFixed(2)} GiB` : "", source: "SubsPlease",
      });
    }
    return out;
  } catch (_) { return []; }
}
async function epRowHasSource(db, pid) {
  try {
    const r = await db.prepare("SELECT meta FROM catalog_cache WHERE public_id=?").get(pid);
    if (!r) return false;
    const m = JSON.parse(r.meta || "{}");
    return ((m.magnets || [])).some((x) => x && /^magnet:\?/i.test(String(x.magnet || "")));
  } catch (_) { return false; }
}
// Distinct numbered episodes found vs the AniList count when known, else vs
// the highest episode number discovered (ongoing shows report null counts).
function epCoverage(episodeList, targetEps) {
  const nums = new Set();
  for (const e of episodeList || []) {
    const n = Number(e && e.episode);
    if (e && e.episode != null && Number.isFinite(n) && n > 0 && n < 9999) nums.add(n);
    // Batch/range rows cover every number in their span.
    const bm = e && typeof e.code === "string" && e.code.match(/batch-(\d+)-(\d+)/);
    if (bm) {
      const lo = Number(bm[1]), hi = Number(bm[2]);
      if (hi >= lo && hi - lo <= 2500) for (let i = lo; i <= hi; i++) nums.add(i);
    }
  }
  if (!nums.size) return 0;
  const denom = Number(targetEps) > 0 ? Number(targetEps) : Math.max(...nums);
  return denom > 0 ? nums.size / denom : 0;
}
// Numbered-only coverage (batch spans excluded): a pack row plays one file,
// so it should not stop the walk for ordinary-sized series.
function numberedCoverage(episodeList, targetEps) {
  const nums = new Set();
  for (const e of episodeList || []) {
    if (!e || e.episode == null || (typeof e.code === "string" && e.code.includes("batch-"))) continue;
    const n = Number(e.episode);
    if (Number.isFinite(n) && n > 0 && n < 9999) nums.add(n);
  }
  if (!nums.size) return 0;
  const denom = Number(targetEps) > 0 ? Number(targetEps) : Math.max(...nums);
  return denom > 0 ? nums.size / denom : 0;
}
function epWalkSatisfied(episodeList, targetEps) {
  if (epCoverage(episodeList, targetEps) < 0.85) return false;
  // Very long series (One Piece-scale) legitimately complete via packs;
  // ordinary series should keep walking until the episodes are numbered.
  if (Number(targetEps) > 200) return true;
  return numberedCoverage(episodeList, targetEps) >= 0.85;
}
function nyaaItem(n) {
  const title = String(n.title || "");
  const hash = String(n.hash || "");
  // Nyaa's thumbnails are only present for image posts, not video releases, and
  // the static path is not an actual episode still. Do not invent a poster.
  return { key: `anime:nyaa:${hash || encodeURIComponent(title)}`, kind: "anime", source: "nyaa",
    sourceId: hash || title, title,
    year: null, poster: null,
    overview: "", rating: null, genres: [],
    magnets: n.magnet ? [{ label: n.size || "Nyaa", magnet: n.magnet, hash, seeds: n.seeds, peers: n.peers, size: n.size, quality: "", source: "Nyaa" }] : [] };
}

// Nyaa only publishes releases, never series metadata. Parse the release name
// into show/season/episode so an anime title can present a season and episode
// list the way TV shows already do, instead of a dropdown of file names.
function parseAnimeRelease(title) {
  let t = String(title || "").trim();
  const extM = t.match(/\.(mkv|mp4|avi|webm|m4v)$/i);
  if (extM) t = t.slice(0, -extM[0].length);
  // Strip every leading [group] (box-set names stack several:
  // "[CJK/Naruto Shippuuden][386-412TV][BOX7][...][MKV]") and remember them;
  // the readable latin name often lives inside one of those brackets.
  const leadGroups = [];
  let gm;
  while ((gm = t.match(/^\[([^\]]{1,160})\]\s*/))) {
    leadGroups.push(gm[1].trim());
    t = t.slice(gm[0].length).trim();
  }
  const group = leadGroups[0] || "";
  const quality = ((title.match(/\b(2160p|1080p|720p|480p|4K)\b/i) || [])[1] || "").toUpperCase();
  // Repack batches: "Show (01-12)", "[01-12]", "Show 01~12", "[386-412TV]"
  const batchM = String(title).match(/[\[(](\d{1,3})\s*[-~]\s*(\d{1,3})[A-Za-z]{0,4}[\])]/) || t.match(/\s(\d{1,3})\s*~\s*(\d{1,3})(?=\s|$)/);
  let season = 0, episode = 0, from = 0, to = 0, rest = t;
  const seM = t.match(/\bS(\d{1,2})\s*E(\d{1,4})(?:v\d)?\b/i) || t.match(/\b(\d{1,2})x(\d{2,3})\b/);
  const sM = t.match(/\bS(\d{1,2})\b\s*(?:-|—|ep\.?|episode)?\s*(\d{1,4})(?:v\d)?\b/i);
  const epM = t.match(/(?:^|\s)[-–—]\s*(\d{1,4})(?:v\d)?(?=\s|\[|\(|$)/);
  const epWordM = t.match(/\bEpisode\s+(\d{1,4})\b/i);
  // Bare range packs: "One Piece 1100-1104 (BD ...)", "East Blue (E001-E130)".
  // Without this they fell through to episode 0 and rendered as Specials.
  const bareRangeM = t.match(/(?:^|[\s\-–—\(\[])(\d{1,4})\s*[-~]\s*(\d{1,4})(?=[\s\[\(\)]|$)/)
    || t.match(/\bE(\d{1,4})\s*[-~]\s*E?(\d{1,4})(?=[\s\[\(\)]|$)/i);
  const validRange = bareRangeM && Number(bareRangeM[2]) - Number(bareRangeM[1]) >= 2 && Number(bareRangeM[2]) > Number(bareRangeM[1]);
  // Standalone episode codes: "One Piece EP1163", "Show E08", "- EP01"
  const epCodeM = t.match(/(?:^|[\s\-–—\[])EP?\s*(\d{1,4})(?:v\d)?(?=\s|[\[\(]|$)/i);
  let bareEpM = null;
  const seasonHint = t.match(/\b(?:Season|S)\s*(\d{1,2})(?:v\d)?\b/i) || t.match(/\b(\d{1,2})(?:st|nd|rd|th)\s+Season\b/i);
  if (seM) {
    season = Number(seM[1]); episode = Number(seM[2]);
    rest = t.slice(0, seM.index);
  } else if (sM && !batchM) {
    season = Number(sM[1]); episode = Number(sM[2]);
    rest = t.slice(0, sM.index);
  } else if (validRange && !batchM) {
    season = seasonHint ? Number(seasonHint[1]) : 1;
    from = Number(bareRangeM[1]); to = Number(bareRangeM[2]);
    rest = t.slice(0, bareRangeM.index);
  } else if (epCodeM && !batchM) {
    season = seasonHint ? Number(seasonHint[1]) : 1; episode = Number(epCodeM[1]);
    rest = t.slice(0, epCodeM.index);
  } else if (epWordM) {
    season = seasonHint ? Number(seasonHint[1]) : 1; episode = Number(epWordM[1]);
    rest = t.slice(0, epWordM.index);
  } else if (epM) {
    season = seasonHint ? Number(seasonHint[1]) : 1; episode = Number(epM[1]);
    rest = t.slice(0, epM.index);
  } else if (!batchM && (bareEpM = t.match(/\s(\d{1,3})(?:v\d)?\s*(?=(?:\s*[\[\(])|(?:\s*$))/))) {
    // Bare trailing number: "Steel Ball Run - JoJo's Bizarre Adventure 06 (1080p)".
    // {1,3} digits keeps years (2024) from being read as episode numbers.
    season = seasonHint ? Number(seasonHint[1]) : 1; episode = Number(bareEpM[1]);
    rest = t.slice(0, bareEpM.index);
  } else if (batchM) {
    from = Number(batchM[1]); to = Number(batchM[2]);
    rest = t.slice(0, batchM.index);
  }
  if (!season && seasonHint) season = Number(seasonHint[1]);
  if (!season) season = 1;
  let showTitle = rest
    .replace(/[._]+/g, " ")
    .replace(/[\[\(].*?[\]\)]/g, " ")
    .replace(/\b(?:Season|S)\s*\d{1,2}\s*$/i, "")
    .replace(/\b(?:Part)\s*\d{1,2}\s*$/i, "")
    .replace(/\b(?:1080p|720p|2160p|480p|4K|BluRay|BDRip|WEB-?DL|WEB-?Rip|HDTV|HEVC|x264|x265|AAC|FLAC|Dual Audio|English Dub|Multi Sub(?:title)?s?)\b.*$/i, "")
    .replace(/[\[\(\s\-–—]+$/, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!showTitle || /[\[\]]/.test(showTitle) || !/[A-Za-z]/.test(showTitle)) {
    // Box-set names put the readable title inside a bracket group
    // ("[CJK/Naruto Shippuuden][...]"): mine the best latin segment instead
    // of showing the whole filename as the show name.
    let bestSeg = "";
    let bestScore = -1;
    for (const g of leadGroups) {
      for (const seg of String(g).split("/")) {
        const s = seg.trim();
        if (!/[A-Za-z]{3,}/.test(s)) continue;
        if (/\b(1080p|720p|2160p|480p|BDRip|WEBRip|WEB-?DL|HEVC|x265|FLAC|MKV|BOX\d*|TV|USA\.Ver)\b/i.test(s)) continue;
        const score = (s.match(/[A-Za-z]/g) || []).length + (/\s/.test(s) ? 10 : 0);
        if (score > bestScore) { bestScore = score; bestSeg = s; }
      }
    }
    if (bestSeg) showTitle = bestSeg.replace(/[._]+/g, " ").replace(/\s+/g, " ").trim();
  }
  if (!showTitle) showTitle = t.replace(/\s+/g, " ").trim();
  const slug = slugify(showTitle);
  if (!slug) return null;
  return { group, quality, season, episode, from, to, showTitle, slug, isBatch: !episode && !!to, seasonExplicit: !!(seM || sM || seasonHint) };
}
function animeTitles(item) {
  const list = [item && item.title, ...((item && item.altTitles) || [])].filter(Boolean);
  return list.map((s) => normalizeName(String(s).replace(/\b(?:season|part)\s*\d+\b/gi, "").replace(/\s+/g, " ").trim())).filter(Boolean);
}
function releaseMatchesTitle(releaseSlug, item) {
  // Slugs are hyphenated ("one-piece") while titles normalize to spaced words
  // ("one piece"); compare in spaced form or multi-word titles never match.
  const rel = String(releaseSlug || "").replace(/-/g, " ").replace(/\s+/g, " ").trim();
  if (!rel) return false;
  const relTokens = rel.split(" ").filter(Boolean);
  const relSet = new Set(relTokens);
  const seasonish = (w) => /^(season|part|s\d+|\d+(?:st|nd|rd|th)?|final|the)$/.test(w) || w.length <= 2;
  const DISCRIMINATORS = new Set(["movie", "film", "ova", "ona", "special", "specials", "episode"]);
  const titles = animeTitles(item);
  // Primary-title gate: a movie/special/spin-off entry whose own name extends
  // the franchise name must not inherit the series' releases just because an
  // alias (often the bare franchise romaji) matches exactly.
  const primary = titles[0] || "";
  if (primary && primary !== rel) {
    const pTokens = primary.split(" ").filter(Boolean);
    const pSet = new Set(pTokens);
    if ([...pSet].some((w) => DISCRIMINATORS.has(w) && !relSet.has(w))) return false;
    if (primary.startsWith(rel + " ")) {
      const extra = pTokens.slice(relTokens.length);
      if (extra.length && !extra.every(seasonish)) return false;
    } else if (rel.startsWith(primary + " ")) {
      const extra = relTokens.slice(pTokens.length);
      if (extra.length > 2 && !extra.every(seasonish)) return false;
    }
  }
  for (const t of titles) {
    if (!t) continue;
    if (rel === t) return true;
    const tTokens = t.split(" ").filter(Boolean);
    const tSet = new Set(tTokens);
    const onlyRel = [...relSet].filter((w) => !tSet.has(w) && DISCRIMINATORS.has(w));
    const onlyTitle = [...tSet].filter((w) => !relSet.has(w) && DISCRIMINATORS.has(w));
    if (onlyRel.length || onlyTitle.length) continue;
    if (rel.startsWith(t + " ") || t.startsWith(rel + " ")) {
      const extra = rel.startsWith(t + " ") ? relTokens.slice(tTokens.length) : tTokens.slice(relTokens.length);
      if (extra.length <= 2 || extra.every(seasonish)) return true;
      continue;
    }
    // Contiguous subsequence (spin-off names like "Koisuru One Piece"): only
    // season-ish extras may differ, otherwise it is a different show.
    const joinedRel = relTokens.join(" ");
    const joinedT = tTokens.join(" ");
    if (joinedT.includes(joinedRel) || joinedRel.includes(joinedT)) {
      const extra = joinedT.includes(joinedRel)
        ? tTokens.filter((w) => !relSet.has(w))
        : relTokens.filter((w) => !tSet.has(w));
      if (extra.every(seasonish)) return true;
    }
    if (rel.includes(t) && t.length >= 8) return true;
    const a = new Set(relTokens.filter((w) => w.length > 1));
    const b = new Set(tTokens.filter((w) => w.length > 1));
    if (!a.size || !b.size) continue;
    const shared = [...a].filter((w) => b.has(w)).length;
    const jaccard = shared / new Set([...a, ...b]).size;
    const diff = [...new Set([...a, ...b])].filter((w) => !(a.has(w) && b.has(w)));
    if (jaccard >= 0.6 && diff.every(seasonish)) return true;
  }
  return false;
}
// Turn a batch of Nyaa releases into episode rows for one AniList title. Each
// row is cached as its own item so the player can open it directly.
// Language/dub tags visible in a release title, for source labels. Latino
// (Latin American Spanish dub) is distinct from Castilian Spanish (ES).
function dubTagsForTitle(title) {
  const t = String(title || "");
  const tags = [];
  if (/english dub/i.test(t)) tags.push("EN Dub");
  if (/latino/i.test(t)) tags.push("Latino Dub");
  else if (/español|espanol|castellano|spanish/i.test(t)) tags.push("ES Dub");
  if (/français|francais|french dub/i.test(t) || /\bVF\b/.test(t)) tags.push("FR Dub");
  if (/deutsch|german dub/i.test(t)) tags.push("DE Dub");
  if (/italiano|italian dub/i.test(t)) tags.push("IT Dub");
  if (/português|portugues|portuguese dub/i.test(t)) tags.push("PT Dub");
  if (/русск/i.test(t)) tags.push("RU Dub");
  if (/dual[- ]audio/i.test(t)) tags.push(tags.length ? "Dual" : "Dual Audio");
  return tags.slice(0, 2);
}
async function animeEpisodeItems(db, item, releases) {
  const byCode = new Map();
  // If the AniList entry itself names a season ("... Season 2"), only releases
  // from that season belong to it; unseasoned series entries accept all.
  const itemSeason = Number((String(item.title || "").match(/\bSeason\s*(\d{1,2})\b/i) || [])[1]) || 0;
  for (const rel of releases || []) {
    const p = parseAnimeRelease(rel.title);
    if (!p || !releaseMatchesTitle(p.slug, item)) continue;
    if (itemSeason && p.seasonExplicit && p.season !== itemSeason) continue;
    if (p.isBatch && (!p.from || !p.to || p.to < p.from)) continue;
    // No episode number and no batch range: still belongs to the show's group
    // as a Special instead of being dropped or shown as a raw filename.
    let isSpecial = !p.isBatch && !p.episode;
    let effBatch = p.isBatch;
    let effFrom = p.from, effTo = p.to;
    // Whole-season packs ("Death Note S01 ... (Batch)") carry no range, but
    // against an AniList entry with a known episode count they are the full
    // season set: group them as one batch row (all uploaders as sources)
    // instead of dozens of identical "Special" rows.
    if (isSpecial && Number(item.episodes) > 1 && (/\b(batch|complete)\b/i.test(rel.title) || (p.seasonExplicit && /\bS0*1(?:v\d)?\b|\bSeason\s*1\b/i.test(rel.title)))) {
      effBatch = true;
      effFrom = 1;
      effTo = Number(item.episodes);
      isSpecial = false;
    }
    const code = effBatch
      ? `s${String(p.season).padStart(2, "0")}batch-${String(effFrom).padStart(3, "0")}-${String(effTo).padStart(3, "0")}`
      : isSpecial
        ? `s${String(p.season).padStart(2, "0")}special-${String(rel.hash || rel.title || "").replace(/[^a-z0-9]/gi, "").slice(0, 8).toLowerCase() || "x"}`
        : `s${String(p.season).padStart(2, "0")}e${String(p.episode).padStart(3, "0")}`;
    const quality = p.quality || (rel.magnet && /1080p/i.test(rel.title) ? "1080P" : "");
    const label = effBatch
      ? `E${effFrom}–${effTo}`
      : isSpecial
        ? "Special"
        : (p.season > 1 ? `S${p.season} E${p.episode}` : `E${p.episode}`);
    const existing = byCode.get(code) || { code, season: p.season, episode: isSpecial ? 9999 : (p.episode || effFrom), label, from: effFrom, to: effTo, isBatch: effBatch, isSpecial, magnets: [] };
    existing.magnets.push({
      label: [quality, ...dubTagsForTitle(rel.title), rel.size].filter(Boolean).join(" · ") || rel.source || "Nyaa",
      magnet: rel.magnet, hash: rel.hash, seeds: rel.seeds || 0, peers: rel.peers || 0,
      size: rel.size || "", quality, source: rel.source || "Nyaa",
    });
    byCode.set(code, existing);
  }
  const rows = [...byCode.values()].sort((a, b) => a.season - b.season || a.episode - b.episode || String(a.code).localeCompare(String(b.code)));
  const episodeList = [];
  const built = [];
  for (const row of rows) {
    const epItem = {
      // Canonical kind:source:sourceId key so getItem's cache lookup finds the
      // row again (the old anime:ep:... format missed and 404'd episodes).
      key: `anime:anilist-ep:${item.sourceId}:${row.code}`,
      // Kept out of the 'anilist' source bucket so an episode row can never
      // fill the anime rail; only real titles belong there.
      kind: "anime", source: "anilist-ep", sourceId: `${item.sourceId}:${row.code}`,
      title: `${item.title} — ${row.isBatch ? `Episodes ${row.from}–${row.to}` : row.isSpecial ? "Special" : (row.season > 1 ? `Season ${row.season} ` : "") + `Episode ${row.episode}`}`,
      year: item.year, poster: item.poster || null, backdrop: null,
      overview: "", rating: item.rating, ageRating: item.ageRating || null,
      genres: item.genres || [], season: row.season, episode: row.isSpecial ? null : (row.episode || row.from),
      rangeFrom: row.isBatch ? row.from : null, rangeTo: row.isBatch ? row.to : null,
      magnets: row.magnets.sort((a, b) => (b.seeds || 0) - (a.seeds || 0)),
      episodes: null,
    };
    await cacheItem(db, epItem);
    built.push({ row, epItem });
    // Public episode numbers are real or null (specials); the 9999 sort key
    // stays internal so the UI never renders "E9999".
    episodeList.push({ publicId: epItem.publicId, season: row.season, episode: row.isSpecial ? null : (row.episode || row.from), code: row.code, label: row.label, title: epItem.title, poster: epItem.poster });
  }
  // Expand pack ranges into virtual per-episode entries pointing at the pack
  // row (same publicId + fileEpisode), so every episode in a pack is listed
  // and individually playable (the server picks that episode's file inside
  // the torrent). Numbered singles win over pack entries for the same ep.
  {
    const numbered = new Set(rows.filter((r) => !r.isBatch && !r.isSpecial).map((r) => `${r.season}:${r.episode}`));
    for (const { row, epItem } of built) {
      if (!row.isBatch) continue;
      const span = (row.to || 0) - (row.from || 0) + 1;
      if (span < 2 || span > 400 || episodeList.length >= 2000) continue;
      for (let n = row.from + 1; n <= row.to; n++) {
        if (numbered.has(`${row.season}:${n}`)) continue;
        episodeList.push({
          publicId: epItem.publicId, season: row.season, episode: n,
          code: `s${String(row.season).padStart(2, "0")}e${String(n).padStart(3, "0")}`,
          label: row.season > 1 ? `S${row.season} E${n}` : `E${n}`,
          title: `${item.title} — ${row.season > 1 ? `Season ${row.season} ` : ""}Episode ${n}`,
          poster: epItem.poster, fileEpisode: n,
        });
        if (episodeList.length >= 2000) break;
      }
    }
    const enumOf = (e) => (e.episode == null ? 9999 : Number(e.episode) || 0);
    episodeList.sort((a, b) => (Number(a.season) || 0) - (Number(b.season) || 0) || enumOf(a) - enumOf(b) || String(a.code || "").localeCompare(String(b.code || "")));
  }
  return episodeList;
}

// Source identifiers are fingerprints, not array positions. Provider refreshes
// can reorder a title's magnets between detail and playback requests.
const SOURCE_NAMES = ["Aurora", "Nova", "Eclipse", "Nebula", "Sol", "Vega", "Orion", "Polaris"];
function sourceIdForMagnet(source) {
  const magnet = String(source && source.magnet || "").trim();
  if (!/^magnet:\?/i.test(magnet)) return "";
  const hash = String(source.hash || hashFromMagnet(magnet) || "").trim().toLowerCase();
  const identity = hash || magnet;
  return `src-${crypto.createHash("sha256").update(identity).digest("hex").slice(0, 24)}`;
}
function sourceEntry(m, order = 0) {
  return {
    id: sourceIdForMagnet(m),
    name: SOURCE_NAMES[order] || `Source ${order + 1}`,
  };
}
function magnetForSource(item, sourceId) {
  const id = String(sourceId || "").trim();
  if (!id) return null;
  const list = (item && item.magnets) || [];
  // Existing watch parties may still hold the old index-based ID. Keep that
  // narrow compatibility path; all newly issued IDs are content fingerprints.
  const legacy = id.match(/^src(\d+)$/);
  const entry = legacy
    ? list[Number(legacy[1])]
    : list.find((source) => sourceIdForMagnet(source) === id);
  return entry && /^magnet:\?/i.test(String(entry.magnet || "")) ? entry.magnet : null;
}
function bestMagnet(item) {
  const list = ((item && item.magnets) || []).filter((m) => m && /^magnet:\?/i.test(String(m.magnet || "")));
  if (!list.length) return null;
  return [...list].sort((a, b) => (b.seeds || 0) - (a.seeds || 0))[0].magnet;
}
function wantedEpisodeForItem(item, fileEpisode) {
  if (!item) return 0;
  const fe = Math.floor(Number(fileEpisode) || 0);
  if (fe > 0) {
    const from = Number(item.rangeFrom) || 0;
    const to = Number(item.rangeTo) || 0;
    if (!from || (fe >= from && fe <= to)) return fe;
  }
  return Math.floor(Number(item.episode) || 0);
}
async function resolveStreamInfo(db, body) {
  const b = body || {};
  const none = { magnet: null, wantedEpisode: 0, wantedSeason: 0 };
  const cachedItem = async (publicId) => {
    const row = await db.prepare("SELECT * FROM catalog_cache WHERE public_id=?").get(String(publicId || ""));
    return rowToItem(row);
  };
  // Parties retain the host's stable source fingerprint. Their legacy fallback
  // is intentionally kept so a party survives a catalogue refresh.
  const partyCode = String(b.partyCode || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (partyCode) {
    try {
      const row = await db.prepare("SELECT magnet, item_key, source_id FROM parties WHERE code=?").get(partyCode);
      if (row && row.item_key) {
        const item = await cachedItem(row.item_key);
        const m = magnetForSource(item, row.source_id) || magnetForSource(item, b.sourceId) || bestMagnet(item);
        if (m) return { magnet: m, wantedEpisode: wantedEpisodeForItem(item, b.fileEpisode), wantedSeason: Number(item.season) || 0 };
      } else if (row && row.magnet) {
        return { magnet: row.magnet, wantedEpisode: Math.floor(Number(b.fileEpisode) || 0), wantedSeason: 0 };
      }
    } catch (_) {}
  }
  const pid = String(b.itemKey || b.publicId || "").trim();
  if (!pid) return none;
  // Use the exact cached snapshot from which the public source list was built.
  // A fresh upstream lookup here can reorder torrents after the user selects one.
  const item = await cachedItem(pid);
  if (!item) return none;
  const selectedId = String(b.sourceId || "").trim();
  const m = selectedId ? magnetForSource(item, selectedId) : bestMagnet(item);
  if (selectedId && !m) {
    const error = new Error("That source is no longer available. Refresh the source list and try again.");
    error.status = 409;
    throw error;
  }
  if (!m) return none;
  return { magnet: m, wantedEpisode: wantedEpisodeForItem(item, b.fileEpisode), wantedSeason: Number(item.season) || 0 };
}
async function resolveStreamSource(db, body) {
  const info = await resolveStreamInfo(db, body);
  return info.magnet;
}

// Nyaa releases that no AniList hit claims are grouped per parsed show name, so
// search still surfaces an unknown anime as one card with an episode list
// rather than a wall of release filenames.
async function groupNyaaByShow(db, releases, excludeItems) {
  const shows = new Map();
  for (const rel of releases || []) {
    const p = parseAnimeRelease(rel.title);
    if (!p) continue;
    if ((excludeItems || []).some((it) => releaseMatchesTitle(p.slug, it))) continue;
    if (!shows.has(p.slug)) shows.set(p.slug, []);
    shows.get(p.slug).push(rel);
  }
  const out = [];
  await Promise.all([...shows.entries()].map(async ([slug, list]) => {
    const shell = { key: `anime:nyaa-show:${slug}`, title: list[0] ? parseAnimeRelease(list[0].title).showTitle : slug, altTitles: [], sourceId: slug };
    const episodeList = await animeEpisodeItems(db, shell, list);
    if (!episodeList.length) return;
    const item = {
      key: shell.key, kind: "anime", source: "nyaa-show", sourceId: slug,
      title: shell.title, year: null, poster: null, backdrop: null,
      overview: "", rating: null, ageRating: null, genres: [], idMal: null,
      episodes: episodeList.length, magnets: [], episodeList,
    };
    // Orphan groups only exist because no AniList hit claimed the releases
    // (usually a romaji/English title mismatch). Borrow that title's artwork
    // and trailer when the match is confident, instead of a bare text card.
    try {
      const hits = await anilistSearch(shell.title);
      const hit = (hits || []).find((h) => releaseMatchesTitle(slug, h) || h.poster && releaseMatchesTitle(slugify(h.title), shell));
      if (hit) {
        if (hit.poster) item.poster = hit.poster;
        if (hit.backdrop) item.backdrop = hit.backdrop;
        if (hit.year) item.year = hit.year;
        if (hit.rating) item.rating = hit.rating;
        if (hit.genres && hit.genres.length) item.genres = hit.genres;
        if (hit.overview) item.overview = hit.overview;
        if (hit.ageRating) item.ageRating = hit.ageRating;
        if (hit.idMal) item.idMal = hit.idMal;
        item.trailerUrl = hit.trailerUrl || null;
      }
    } catch (_) {}
    if (!item.trailerUrl) {
      try { item.trailerUrl = await findYoutubeTrailer(item.title, "anime"); } catch (_) {}
    }
    await cacheItem(db, item);
    out.push(item);
  }));
  return out;
}

// ---------------------------------------------------------------------------
// Browse-all pagination behind Home's "View all" links. Movies and anime page
// straight through their upstream list APIs (and cache as they go); TV pages
// through grouped shows in the cache, ingesting deeper EZTV pages on demand
// when the cache runs out. Stable title ordering keeps pages from shuffling.
async function cachedSlice(db, kind, offset, limit) {
  let rows = [];
  try {
    if (kind === "tv") {
      rows = await db.prepare("SELECT * FROM catalog_cache WHERE kind='tv' AND source='show' ORDER BY title COLLATE NOCASE ASC LIMIT ? OFFSET ?").all(limit, offset);
    } else if (kind === "anime") {
      rows = await db.prepare("SELECT * FROM catalog_cache WHERE kind='anime' AND source='anilist' ORDER BY title COLLATE NOCASE ASC LIMIT ? OFFSET ?").all(limit, offset);
      if (!rows.length && offset === 0) {
        rows = await db.prepare("SELECT * FROM catalog_cache WHERE kind='anime' AND source='nyaa-show' ORDER BY title COLLATE NOCASE ASC LIMIT ? OFFSET ?").all(limit, offset);
      }
    } else {
      rows = await db.prepare("SELECT * FROM catalog_cache WHERE kind=? ORDER BY title COLLATE NOCASE ASC LIMIT ? OFFSET ?").all(kind, limit, offset);
    }
  } catch (_) { return []; }
  return rows.map(rowToItem).filter(Boolean);
}
let tvIngestInFlight = null;
async function ingestTvPages(db, pages) {
  if (tvIngestInFlight) { try { await tvIngestInFlight; } catch (_) {} return; }
  tvIngestInFlight = (async () => {
    const pageResults = await Promise.allSettled((pages || []).map((p) => eztvList({ limit: "100", page: String(p) })));
    const releases = pageResults.flatMap((r) => (r.status === "fulfilled" ? r.value : []));
    if (releases.length) await aggregateEztv(db, releases);
  })();
  try { await tvIngestInFlight; } catch (_) {}
  tvIngestInFlight = null;
}
async function browseCatalog(db, kind, page, limit) {
  const k = kind === "movies" ? "movie" : kind;
  const pg = Math.max(1, Math.floor(Number(page) || 1));
  const lim = Math.min(60, Math.max(1, Math.floor(Number(limit) || 48)));
  const offset = (pg - 1) * lim;

  // Browsing must not wait on YTS/AniList. Jetsam already persists catalogue
  // records in MariaDB; serve that page immediately and let Home's background
  // refresh keep the shared cache warm. cachedSlice uses a stable title order
  // so updated_at writes cannot move records between offset-based pages.
  const cached = await cachedSlice(db, k, offset, lim);
  if (cached.length) {
    const visible = await filterSuppressed(db, k === "anime" ? groupAnimeItems(cached) : cached);
    return { kind: k, page: pg, limit: lim, hasMore: cached.length === lim, items: visible };
  }
  // An empty later page means the local catalogue is exhausted. Never call
  // an upstream API for a page that cannot exist in the local cache.
  if (pg > 1) return { kind: k, page: pg, limit: lim, hasMore: false, items: [] };

  let items = [];
  if (k === "movie") {
    try {
      items = await ytsList({ page: String(pg), limit: String(lim), sort_by: "download_count" });
      for (const item of items) await cacheItem(db, item);
    } catch (_) { items = []; }
    if (!items.length) items = await cachedSlice(db, "movie", offset, lim);
  } else if (k === "anime") {
    try {
      items = await anilistTrending(pg, lim);
      for (const item of items) await cacheItem(db, item);
    } catch (_) { items = []; }
    if (!items.length) items = await cachedSlice(db, "anime", offset, lim);
  } else if (k === "tv") {
    items = await cachedSlice(db, "tv", offset, lim);
    // Cache ran dry: pull deeper EZTV release-page blocks until this page
    // fills (or every block is exhausted). Blocks already ingested by an
    // earlier request regroup quickly from cache merges.
    for (const block of [[1, 2, 3, 4], [5, 6, 7, 8], [9, 10, 11, 12]]) {
      if (items.length >= lim) break;
      try { await ingestTvPages(db, block); } catch (_) {}
      items = await cachedSlice(db, "tv", offset, lim);
    }
  }
  const visible = await filterSuppressed(db, k === "anime" ? groupAnimeItems(items) : items);
  return { kind: k, page: pg, limit: lim, hasMore: items.length >= lim, items: visible };
}

let homeMemo = { at: 0, data: null };
// DMCA suppression registry: exact-title entries (inserted by the operator
// after a valid notice) are removed from search/browse/home results and
// their detail/playback resolution returns nothing.
let suppressionCache = { at: 0, set: new Set() };
async function suppressedTitleSet(db) {
  if (suppressionCache.set.size || Date.now() - suppressionCache.at < 60000) {
    if (Date.now() - suppressionCache.at < 60000) return suppressionCache.set;
  }
  const set = new Set();
  try {
    for (const r of await db.prepare("SELECT match_text FROM dmca_suppressions LIMIT 2000").all()) {
      set.add(normalizeName(String(r.match_text || "").replace(/\(\d{4}\)\s*$/, "")));
    }
  } catch (_) {}
  suppressionCache = { at: Date.now(), set };
  return set;
}
async function isSuppressedTitle(db, title) {
  if (!title) return false;
  return (await suppressedTitleSet(db)).has(normalizeName(String(title).replace(/\(\d{4}\)\s*$/, "")));
}
async function filterSuppressed(db, items) {
  const set = await suppressedTitleSet(db);
  if (!set.size) return items || [];
  return (items || []).filter((i) => !set.has(normalizeName(String(i.title || "").replace(/\(\d{4}\)\s*$/, ""))));
}

// Anime season entries ("Title Season 2", "Title 3rd Season", "Title II")
// are separate catalogue records (AniList treats each season as its own
// entry), while TV shows combine seasons into one record. Group anime by
// normalized base title so the catalogue shows one franchise card, and
// merge sibling seasons into one detail page split by season again.
function animeSeasonParse(title) {
  const t = String(title || "").trim();
  let m = t.match(/^(.*?)[\s:\-]+Season\s+(\d+)\b.*$/i);
  if (m) return { base: m[1].trim().replace(/[\s:\-]+$/, ""), season: parseInt(m[2], 10) || 1 };
  m = t.match(/^(.*?)[\s:\-]+(\d+)(?:st|nd|rd|th)\s+Season\b.*$/i);
  if (m) return { base: m[1].trim().replace(/[\s:\-]+$/, ""), season: parseInt(m[2], 10) || 1 };
  m = t.match(/^(.*?)\s+(II|III|IV|V)$/);
  if (m) return { base: m[1].trim(), season: { II: 2, III: 3, IV: 4, V: 5 }[m[2]] || 1 };
  return { base: t, season: 1 };
}
function animeBaseKey(title) {
  return animeSeasonParse(title).base.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}
function groupAnimeItems(items) {
  const list = Array.isArray(items) ? items : [];
  const groups = new Map();
  for (const it of list) {
    if (!it || it.kind !== "anime") continue;
    const key = animeBaseKey(it.title);
    if (!key || key.length < 3) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(it);
  }
  const merged = new Map();
  for (const [key, members] of groups) {
    if (members.length < 2) continue;
    const years = members.map((m) => Number(m.year)).filter((y) => Number.isFinite(y) && y > 0);
    if (years.length && Math.max(...years) - Math.min(...years) > 10) continue;
    const parsed = members.map((it) => ({ it, ...animeSeasonParse(it.title) }));
    parsed.sort((a, b) => a.season - b.season || ((Number(a.it.year) || 9999) - (Number(b.it.year) || 9999)));
    const rep = parsed[0].it;
    const total = members.reduce((s, m) => s + (Number(m.episodes) || 0), 0);
    merged.set(key, {
      ...rep,
      title: parsed[0].base || rep.title,
      episodes: total || rep.episodes,
      seasonsCount: members.length,
    });
  }
  if (!merged.size) return list;
  const out = [];
  const seen = new Set();
  for (const it of list) {
    if (!it || it.kind !== "anime") { out.push(it); continue; }
    const key = animeBaseKey(it.title);
    if (merged.has(key)) {
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(merged.get(key));
    } else {
      out.push(it);
    }
  }
  return out;
}
const siblingMergeCache = new Map();
async function withAnimeSiblings(db, item) {
  if (!item || item.kind !== "anime") return null;
  const cacheKey = String(item.publicId || "");
  if (cacheKey) {
    const hit = siblingMergeCache.get(cacheKey);
    if (hit && Date.now() - hit.at < 600000) return hit.value;
  }
  const key = animeBaseKey(item.title);
  if (!key || key.length < 3) return null;
  let rows = [];
  try {
    rows = await db.prepare("SELECT public_id,title,year FROM catalog_cache WHERE kind='anime' AND public_id IS NOT NULL").all();
  } catch (_) { return null; }
  const entries = [{ publicId: item.publicId, season: animeSeasonParse(item.title).season, year: Number(item.year) || 0, self: true }];
  const years = [Number(item.year) || 0].filter(Boolean);
  for (const r of rows) {
    if (!r.public_id || r.public_id === item.publicId) continue;
    if (animeBaseKey(r.title) !== key) continue;
    const y = Number(r.year) || 0;
    if (y) years.push(y);
    entries.push({ publicId: r.public_id, season: animeSeasonParse(r.title).season, year: y });
  }
  if (entries.length < 2) return null;
  if (years.length && Math.max(...years) - Math.min(...years) > 10) return null;
  entries.sort((a, b) => a.season - b.season || a.year - b.year);
  const bySeason = new Map();
  for (const e of entries) {
    if (!bySeason.has(e.season)) bySeason.set(e.season, []);
    bySeason.get(e.season).push(e);
  }
  const merged = [];
  const seenEp = new Set();
  for (const seasonNum of [...bySeason.keys()].sort((a, b) => a - b)) {
    for (const e of bySeason.get(seasonNum)) {
      let sub = null;
      try { sub = e.self ? item : await getItemByPublicId(db, e.publicId); } catch (_) { sub = null; }
      if (!sub) continue;
      for (const ep of sub.episodeList || []) {
        const dedupe = `${seasonNum}:${ep.publicId || ""}:${ep.episode ?? ep.code ?? ep.label ?? ""}`;
        if (seenEp.has(dedupe)) continue;
        seenEp.add(dedupe);
        merged.push({ ...ep, season: seasonNum });
      }
    }
  }
  if (merged.length <= (item.episodeList || []).length) return null;
  const result = { episodeList: merged, seasonsCount: bySeason.size };
  if (cacheKey) siblingMergeCache.set(cacheKey, { at: Date.now(), value: result });
  return result;
}

async function refreshHome(db) {
  const [moviesR, animeR] = await Promise.allSettled([
    ytsListPages([1, 2, 3]),
    anilistTrendingPages([1, 2]),
  ]);

  const cachedMovies = await cachedByKind(db, "movie");
  const movies = moviesR.status === "fulfilled" && moviesR.value.length
    ? moviesR.value : cachedMovies;
  const cachedAnime = await cachedByKind(db, "anime");
  const anime = animeR.status === "fulfilled" && animeR.value.length
    ? animeR.value : cachedAnime;

  // Persist the fast movie/anime sources before waiting on the slower TV
  // aggregation. A cold start can then become useful without waiting for all
  // upstream providers to finish.
  for (const item of [...movies, ...anime]) {
    try { await cacheItem(db, item); }
    catch (error) { console.warn("Catalogue cache write failed:", error.message); }
  }

  let tv = await cachedByKind(db, "tv");
  try {
    const pageResults = await Promise.allSettled(
      ["1", "2", "3", "4"].map((page) => eztvList({ limit: "100", page })),
    );
    const releases = pageResults.flatMap((result) =>
      result.status === "fulfilled" ? result.value : [],
    );
    if (releases.length) {
      const shows = await aggregateEztv(db, releases);
      if (shows.length) tv = shows;
    }
  } catch (error) {
    console.warn("TV catalogue refresh failed:", error.message);
  }

  for (const item of tv) {
    try { await cacheItem(db, item); }
    catch (error) { console.warn("TV catalogue cache write failed:", error.message); }
  }

  const result = {
    movies: await filterSuppressed(db, movies),
    tv: await filterSuppressed(db, tv),
    anime: await filterSuppressed(db, groupAnimeItems(anime)),
    generatedAt: Date.now(),
    warming: false,
    errors: {
      movies: moviesR.status === "rejected" ? "upstream unavailable" : null,
      tv: null,
      anime: animeR.status === "rejected" ? "upstream unavailable" : null,
    },
  };
  homeMemo = { at: Date.now(), data: result };
  return result;
}

let homeRefreshPromise = null;
let homeCacheReadPromise = null;

function startHomeRefresh(db) {
  if (!homeRefreshPromise) {
    homeRefreshPromise = refreshHome(db)
      .catch((error) => {
        console.error("Background catalogue refresh failed:", error);
        return null;
      })
      .finally(() => { homeRefreshPromise = null; });
  }
  return homeRefreshPromise;
}

async function getHome(db) {
  if (homeMemo.data && Date.now() - homeMemo.at < 60000) return homeMemo.data;
  if (homeCacheReadPromise) return homeCacheReadPromise;

  const pending = (async () => {
    // Coalesce cold-cache reads so concurrent visitors do not each fan out
    // three identical MariaDB queries when the process cache expires.
    const [movies, tv, anime] = await Promise.all([
      cachedByKind(db, "movie"),
      cachedByKind(db, "tv"),
      cachedByKind(db, "anime"),
    ]);
    const hasCachedItems = movies.length + tv.length + anime.length > 0;

    if (hasCachedItems) {
      const result = {
        movies: await filterSuppressed(db, movies),
        tv: await filterSuppressed(db, tv),
        anime: await filterSuppressed(db, groupAnimeItems(anime)),
        generatedAt: Date.now(),
        warming: false,
        stale: true,
        errors: { movies: null, tv: null, anime: null },
      };
      homeMemo = { at: Date.now(), data: result };
      void startHomeRefresh(db);
      return result;
    }

    void startHomeRefresh(db);
    return {
      movies: [],
      tv: [],
      anime: [],
      generatedAt: Date.now(),
      warming: true,
      errors: { movies: null, tv: null, anime: null },
    };
  })();

  homeCacheReadPromise = pending;
  try {
    return await pending;
  } finally {
    if (homeCacheReadPromise === pending) homeCacheReadPromise = null;
  }
}
async function searchAll(db, q, kind) {
  const want = !kind || kind === "all" ? ["movie", "tv", "anime"] : [kind];
  const jobs = [];
  if (want.includes("movie")) jobs.push((async () => {
    const [ytsR, limeR] = await Promise.allSettled([
      ytsList({ query_term: q, limit: "32" }),
      limeSearch(q, 1).then((rels) => limeMovieItems(rels)),
    ]);
    const items = ytsR.status === "fulfilled" ? ytsR.value : [];
    if (limeR.status === "fulfilled") {
      for (const li of limeR.value) {
        const match = items.find((y) => slugify(String(y.title || "").replace(/\(\d{4}\)\s*$/, "")) === li._slug
          && (!li._year || !y.year || Number(y.year) === li._year));
        if (match) {
          for (const m of li.magnets) {
            if (!match.magnets.some((x) => x.hash && m.hash && String(x.hash).toLowerCase() === m.hash)) match.magnets.push(m);
          }
        } else items.push(li);
      }
    }
    for (const it of items) { delete it._slug; delete it._year; }
    return { kind: "movie", items };
  })());
  if (want.includes("tv")) jobs.push((async () => {
    const all = [];
    for (const page of ["1", "2", "3"]) { try { all.push(...(await eztvList({ limit: "100", page }))); } catch (_) {} }
    const needle = q.toLowerCase();
    const releases = all.filter((i) => i.title.toLowerCase().includes(needle)).slice(0, 100);
    // Second TV source: general indexes carry what EZTV doesn't (e.g.
    // Korean/Asian dramas). Seed-sorted LimeTorrents results for the query.
    try {
      const lime = await limeSearch(q, 1);
      for (const rel of lime) {
        // TV category only, and the show part of the release must match the
        // query — otherwise every episode whose title mentions the keyword
        // becomes a junk one-episode "show".
        if (!/tv/i.test(String(rel.category || ""))) continue;
        const pr = parseRelease(rel.title);
        if (!pr) continue;
        const showNeedle = pr.showTitle.toLowerCase();
        if (!showNeedle.includes(needle) && !needle.includes(showNeedle)) continue;
        releases.push({
          title: rel.title,
          magnets: [{ label: rel.size || "LimeTorrents", magnet: rel.magnet, hash: rel.hash, seeds: rel.seeds, peers: rel.peers, size: rel.size, quality: (rel.title.match(/\b(2160p|1080p|720p|480p|4K)\b/i) || [])[1]?.toUpperCase() || "", source: "LimeTorrents" }],
        });
      }
    } catch (_) {}
    const shows = await aggregateEztv(db, releases);
    return { kind: "tv", items: shows };
  })());
  if (want.includes("anime")) jobs.push((async () => {
    const [a, n] = await Promise.allSettled([anilistSearch(q), nyaaSearch(q + " 1080p")]);
    const items = [];
    const anilistHits = a.status === "fulfilled" ? a.value : [];
    const releases = n.status === "fulfilled" ? n.value : [];
    for (const it of anilistHits) {
      if (releases.length) {
        const eps = await animeEpisodeItems(db, it, releases);
        if (eps.length) { it.episodeList = eps; it.episodes = it.episodes || eps.length; it.magnets = []; }
      }
      items.push(it);
    }
    // Releases are usually filed under the romaji title. For the top hits
    // that the user's own query terms didn't group, try their aliases so the
    // episode list still forms instead of leaving an unplayable card.
    const unmatched = anilistHits.filter((it) => !(it.episodeList && it.episodeList.length)).slice(0, 10);
    await Promise.all(unmatched.map(async (it) => {
      for (const alt of (it.altTitles || [])) {
        if (alt.toLowerCase() === String(it.title || "").toLowerCase()) continue;
        try {
          const extra = await nyaaSearch(`${alt} 1080p`);
          if (!extra || !extra.length) continue;
          const eps = await animeEpisodeItems(db, it, extra);
          if (eps.length) { it.episodeList = eps; it.episodes = it.episodes || eps.length; it.magnets = []; break; }
        } catch (_) {}
      }
    }));
    if (releases.length) items.push(...(await groupNyaaByShow(db, releases, anilistHits)));
    return { kind: "anime", items };
  })());
  const settled = await Promise.allSettled(jobs);
  const out = { movie: [], tv: [], anime: [] };
  for (const s of settled) {
    if (s.status !== "fulfilled") continue;
    for (const item of s.value.items) await cacheItem(db, item);
    out[s.value.kind] = await filterSuppressed(db, s.value.kind === "anime" ? groupAnimeItems(s.value.items) : s.value.items);
  }
  return out;
}

async function getItem(db, kind, source, sourceId) {
  const key = `${kind}:${source}:${sourceId}`;
  const cached = rowToItem(await db.prepare("SELECT * FROM catalog_cache WHERE key=?").get(key));
  if (kind === "anime" && source === "anilist-ep") {
    const hasMagnet = (it) => !!it && ((it.magnets || []).some((x) => x && /^magnet:\?/i.test(String(x.magnet || ""))));
    let ep = cached;
    if (!ep) {
      // Legacy episode rows used an anime:ep:<parentKey>:<code> key; find them
      // by source-id suffix instead of falling through to a catalogue search
      // (which returned an unrelated first hit or nothing).
      try {
        const suffix = String(sourceId || "").replace(/[%_]/g, "\\$&");
        ep = rowToItem(await db.prepare("SELECT * FROM catalog_cache WHERE key LIKE ? ESCAPE '\\' ORDER BY updated_at DESC LIMIT 1").get("%:" + suffix));
      } catch (_) {}
    }
    if (ep && hasMagnet(ep)) return ep;
    // Stale rows cached before Nyaa magnets were parsed carry empty magnets.
    // Regroup the AniList parent (numeric source ids) and serve the fresh
    // canonical episode row for this code instead of a dead Play button.
    const parentId = String(sourceId || "").split(":")[0];
    const code = String(sourceId || "").split(":").slice(1).join(":");
    if (/^\d+$/.test(parentId) && code) {
      try {
        const parent = await getItem(db, "anime", "anilist", parentId);
        const entry = parent && (parent.episodeList || []).find((e) => e.code === code);
        if (entry && entry.publicId) {
          const fresh = rowToItem(await db.prepare("SELECT * FROM catalog_cache WHERE public_id=?").get(entry.publicId));
          if (fresh && hasMagnet(fresh)) return fresh;
        }
      } catch (_) {}
    }
    return ep;
  }
  if (kind === "movie" && source === "yts") {
    try {
      const d = await ytsFetchJson(`/movie_details.json?movie_id=${encodeURIComponent(sourceId)}&with_images=true&with_cast=false`);
      const movie = (d.data && d.data.movie) || null;
      if (movie) {
        const it = ytsItem(movie);
        // YTS sometimes puts a TV rating in mpa_rating. When an OMDB key is
        // configured, prefer OMDB's Rated certificate for the IMDb title.
        if (it.imdbId) {
          try {
            const rated = await omdbAgeRating(it.imdbId);
            if (rated) it.ageRating = rated;
          } catch (_) {}
        }
        await cacheItem(db, it);
        return it;
      }
    } catch (_) {}
  }
  if (kind === "anime" && source === "anilist") {
    try {
      const q = `query($id:Int){Media(id:$id,type:ANIME){${ANILIST_FIELDS}}}`;
      const d = await anilistQuery(q, { id: Number(sourceId) });
      if (d.Media) {
        const it = anilistItem(d.Media);
        // Collect a complete episode set, not just the newest RSS page:
        // walk paginated Nyaa HTML search (newest-first, then batch packs and
        // oldest-first for long series), merge SubsPlease's recent feed as a
        // second source, and keep earlier discoveries. Coverage is measured
        // against AniList's episode count (ongoing shows report null, so the
        // highest episode found is the denominator).
        const targetEps = Number(it.episodes) || 0;
        const prevList = [];
        for (const entry of (cached && cached.episodeList) || []) {
          if (entry && entry.code && entry.publicId && (await epRowHasSource(db, entry.publicId))) prevList.push(entry);
        }
        const enumOf = (e) => (e.episode == null || Number(e.episode) >= 9999 ? 9999 : Number(e.episode) || 0);
        let episodeList = [];
        let releases = [];
        const freshCacheUsable = cached && cached.updatedAt && (Date.now() - Number(cached.updatedAt) < 6 * 3600000)
          && prevList.length > 0 && (targetEps ? epWalkSatisfied(prevList, targetEps) : epCoverage(prevList, 0) >= 0.5);
        if (freshCacheUsable) {
          episodeList = prevList;
        } else {
          const seenRel = new Set();
          const pushRels = (list) => {
            for (const rel of list || []) {
              const rk = rel.hash || rel.magnet || rel.title;
              if (rk && !seenRel.has(rk)) { seenRel.add(rk); releases.push(rel); }
            }
          };
          const aliases = [];
          const seenAlias = new Set();
          for (const t of [it.title, ...(it.altTitles || [])]) {
            const base = String(t || "").replace(/\b(?:season|part)\s*\d+\b/gi, "").trim();
            // Dedupe on normalized form so curly/straight-apostrophe dupes of
            // the English title don't eat the romaji alias slot.
            const ak = normalizeName(base);
            if (base && ak && !seenAlias.has(ak)) { seenAlias.add(ak); aliases.push(base); }
          }
          const mergedWithPrev = async fresh => {
            const hashesOf = async pid => {
              try {
                const r = await db.prepare("SELECT meta FROM catalog_cache WHERE public_id=?").get(pid);
                const m = r ? JSON.parse(r.meta || "{}") : {};
                return ((m.magnets || [])).map((x) => String(x.hash || hashFromMagnet(x.magnet || "")).toLowerCase()).filter(Boolean);
              } catch (_) { return []; }
            };
            const freshHashes = new Set();
            for (const e of fresh) for (const h of await hashesOf(e.publicId)) freshHashes.add(h);
            const m = new Map();
            for (const e of prevList) {
              // A previous "Special" built from a range pack that now parses
              // as a batch row shares magnet hashes with the fresh entry;
              // drop the stale mis-parse instead of listing it forever.
              if (e.episode == null && (await hashesOf(e.publicId)).some((h) => freshHashes.has(h))) continue;
              m.set(e.code, e);
            }
            for (const e of fresh) if (e && e.code && e.publicId) m.set(e.code, e);
            return [...m.values()];
          };
          const budget = targetEps ? Math.min(32, Math.max(5, Math.ceil(targetEps / 30) + 3)) : 28;
          pushRels(await nyaaSearchPaged(aliases[0], budget).catch(() => []));
          pushRels(await subspleaseRecentReleases());
          episodeList = await mergedWithPrev(await animeEpisodeItems(db, it, releases));
          if (!epWalkSatisfied(episodeList, targetEps)) {
            pushRels(await nyaaSearchPaged(`${aliases[0]} batch`, 6).catch(() => []));
            pushRels(await nyaaSearchPaged(aliases[0], 12, { sort: "id", order: "asc" }).catch(() => []));
            episodeList = await mergedWithPrev(await animeEpisodeItems(db, it, releases));
          }
          // Source variety passes run on every walk (not just incomplete
          // ones): trusted uploaders (SubsPlease/Erai-raws), dubs in English
          // and other languages (Spanish/Latino dubs live in Nyaa's
          // Non-English category 1_3, not 1_2), and the HorribleSubs archive
          // (HorribleSubs itself shut down in 2020; its releases live here).
          pushRels(await nyaaSearchPaged(aliases[0], 6, { filter: "2" }).catch(() => []));
          pushRels(await nyaaSearchPaged(`${aliases[0]} english dub`, 3, { category: "1_0" }).catch(() => []));
          for (const langQ of ["latino", "castellano", "espanol", "francais", "deutsch", "italiano", "portugues"]) {
            pushRels(await nyaaSearchPaged(`${aliases[0]} ${langQ}`, 2, { category: "1_3" }).catch(() => []));
          }
          pushRels(await nyaaSearchPaged(`horriblesubs ${aliases[0]}`, 4).catch(() => []));
          episodeList = await mergedWithPrev(await animeEpisodeItems(db, it, releases));
          for (const alt of aliases.slice(1, 3)) {
            if (epWalkSatisfied(episodeList, targetEps)) break;
            pushRels(await nyaaSearchPaged(alt, 8).catch(() => []));
            episodeList = await mergedWithPrev(await animeEpisodeItems(db, it, releases));
          }
        }
        if (episodeList.length) {
          it.episodeList = [...episodeList].sort((a, b) => (a.season - b.season) || (enumOf(a) - enumOf(b)) || String(a.code).localeCompare(String(b.code)));
          it.magnets = [];
        } else {
          it.magnets = [...releases]
            .filter((x) => x.magnet)
            .sort((a, b) => (b.seeds || 0) - (a.seeds || 0))
            .slice(0, 24)
            .map((x) => ({ label: x.size || x.source || "Nyaa", magnet: x.magnet, hash: x.hash, seeds: x.seeds, peers: x.peers, size: x.size, quality: "", source: x.source || "Nyaa" }));
          it.episodeList = prevList;
        }
        if (!it.ageRating && cached && cached.ageRating) it.ageRating = cached.ageRating;
        if (!it.ageRating) await enrichAnimeAgeRating(it);
        // AniList trailers are missing for many older titles; resolve a real
        // promo the same way TV shows do instead of linking to a search page.
        if (!it.trailerUrl) {
          try { it.trailerUrl = await findYoutubeTrailer(it.title, "anime"); } catch (_) {}
        }
        await cacheItem(db, it); return it;
      }
    } catch (_) {}
  }
  if (cached) {
    if (!cached.publicId) await cacheItem(db, cached);
    if (kind === "anime" && !(cached.episodeList && cached.episodeList.length) && (!cached.magnets || !cached.magnets.length)) {
      try {
        const n = [...(await nyaaSearchPaged(cached.title, 3).catch(() => [])), ...(await subspleaseRecentReleases())];
        const eps = await animeEpisodeItems(db, cached, n);
        if (eps.length) {
          cached.episodeList = eps;
          cached.magnets = [];
        } else {
          cached.magnets = n.map((x) => ({ label: x.size || x.source || "Nyaa", magnet: x.magnet, hash: x.hash, seeds: x.seeds, peers: x.peers, size: x.size, quality: "", source: x.source || "Nyaa" })).filter((x) => x.magnet).slice(0, 24);
        }
        await cacheItem(db, cached);
      } catch (_) {}
    }
    // Heal missing rating/meta. Episode rows cached before the show gained a
    // rating (e.g. a new show TVMaze hadn't scored yet) would show NR
    // forever; borrow from the parent show row, and let show-level TV rows
    // refetch TVMaze meta when fields are missing.
    try {
      let healed = false;
      if (cached.rating == null || !cached.poster || !cached.year || !(cached.genres && cached.genres.length)) {
        const parent = await parentItem(db, cached);
        if (parent && parent.key !== cached.key) {
          if (cached.rating == null && parent.rating != null) { cached.rating = parent.rating; healed = true; }
          if (!cached.poster && parent.poster) { cached.poster = parent.poster; healed = true; }
          if (!cached.year && parent.year) { cached.year = parent.year; healed = true; }
          if (!(cached.genres && cached.genres.length) && parent.genres && parent.genres.length) { cached.genres = parent.genres; healed = true; }
          if (!cached.overview && parent.overview) { cached.overview = parent.overview; healed = true; }
        }
      }
      const isShowLevelMeta = (cached.episodeList && cached.episodeList.length) || (kind === "tv" && source === "show");
      if (isShowLevelMeta && kind === "tv" && (cached.rating == null || !cached.poster || !cached.year)) {
        const fresh = await tvmazeShowMeta(cached.title).catch(() => null);
        if (fresh) {
          if (cached.rating == null && fresh.rating != null) { cached.rating = normalizeStoredRating(fresh.rating); healed = true; }
          if (!cached.poster && fresh.poster) { cached.poster = fresh.poster; healed = true; }
          if (!cached.year && fresh.year) { cached.year = fresh.year; healed = true; }
          if (!(cached.genres && cached.genres.length) && fresh.genres && fresh.genres.length) { cached.genres = fresh.genres; healed = true; }
          if (!cached.overview && fresh.overview) { cached.overview = fresh.overview; healed = true; }
          if (fresh.tvmazeId && !cached.tvmazeId) { cached.tvmazeId = fresh.tvmazeId; healed = true; }
          if (fresh.imdbId && !cached.imdbId) { cached.imdbId = fresh.imdbId; healed = true; }
        }
      }
      if (healed) await cacheItem(db, cached);
    } catch (_) {}
    // Show-level rows (grouped TV, AniList/nyaa-show anime) get a real trailer
    // resolved once and persisted. Episode rows inherit the show's link in
    // the UI via the show page, so they are skipped here.
    const isShowLevel = (cached.episodeList && cached.episodeList.length) || (kind === "anime" && source === "anilist") || (kind === "tv" && source === "show");
    if (isShowLevel && !cached.trailerUrl && (kind === "tv" || kind === "anime")) {
      try {
        const url = await findYoutubeTrailer(cached.title, kind);
        if (url) { cached.trailerUrl = url; await cacheItem(db, cached); }
      } catch (_) {}
    }
    return cached;
  }
  if (kind === "anime" && source === "nyaa") {
    // Legacy raw-release rows are never resurrected as-is: group the release
    // into its parsed show so even an old bookmark lands on a clean title
    // with an episode list, not a filename.
    const n = await nyaaSearch(String(sourceId)).catch(() => []);
    const rel = (n || []).find((x) => x.hash === String(sourceId)) || (n || [])[0];
    if (rel) {
      const p = parseAnimeRelease(rel.title);
      const shell = { key: `anime:nyaa-show:${p ? p.slug : slugify(rel.title)}`, title: p ? p.showTitle : rel.title, altTitles: [], sourceId: p ? p.slug : slugify(rel.title) };
      const episodeList = await animeEpisodeItems(db, shell, [rel]);
      const it = {
        key: shell.key, kind: "anime", source: "nyaa-show", sourceId: shell.sourceId,
        title: shell.title, year: null, poster: null, backdrop: null,
        overview: "", rating: null, ageRating: null, genres: [],
        episodes: episodeList.length || 1, magnets: [], episodeList,
      };
      if (!episodeList.length) it.magnets = [{ label: rel.size || "Nyaa", magnet: rel.magnet, hash: rel.hash, seeds: rel.seeds, peers: rel.peers, size: rel.size, quality: "", source: "Nyaa" }];
      await cacheItem(db, it);
      return it;
    }
    return null;
  }
  const found = await searchAll(db, String(sourceId), kind);
  const list = found[kind] || [];
  return list.find((i) => String(i.sourceId) === String(sourceId)) || list[0] || null;
}

// Sibling episode list for an episode row, read straight from its parent
// show's cached row (TV grouped shows and anime parents alike).
async function parentItem(db, item) {
  if (!item || !item.key) return null;
  let parentKey = null;
  if (item.kind === "tv" && item.source === "eztv") {
    const parts = String(item.key).split(":");
    if (parts.length >= 4) parentKey = `tv:show:${parts[2]}`;
  } else if (item.source === "anilist-ep") {
    if (String(item.key).startsWith("anime:anilist-ep:")) {
      parentKey = `anime:anilist:${String(item.sourceId || "").split(":")[0]}`;
    } else if (String(item.key).startsWith("anime:ep:")) {
      const rest = String(item.key).slice("anime:ep:".length);
      parentKey = rest.slice(0, rest.lastIndexOf(":"));
    }
  }
  if (!parentKey) return null;
  try {
    const row = await db.prepare("SELECT * FROM catalog_cache WHERE key=?").get(parentKey);
    return rowToItem(row);
  } catch (_) { return null; }
}
async function parentEpisodeList(db, item) {
  const parent = await parentItem(db, item);
  return (parent && parent.episodeList) || [];
}
// Annotate history rows with their parent show context so Continue Watching
// can group episodes under the show instead of listing single episodes.
async function enrichHistory(db, rows) {
  for (const r of rows || []) {
    r.showId = null; r.showTitle = null; r.showPoster = null;
    r.season = null; r.episode = null; r.epLabel = null;
    try {
      const row = await db.prepare("SELECT * FROM catalog_cache WHERE public_id=?").get(r.item_key);
      const item = rowToItem(row);
      if (!item) continue;
      r.season = item.season ?? null;
      r.episode = item.episode ?? null;
      if (item.episode != null) r.epLabel = item.season ? `S${item.season} E${item.episode}` : `E${item.episode}`;
      else if (item.rangeFrom) r.epLabel = `E${item.rangeFrom}–${item.rangeTo}`;
      const parent = await parentItem(db, item);
      if (parent && parent.key !== item.key) {
        r.showId = parent.publicId || null;
        r.showTitle = parent.title || null;
        r.showPoster = parent.publicId && parent.poster ? `/api/image?id=${encodeURIComponent(parent.publicId)}` : (r.poster || null);
      }
    } catch (_) {}
  }
  return rows;
}
function sortedEpisodeEntries(list) {
  const num = (e) => (e.episode == null || Number(e.episode) >= 9999 ? 9999 : Number(e.episode) || 0);
  return [...(list || [])].filter((e) => e && e.publicId).sort((a, b) =>
    (Number(a.season) || 0) - (Number(b.season) || 0) || num(a) - num(b) || String(a.code || "").localeCompare(String(b.code || "")));
}
// Next episode after the one being watched. effectiveEpisode is the virtual
// pack episode (?ep=N) when the played row is a pack; otherwise the row's
// own episode number is used.
async function nextEpisodeFor(db, item, effectiveEpisode) {
  const list = sortedEpisodeEntries(await parentEpisodeList(db, item));
  if (!list.length || !item) return null;
  const wantEp = effectiveEpisode != null && Number(effectiveEpisode) > 0 ? Number(effectiveEpisode) : Number(item.episode);
  let idx = list.findIndex((e) => e.publicId === item.publicId && (effectiveEpisode == null || Number(e.episode) === wantEp));
  if (idx < 0) idx = list.findIndex((e) => Number(e.episode) === wantEp && Number(e.season || 0) === Number(item.season || 0));
  if (idx < 0) return null;
  // Skip same-episode duplicates (a pack row and the numbered single for its
  // first episode sort adjacently; autoplay should move forward, not replay).
  while (idx + 1 < list.length && Number(list[idx + 1].episode) === wantEp && Number(list[idx + 1].season || 0) === Number(item.season || 0)) idx++;
  if (idx >= list.length - 1) return null;
  const n = list[idx + 1];
  return {
    publicId: n.publicId, season: n.season ?? null, episode: n.episode ?? null,
    fileEpisode: n.fileEpisode ?? null, code: n.code || null, label: n.label || null, title: n.title || "",
  };
}

async function getItemByPublicId(db, publicId, effectiveEpisode) {
  const pid = String(publicId || "").trim();
  if (!/^[A-Za-z0-9_-]{16,80}$/.test(pid)) return null;
  const row = await db.prepare("SELECT * FROM catalog_cache WHERE public_id=?").get(pid);
  if (!row) return null;
  let item = await getItem(db, row.kind, row.source, row.source_id);
  // A public id addresses its cache row directly: if resolution wandered to a
  // different row (search fallback), serve the addressed row instead. A healed
  // episode row (same kind/source_id, canonical key) is the same row, keep it.
  if (item && row.key && item.key && item.key !== row.key && !(item.kind === row.kind && String(item.sourceId) === String(row.source_id))) item = rowToItem(row);
  if (item && !item.publicId) {
    item.publicId = pid;
    await cacheItem(db, item);
  }
  if (item) {
    if (await isSuppressedTitle(db, item.title)) return null;
    try { item.nextEpisode = await nextEpisodeFor(db, item, effectiveEpisode); } catch (_) { item.nextEpisode = null; }
  }
  return item;
}

async function resolveKeyToPublicId(db, key) {
  const k = String(key || "").trim();
  if (!k.includes(":")) return null;
  const row = await db.prepare("SELECT * FROM catalog_cache WHERE key=?").get(k);
  if (!row) return null;
  if (row.public_id) return row.public_id;
  const item = rowToItem(row);
  await cacheItem(db, item);
  return item.publicId || null;
}

async function cachedByIds(db, ids) {
  const out = [];
  for (const id of ids || []) {
    if (!id) continue;
    let row = null;
    try { row = await db.prepare("SELECT * FROM catalog_cache WHERE public_id=?").get(id); } catch (_) {}
    if (!row) continue;
    const it = rowToItem(row);
    if (it) out.push(it);
  }
  return out;
}

module.exports = { getHome, browseCatalog, searchAll, getItem, getItemByPublicId, resolveKeyToPublicId, cacheItem, magnetFromHash, hashFromMagnet, aggregateEztv, eztvList, parseRelease, resolveStreamSource, resolveStreamInfo, sourceIdForMagnet, magnetForSource, bestMagnet, sourceEntry, parseAnimeRelease, animeEpisodeItems, cachedByIds, nextEpisodeFor, parentEpisodeList, parentItem, enrichHistory, groupAnimeItems, withAnimeSiblings, animeSeasonParse };