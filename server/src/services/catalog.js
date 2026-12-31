/* SPDX-License-Identifier: GPL-3.0-or-later */

import crypto from "node:crypto";
import config from "../config/index.js";
import { normalizeName, slugify, parseRelease, parseJikanAge, normalizeStoredRating, cleanNyaaQuery, parseAnimeRelease, animeTitles, releaseMatchesTitle, dubTagsForTitle, animeSeasonParse, animeBaseKey } from "./catalog/normalizers.js";
import { createYtsProvider } from "./catalog/providers/yts.js";
import { createInternetArchiveProvider } from "./catalog/providers/internetArchive.js";
import { createNyaaProvider } from "./catalog/providers/nyaa.js";
import { createAniListProvider } from "./catalog/providers/anilist.js";
import { createMetadataProviders } from "./catalog/providers/metadata.js";
import { createEztvProvider } from "./catalog/providers/eztv.js";
import { createLimeTorrentsProvider } from "./catalog/providers/limeTorrents.js";
import { createTorrentFunkProvider } from "./catalog/providers/torrentFunk.js";
import { createSolidTorrentsProvider } from "./catalog/providers/solidTorrents.js";
import { createAnimeToshoProvider } from "./catalog/providers/animeTosho.js";
import { createTvAggregator } from "./catalog/tvAggregation.js";
import { createVidsrcProvider } from "./catalog/providers/vidsrc.js";
import { createTwoEmbedProvider } from "./catalog/providers/twoEmbed.js";
import { createVidlinkProvider } from "./catalog/providers/vidlink.js";
import { createVidcoreProvider } from "./catalog/providers/vidcore.js";
import { createVidfastProvider } from "./catalog/providers/vidfast.js";
import { createGlodlsProvider } from "./catalog/providers/glodls.js";
import { createPirateBayProvider } from "./catalog/providers/pirateBay.js";
import { createRarbgProvider } from "./catalog/providers/rarbg.js";
import { create1337xProvider } from "./catalog/providers/1337x.js";
import { createTorrentGalaxyProvider } from "./catalog/providers/torrentGalaxy.js";
import { createKickassTorrentsProvider } from "./catalog/providers/kickassTorrents.js";
import { createTraktProvider } from "./catalog/providers/trakt.js";
import { createTvdbProvider } from "./catalog/providers/tvdb.js";
import { createWatchmodeProvider } from "./catalog/providers/watchmode.js";
import { createFilemoonProvider } from "./catalog/providers/filemoon.js";
import { createStreamtapeProvider } from "./catalog/providers/streamtape.js";
import { createUqloadProvider } from "./catalog/providers/uqload.js";
import { createDoodstreamProvider } from "./catalog/providers/doodstream.js";
import { createStreamwishProvider } from "./catalog/providers/streamwish.js";
import { createMultistreamProvider } from "./catalog/providers/multistream.js";
import { createEmbedwaveProvider } from "./catalog/providers/embedwave.js";
import { createTorrentquestProvider } from "./catalog/providers/torrentquest.js";
import { createExtProvider } from "./catalog/providers/ext.js";
import { createBitsearchProvider } from "./catalog/providers/bitsearch.js";
import { createStreamSBProvider } from "./catalog/providers/streamSB.js";
import { createStreamHubProvider } from "./catalog/providers/streamHub.js";
import { createEttvProvider } from "./catalog/providers/ettv.js";
import { createMethstreamsProvider } from "./catalog/providers/methstreams.js";
import { createStreameastProvider } from "./catalog/providers/streameast.js";
import { createRushstreamsProvider } from "./catalog/providers/rushstreams.js";
import { createSportsAggregator } from "./catalog/sportsAggregation.js";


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
    JSON.stringify({ magnets: item.magnets || [], episodes: item.episodes || null, format: item.format || null, runtime: item.runtime ?? null, duration: item.duration ?? null, episodeList: item.episodeList || [], network: item.network || null, showStatus: item.showStatus || null, tvmazeId: item.tvmazeId || null, tvdbId: item.tvdbId || null, ageRating: item.ageRating || null, imdbId: item.imdbId || null, trailerUrl: item.trailerUrl || null, backdrop: item.backdrop || null, logo: item.logo || null, banner: item.banner || null, tmdbId: item.tmdbId || null, rtCriticsScore: item.rtCriticsScore ?? null, rtCriticsRating: item.rtCriticsRating || null, rtAudienceScore: item.rtAudienceScore ?? null, rtAudienceRating: item.rtAudienceRating || null, season: item.season ?? null, episode: item.episode ?? null, rangeFrom: item.rangeFrom ?? null, rangeTo: item.rangeTo ?? null, idMal: item.idMal || null, altTitles: item.altTitles || [], wikidataId: item.wikidataId || null, wikidataUrl: item.wikidataUrl || null, wikipediaUrl: item.wikipediaUrl || null, countries: item.countries || [], directors: item.directors || [], cast: item.cast || [] }),
    Date.now()
  );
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
    episodeList: (meta.episodeList || []).map((e) => (e && Number(e.episode) >= 9999 ? { ...e, episode: null } : e)), network: meta.network || null, showStatus: meta.showStatus || null, tvmazeId: meta.tvmazeId || null, tvdbId: meta.tvdbId || null,
    ageRating: meta.ageRating || null, imdbId: meta.imdbId || null, trailerUrl: meta.trailerUrl || null, backdrop: meta.backdrop || null, logo: meta.logo || null, banner: meta.banner || null, tmdbId: meta.tmdbId || null, rtCriticsScore: meta.rtCriticsScore ?? null, rtCriticsRating: meta.rtCriticsRating || null, rtAudienceScore: meta.rtAudienceScore ?? null, rtAudienceRating: meta.rtAudienceRating || null, season: meta.season ?? null, episode: meta.episode ?? null, rangeFrom: meta.rangeFrom ?? null, rangeTo: meta.rangeTo ?? null, idMal: meta.idMal || null, altTitles: meta.altTitles || [], wikidataId: meta.wikidataId || null, wikidataUrl: meta.wikidataUrl || null, wikipediaUrl: meta.wikipediaUrl || null, countries: meta.countries || [], directors: meta.directors || [], cast: meta.cast || [], updatedAt: row.updated_at || null };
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
const { ytsFetchJson, ytsItem, ytsList, ytsListPages, ytsRtMeta, enrichMovieMeta } = createYtsProvider({
  config,
  fetchJson,
  magnetFromHash,
  cleanAgeRating,
  youtubeTrailerUrl,
});
const { archiveSearch } = createInternetArchiveProvider({
  fetchJson,
  magnetFromHash,
  decodeEntities,
});
const { nyaaSearch, nyaaSearchPaged, subspleaseRecentReleases } = createNyaaProvider({
  fetchText,
  decodeEntities,
  magnetFromHash,
  hashFromMagnet,
  cleanNyaaQuery,
});
const { anilistTrending, anilistTrendingPages, anilistSearch } = createAniListProvider({
  fetchText,
  decodeEntities,
  youtubeTrailerUrl,
});
const { tvmazeShowMeta, cinemetaMeta, enrichPublicMetadata, findYoutubeTrailer, tvmazeEpisodeMeta, enrichAnimeAgeRating, omdbAgeRating } = createMetadataProviders({
  config,
  fetchJson,
  fetchText,
  normalizeName,
  decodeEntities,
  youtubeTrailerUrl,
  parseJikanAge,
  cleanAgeRating,
});
const { eztvList } = createEztvProvider({ fetchJson, magnetFromHash, hashFromMagnet });
const { search: ettvSearch } = createEttvProvider({ fetchJson, fetchText, magnetFromHash, hashFromMagnet });

const methstreamsProvider = createMethstreamsProvider({ fetchText });
const streameastProvider = createStreameastProvider({ fetchText });
const rushstreamsProvider = createRushstreamsProvider({ fetchText });
const { listLiveAndRecent: sportsLiveAndRecent, getSourcesForEvent: sportsSourcesForEvent } = createSportsAggregator({
  providers: [methstreamsProvider, streameastProvider, rushstreamsProvider],
});
const { limeSearch, limeMovieItems } = createLimeTorrentsProvider({
  fetchText,
  decodeEntities,
  magnetFromHash,
  slugify,
});
const { search: torrentFunkSearch } = createTorrentFunkProvider({ fetchJson, magnetFromHash, hashFromMagnet });
const { search: solidSearch } = createSolidTorrentsProvider({ fetchJson, magnetFromHash, hashFromMagnet });
const { search: animeToshoSearch } = createAnimeToshoProvider({ fetchJson, magnetFromHash, hashFromMagnet });
const { aggregateEztv } = createTvAggregator({
  parseRelease,
  hashFromMagnet,
  rowToItem,
  cacheItem,
  normalizeStoredRating,
  tvmazeShowMeta,
  findYoutubeTrailer,
  omdbAgeRating,
  tvmazeEpisodeMeta,
});

// VidSrc family streaming providers
const { getAllMovieSources, getAllTvSources, getAllProviders: getVidsrcProviders } = createVidsrcProvider({
  config,
  fetchJson,
});
const { getMovieSources: getTwoEmbedMovieSources, getTvSources: getTwoEmbedTvSources } = createTwoEmbedProvider({
  fetchJson,
});
const { getMovieSources: getVidlinkMovieSources, getTvSources: getVidlinkTvSources } = createVidlinkProvider({
  fetchJson,
});
const { getMovieSources: getVidcoreMovieSources, getTvSources: getVidcoreTvSources } = createVidcoreProvider({
  fetchJson,
});
const { getMovieSources: getVidfastMovieSources, getTvSources: getVidfastTvSources } = createVidfastProvider({
  fetchJson,
});

// Additional streaming providers
const { search: filemoonSearch, getMovieSources: getFilemoonMovieSources, getTvSources: getFilemoonTvSources, getAllProviders: getFilemoonProviders } = createFilemoonProvider({
  fetchJson,
  fetchText,
});
const { search: streamtapeSearch, getMovieSources: getStreamtapeMovieSources, getTvSources: getStreamtapeTvSources, getAllProviders: getStreamtapeProviders } = createStreamtapeProvider({
  fetchJson,
  fetchText,
});
const { search: uqloadSearch, getMovieSources: getUqloadMovieSources, getTvSources: getUqloadTvSources, getAllProviders: getUqloadProviders } = createUqloadProvider({
  fetchJson,
  fetchText,
});
const { search: doodstreamSearch, getMovieSources: getDoodstreamMovieSources, getTvSources: getDoodstreamTvSources, getAllProviders: getDoodstreamProviders } = createDoodstreamProvider({
  fetchJson,
  fetchText,
});
const { search: streamwishSearch, getMovieSources: getStreamwishMovieSources, getTvSources: getStreamwishTvSources, getAllProviders: getStreamwishProviders } = createStreamwishProvider({
  fetchJson,
  fetchText,
});
const { getMovieSources: getMultistreamMovieSources, getTvSources: getMultistreamTvSources, getAllProviders: getMultistreamProviders } = createMultistreamProvider({
  fetchJson,
  fetchText,
});
const { getMovieSources: getEmbedwaveMovieSources, getTvSources: getEmbedwaveTvSources, getAllProviders: getEmbedwaveProviders } = createEmbedwaveProvider({
  fetchJson,
  fetchText,
});
const { search: streamSBSearch, getSources: getStreamSBSources } = createStreamSBProvider({
  fetchJson,
  fetchText,
});
const { search: streamHubSearch, getSources: getStreamHubSources } = createStreamHubProvider({
  fetchJson,
});

// Additional torrent providers
const { glodlsList, glodlsSearch } = createGlodlsProvider({
  fetchJson,
  magnetFromHash,
  hashFromMagnet,
});
const { pirateBaySearch } = createPirateBayProvider({
  fetchJson,
  fetchText,
  magnetFromHash,
  hashFromMagnet,
});
const { rarbgList, rarbgSearch } = createRarbgProvider({
  fetchJson,
  magnetFromHash,
  hashFromMagnet,
});
const { x1337Search } = create1337xProvider({
  fetchJson,
  fetchText,
  magnetFromHash,
  hashFromMagnet,
});
const { torrentGalaxySearch } = createTorrentGalaxyProvider({
  fetchJson,
  magnetFromHash,
  hashFromMagnet,
});
const { kickassSearch } = createKickassTorrentsProvider({
  fetchJson,
  magnetFromHash,
  hashFromMagnet,
});

// New torrent providers
const { search: torrentquestSearch, searchByImdb: torrentquestByImdb, searchByTmdb: torrentquestByTmdb } = createTorrentquestProvider({
  fetchJson,
  magnetFromHash,
  hashFromMagnet,
});
const { search: extSearch, searchByImdb: extByImdb } = createExtProvider({
  fetchJson,
  fetchText,
  magnetFromHash,
  hashFromMagnet,
});
const { search: bitsearchSearch, searchByImdb: bitsearchByImdb } = createBitsearchProvider({
  fetchJson,
  fetchText,
  magnetFromHash,
  hashFromMagnet,
});

// Metadata providers
const { traktMovieMeta, traktTvMeta } = createTraktProvider({
  config,
  fetchJson,
});
const { tvdbShowMeta, tvdbEpisodeMeta } = createTvdbProvider({
  config,
  fetchJson,
});
const { watchmodeMovieMeta, watchmodeTvMeta, watchmodeSearch } = createWatchmodeProvider({
  config,
  fetchJson,
});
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
const BROWSE_GENRES = new Set([
  "Action", "Adventure", "Animation", "Comedy", "Crime", "Documentary",
  "Drama", "Family", "Fantasy", "Horror", "Mystery", "Romance",
  "Sci-Fi", "Thriller", "War", "Western",
]);
function normalizeBrowseFilters(filters = {}) {
  const rawGenre = String(filters.genre || "").trim();
  const genre = [...BROWSE_GENRES].find((value) => value.toLowerCase() === rawGenre.toLowerCase()) || "";
  const rawDecade = Number(filters.decade);
  const decade = Number.isInteger(rawDecade) && rawDecade >= 1920 && rawDecade <= 2090 && rawDecade % 10 === 0
    ? rawDecade
    : 0;
  const rawMinRating = Number(filters.minRating);
  const minRating = Number.isFinite(rawMinRating) && rawMinRating >= 6 && rawMinRating <= 10 ? rawMinRating : 0;
  const allowedSorts = new Set(["updated", "year", "rating", "title"]);
  const sort = allowedSorts.has(String(filters.sort || "")) ? String(filters.sort) : "updated";
  return { genre, decade, minRating, sort };
}
function browseOrder(sort) {
  if (sort === "year") return "CAST(year AS INTEGER) DESC, LOWER(title) ASC";
  if (sort === "rating") return "rating DESC, LOWER(title) ASC";
  if (sort === "title") return "LOWER(title) ASC";
  return "updated_at DESC, LOWER(title) ASC";
}
async function cachedSlice(db, kind, offset, limit, filters = {}) {
  const normalized = normalizeBrowseFilters(filters);
  const where = ["kind=?"];
  const params = [kind];
  if (kind === "tv") where.push("source='show'");
  if (kind === "anime") where.push("source='anilist'");
  if (normalized.genre) {
    where.push("genres LIKE ?");
    params.push(`%"${normalized.genre}"%`);
  }
  if (normalized.decade) {
    where.push("CAST(year AS INTEGER) >= ? AND CAST(year AS INTEGER) < ?");
    params.push(normalized.decade, normalized.decade + 10);
  }
  if (normalized.minRating) {
    where.push("rating >= ?");
    params.push(normalized.minRating);
  }
  params.push(limit, offset);
  let rows = await db.prepare(
    `SELECT * FROM catalog_cache WHERE ${where.join(" AND ")} ORDER BY ${browseOrder(normalized.sort)} LIMIT ? OFFSET ?`
  ).all(...params);
  if (!rows.length && kind === "anime" && offset === 0 && !normalized.genre && !normalized.decade) {
    rows = await db.prepare(
      `SELECT * FROM catalog_cache WHERE kind='anime' AND source='nyaa-show' ORDER BY ${browseOrder(normalized.sort)} LIMIT ? OFFSET ?`
    ).all(limit, offset);
  }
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
async function browseCatalog(db, kind, page, limit, filters = {}) {
  const k = kind === "movies" ? "movie" : kind;
  const pg = Math.max(1, Math.floor(Number(page) || 1));
  const lim = Math.min(60, Math.max(1, Math.floor(Number(limit) || 48)));
  const offset = (pg - 1) * lim;
  const normalized = normalizeBrowseFilters(filters);

  // Filter and sort in SQL before pagination so each page is a real slice of
  // the selected catalogue, not a filtered subset of an unrelated A-Z page.
  const cached = await cachedSlice(db, k, offset, lim + 1, normalized);
  if (cached.length) {
    const visible = await filterSuppressed(db, k === "anime" ? groupAnimeItems(cached) : cached);
    return { kind: k, page: pg, limit: lim, hasMore: cached.length > lim, items: visible.slice(0, lim) };
  }
  // A cache miss can still occur on a fresh install or before that page
  // has been ingested. Preserve the provider fallback for that case.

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
  let visible = await filterSuppressed(db, k === "anime" ? groupAnimeItems(items) : items);
  if (normalized.genre) visible = visible.filter((item) => (item.genres || []).some((value) => String(value).toLowerCase() === normalized.genre.toLowerCase()));
  if (normalized.decade) visible = visible.filter((item) => Number(item.year) >= normalized.decade && Number(item.year) < normalized.decade + 10);
  if (normalized.minRating) visible = visible.filter((item) => Number(item.rating) >= normalized.minRating);
  if (normalized.sort === "year") visible.sort((a, b) => (Number(b.year) || 0) - (Number(a.year) || 0));
  else if (normalized.sort === "rating") visible.sort((a, b) => (Number(b.rating) || 0) - (Number(a.rating) || 0));
  else if (normalized.sort === "title") visible.sort((a, b) => String(a.title || "").localeCompare(String(b.title || "")));
  else visible.sort((a, b) => (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0));
  return { kind: k, page: pg, limit: lim, hasMore: items.length >= lim, items: visible.slice(0, lim) };
}

let homeMemo = { at: 0, data: null };
// DMCA suppression registry: exact-title entries (inserted by the operator
// after a valid notice) are removed from search/browse/home results and
// their detail/playback resolution returns nothing.
let suppressionCache = { at: 0, set: new Set() };
async function suppressedTitleSet(db) {
  if (Date.now() - suppressionCache.at < 60000) return suppressionCache.set;
  const set = new Set();
  for (const row of await db.prepare("SELECT match_text FROM dmca_suppressions LIMIT 2000").all()) {
    set.add(normalizeName(String(row.match_text || "").replace(/\(\d{4}\)\s*$/, "")));
  }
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
    const [movies, tv, anime, genreMovies] = await Promise.all([
      cachedByKind(db, "movie"),
      cachedByKind(db, "tv"),
      cachedByKind(db, "anime"),
      cachedSlice(db, "movie", 0, 240, { sort: "updated" }),
    ]);
    const hasCachedItems = movies.length + tv.length + anime.length > 0;

    if (hasCachedItems) {
      const result = {
        movies: await filterSuppressed(db, movies),
        genreMovies: await filterSuppressed(db, genreMovies),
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
      genreMovies: [],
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
    const [ytsR, limeR, archiveR, funkR, solidR] = await Promise.allSettled([
      ytsList({ query_term: q, limit: "32" }),
      limeSearch(q, 1).then((rels) => limeMovieItems(rels)),
      archiveSearch(q),
      torrentFunkSearch(q, "movies").then((rels) => limeMovieItems(rels.map((rel) => ({ ...rel, category: "Movies" })))).catch(() => []),
      solidSearch(q, 2).then((rels) => limeMovieItems(rels.map((rel) => ({ ...rel, category: "Movies" })))).catch(() => []),
    ]);
    const items = ytsR.status === "fulfilled" ? ytsR.value : [];
    const extraMovies = [];
    if (limeR.status === "fulfilled") extraMovies.push(...limeR.value);
    if (funkR.status === "fulfilled") extraMovies.push(...funkR.value);
    if (solidR.status === "fulfilled") extraMovies.push(...solidR.value);
    for (const li of extraMovies) {
      const match = items.find((y) => slugify(String(y.title || "").replace(/\(\d{4}\)\s*$/, "")) === li._slug
        && (!li._year || !y.year || Number(y.year) === li._year));
      if (match) {
        for (const m of li.magnets) {
          if (!match.magnets.some((x) => x.hash && m.hash && String(x.hash).toLowerCase() === m.hash)) match.magnets.push(m);
        }
      } else items.push(li);
    }
    if (archiveR.status === "fulfilled") {
      for (const archiveItem of archiveR.value) {
        // Only combine provider records when IA supplies the same stable IMDb
        // identifier. Title/slug similarity is not enough to prove identity.
        const imdbId = String(archiveItem.imdbId || "").toLowerCase();
        const match = imdbId
          ? items.find((item) => String(item.imdbId || "").toLowerCase() === imdbId)
          : null;
        if (match) {
          if (!Array.isArray(match.magnets)) match.magnets = [];
          for (const source of archiveItem.magnets || []) {
            if (!match.magnets.some((existing) => existing.hash && source.hash
              && String(existing.hash).toLowerCase() === String(source.hash).toLowerCase())) {
              match.magnets.push(source);
            }
          }
        } else if (!items.some((item) => item.source === "internetarchive"
          && String(item.sourceId) === String(archiveItem.sourceId))) {
          items.push(archiveItem);
        }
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
    const tvIndexes = await Promise.allSettled([
      limeSearch(q, 1),
      torrentFunkSearch(q, "tv"),
      solidSearch(q, 3),
    ]);
    for (const settled of tvIndexes) {
      if (settled.status !== "fulfilled") continue;
      for (const rel of settled.value) {
        // Lime rows are category-tagged. JSON indexes are already category-filtered.
        if (rel.category && !/tv/i.test(String(rel.category))) continue;
        const pr = parseRelease(rel.title);
        if (!pr) continue;
        const showNeedle = pr.showTitle.toLowerCase();
        if (!showNeedle.includes(needle) && !needle.includes(showNeedle)) continue;
        releases.push({
          title: rel.title,
          magnets: [{ label: rel.size || rel.source || "index", magnet: rel.magnet, hash: rel.hash, seeds: rel.seeds, peers: rel.peers, size: rel.size, quality: rel.quality || "", source: rel.source || "index" }],
        });
      }
    }
    const shows = await aggregateEztv(db, releases);
    return { kind: "tv", items: shows };
  })());
  if (want.includes("anime")) jobs.push((async () => {
    const [a, n, tosho, funkAnime] = await Promise.allSettled([
      anilistSearch(q),
      nyaaSearch(q + " 1080p"),
      animeToshoSearch(q),
      torrentFunkSearch(q, "anime"),
    ]);
    const items = [];
    const anilistHits = a.status === "fulfilled" ? a.value : [];
    const releases = [];
    const seenHashes = new Set();
    for (const batch of [n, tosho, funkAnime]) {
      if (batch.status !== "fulfilled") continue;
      for (const rel of batch.value || []) {
        const hash = String(rel.hash || "").toLowerCase();
        if (hash && seenHashes.has(hash)) continue;
        if (hash) seenHashes.add(hash);
        releases.push(rel);
      }
    }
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
      const d = await ytsFetchJson(`/movie_details.json?movie_id=${encodeURIComponent(sourceId)}&with_images=true&with_cast=false&with_rt_ratings=true`);
      const movie = (d.data && d.data.movie) || null;
      if (movie) {
        const it = ytsItem(movie);
        // YTS sometimes puts a TV rating in mpa_rating. When an OMDB key is
        // configured, prefer OMDB's Rated certificate for the IMDb title.
        if (it.imdbId) {
          const cinemeta = await cinemetaMeta("movie", it.imdbId);
          if (cinemeta) {
            if (!it.poster) it.poster = cinemeta.poster;
            if (!it.backdrop) it.backdrop = cinemeta.backdrop;
            if (!it.logo) it.logo = cinemeta.logo;
            if (!it.overview) it.overview = cinemeta.overview;
            if (it.rating == null && cinemeta.rating != null) it.rating = cinemeta.rating;
            if (!it.year) it.year = cinemeta.year;
            if (!(it.genres && it.genres.length) && cinemeta.genres.length) it.genres = cinemeta.genres;
            if (!it.runtime) it.runtime = cinemeta.runtime;
          }
          try {
            const rated = await omdbAgeRating(it.imdbId);
            if (rated) it.ageRating = rated;
          } catch (_) {}
          if (it.rtCriticsScore == null) {
            const rt = await ytsRtMeta(it.imdbId);
            if (rt) {
              it.rtCriticsScore = rt.rtCriticsScore;
              it.rtCriticsRating = rt.rtCriticsRating;
              it.rtAudienceScore = rt.rtAudienceScore;
              it.rtAudienceRating = rt.rtAudienceRating;
            }
          }
        }
        await enrichPublicMetadata(it, "movie").catch(() => false);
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
      if (kind === "movie" && cached.imdbId && (!cached.poster || !cached.backdrop || !cached.logo || !cached.banner || cached.rtCriticsScore == null || cached.rtAudienceScore == null)) {
        const fresh = await enrichMovieMeta(cached).catch(() => null);
        if (fresh) {
          if (!cached.poster && fresh.poster) { cached.poster = fresh.poster; healed = true; }
          if (!cached.backdrop && fresh.backdrop) { cached.backdrop = fresh.backdrop; healed = true; }
          if (!cached.logo && fresh.logo) { cached.logo = fresh.logo; healed = true; }
          if (!cached.banner && fresh.banner) { cached.banner = fresh.banner; healed = true; }
          if (!cached.tmdbId && fresh.tmdbId) { cached.tmdbId = fresh.tmdbId; healed = true; }
          if (!cached.overview && fresh.overview) { cached.overview = fresh.overview; healed = true; }
          if (cached.rating == null && fresh.rating != null) { cached.rating = fresh.rating; healed = true; }
          if (!cached.year && fresh.year) { cached.year = fresh.year; healed = true; }
          if (!cached.runtime && fresh.runtime) { cached.runtime = fresh.runtime; healed = true; }
          if (!(cached.genres && cached.genres.length) && fresh.genres && fresh.genres.length) { cached.genres = fresh.genres; healed = true; }
        }
        const cinemeta = await cinemetaMeta("movie", cached.imdbId).catch(() => null);
        if (cinemeta) {
          if (!cached.poster && cinemeta.poster) { cached.poster = cinemeta.poster; healed = true; }
          if (!cached.backdrop && cinemeta.backdrop) { cached.backdrop = cinemeta.backdrop; healed = true; }
          if (!cached.logo && cinemeta.logo) { cached.logo = cinemeta.logo; healed = true; }
          if (!cached.overview && cinemeta.overview) { cached.overview = cinemeta.overview; healed = true; }
          if (cached.rating == null && cinemeta.rating != null) { cached.rating = cinemeta.rating; healed = true; }
          if (!cached.year && cinemeta.year) { cached.year = cinemeta.year; healed = true; }
          if (!(cached.genres && cached.genres.length) && cinemeta.genres && cinemeta.genres.length) { cached.genres = cinemeta.genres; healed = true; }
          if (!cached.runtime && cinemeta.runtime) { cached.runtime = cinemeta.runtime; healed = true; }
        }
        if (cached.source === "yts" && (cached.rtCriticsScore == null || cached.rtAudienceScore == null)) {
          const rt = await ytsRtMeta(cached.imdbId).catch(() => null);
          if (rt) {
            if (cached.rtCriticsScore == null && rt.rtCriticsScore != null) { cached.rtCriticsScore = rt.rtCriticsScore; healed = true; }
            if (!cached.rtCriticsRating && rt.rtCriticsRating) { cached.rtCriticsRating = rt.rtCriticsRating; healed = true; }
            if (cached.rtAudienceScore == null && rt.rtAudienceScore != null) { cached.rtAudienceScore = rt.rtAudienceScore; healed = true; }
            if (!cached.rtAudienceRating && rt.rtAudienceRating) { cached.rtAudienceRating = rt.rtAudienceRating; healed = true; }
          }
        }
      }
      if (kind === "movie" && (!cached.poster || !cached.backdrop || !cached.logo || !cached.banner || !cached.overview || !cached.imdbId)) {
        const publicMetaChanged = await enrichPublicMetadata(cached, "movie").catch(() => false);
        if (publicMetaChanged) healed = true;
      }
      if (isShowLevelMeta && kind === "tv" && (cached.rating == null || !cached.poster || !cached.year || !cached.logo || !cached.backdrop || !cached.banner || !cached.overview || !cached.imdbId)) {
        const fresh = await tvmazeShowMeta(cached.title, { enrichPublic: true }).catch(() => null);
        if (fresh) {
          if (cached.rating == null && fresh.rating != null) { cached.rating = normalizeStoredRating(fresh.rating); healed = true; }
          if (!cached.poster && fresh.poster) { cached.poster = fresh.poster; healed = true; }
          if (!cached.year && fresh.year) { cached.year = fresh.year; healed = true; }
          if (!(cached.genres && cached.genres.length) && fresh.genres && fresh.genres.length) { cached.genres = fresh.genres; healed = true; }
          if (!cached.overview && fresh.overview) { cached.overview = fresh.overview; healed = true; }
          if (!cached.backdrop && fresh.backdrop) { cached.backdrop = fresh.backdrop; healed = true; }
          if (!cached.logo && fresh.logo) { cached.logo = fresh.logo; healed = true; }
          if (!cached.banner && fresh.banner) { cached.banner = fresh.banner; healed = true; }
          if (fresh.tvmazeId && !cached.tvmazeId) { cached.tvmazeId = fresh.tvmazeId; healed = true; }
          if (fresh.tmdbId && !cached.tmdbId) { cached.tmdbId = fresh.tmdbId; healed = true; }
          if (fresh.tvdbId && !cached.tvdbId) { cached.tvdbId = fresh.tvdbId; healed = true; }
          if (fresh.imdbId && !cached.imdbId) { cached.imdbId = fresh.imdbId; healed = true; }
          if (fresh.wikidataId && !cached.wikidataId) { cached.wikidataId = fresh.wikidataId; healed = true; }
          if (fresh.wikidataUrl && !cached.wikidataUrl) { cached.wikidataUrl = fresh.wikidataUrl; healed = true; }
          if (fresh.wikipediaUrl && !cached.wikipediaUrl) { cached.wikipediaUrl = fresh.wikipediaUrl; healed = true; }
          for (const field of ["countries", "directors", "cast"]) { if (!(cached[field] && cached[field].length) && fresh[field] && fresh[field].length) { cached[field] = fresh[field]; healed = true; } }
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
  const row = await db.prepare("SELECT * FROM catalog_cache WHERE key=?").get(parentKey);
  return rowToItem(row);
}
async function parentEpisodeList(db, item) {
  const parent = await parentItem(db, item);
  return (parent && parent.episodeList) || [];
}
// Annotate history rows with their parent show context so Continue Watching
// can group episodes under the show instead of listing single episodes.
async function enrichHistory(db, rows) {
  for (const row of rows || []) {
    row.showId = null;
    row.showTitle = null;
    row.showPoster = null;
    row.season = null;
    row.episode = null;
    row.epLabel = null;
    const cachedRow = await db.prepare("SELECT * FROM catalog_cache WHERE public_id=?").get(row.item_key);
    const item = rowToItem(cachedRow);
    if (!item) continue;
    row.season = item.season ?? null;
    row.episode = item.episode ?? null;
    if (item.episode != null) row.epLabel = item.season ? `S${item.season} E${item.episode}` : `E${item.episode}`;
    else if (item.rangeFrom) row.epLabel = `E${item.rangeFrom}–${item.rangeTo}`;
    const parent = await parentItem(db, item);
    if (parent && parent.key !== item.key) {
      row.showId = parent.publicId || null;
      row.showTitle = parent.title || null;
      row.showPoster = parent.publicId && parent.poster
        ? `/api/image?id=${encodeURIComponent(parent.publicId)}`
        : (row.poster || null);
    }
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
    const row = await db.prepare("SELECT * FROM catalog_cache WHERE public_id=?").get(id);
    if (!row) continue;
    const item = rowToItem(row);
    if (item) out.push(item);
  }
  return out;
}
export default { getHome, browseCatalog, searchAll, getItem, getItemByPublicId, resolveKeyToPublicId, cacheItem, magnetFromHash, hashFromMagnet, aggregateEztv, eztvList, parseRelease, resolveStreamSource, resolveStreamInfo, sourceIdForMagnet, magnetForSource, bestMagnet, sourceEntry, parseAnimeRelease, animeEpisodeItems, cachedByIds, nextEpisodeFor, parentEpisodeList, parentItem, enrichHistory, groupAnimeItems, withAnimeSiblings, animeSeasonParse, sportsLiveAndRecent, sportsSourcesForEvent };
