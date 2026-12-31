/* SPDX-License-Identifier: GPL-3.0-or-later */
/**
 * RushStreams sports provider
 * Live / recent sports events scraped from rushstreams.me.
 *
 * The site is HTML-only (no JSON API). Every field is read from the site's own
 * structured markup:
 *   - event cards: <a class="card" href="/event/<id>"> with .card-thumb (poster),
 *     .card-title (title), .card-tag (the site's league field) and
 *     .card-time[data-timestamp] (unix start; negative values are minutes
 *     since the event started — the site's own "live" signal).
 *   - sources: the event page renders #streamPicker buttons with a
 *     data-iframe attribute and a "HD | Channel" label. The label's quality
 *     token is the site's own designation, split on the site's "|" separator.
 */

const BASE = "https://rushstreams.me";
const UA = { "User-Agent": "Jetsam/1.0", Accept: "text/html,*/*" };

// Direct mapping of the site's own league labels (card-tag values) to ids.
const LEAGUE_MAP = {
  "serie a": "serie-a", "la liga": "la-liga", "laliga": "la-liga",
  "ligue 1": "ligue-1", "bundesliga": "bundesliga", "premier league": "epl",
  "epl": "epl", "nba": "nba", "nfl": "nfl", "mlb": "mlb", "nhl": "nhl",
  "ncaaf": "cfb", "ncaab": "cbb", "cbb": "cbb", "cfb": "cfb",
  "ufc": "ufc", "mma": "ufc", "boxing": "boxing", "wwe": "wwe",
  "f1": "f1", "motogp": "motogp", "soccer": "soccer", "mls": "mls",
  "afl": "afl", "cricket": "cricket",
};

// Direct mapping of the picker label quality tokens.
const QUALITY_MAP = {
  hd: "720p",
  sd: "480p",
  fhd: "1080p",
  "4k": "4K",
};

function leagueFromLabel(label) {
  const clean = String(label || "").trim().toLowerCase();
  if (!clean) return { id: "", label: "" };
  const id = LEAGUE_MAP[clean] || clean.replace(/[^a-z0-9]+/g, "-");
  return { id, label: String(label).trim() };
}

function qualityFromToken(token) {
  return QUALITY_MAP[String(token || "").trim().toLowerCase()] || "";
}

function decodeEntities(value) {
  return String(value || "")
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&middot;/g, "·");
}

function stripTags(value) {
  return decodeEntities(String(value || "").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
}

function createRushstreamsProvider({ fetchText, now }) {
  const time = now || (() => Date.now());
  const cache = { at: 0, events: [] };
  const TTL = 60 * 1000;

  async function listEvents() {
    if (cache.events.length && time() - cache.at < TTL) return cache.events;
    const html = await fetchText(`${BASE}/`, { headers: UA, timeout: 12000 });
    const nowMs = time();

    const events = [];
    const cardRe = /<a\s+class="card"\s+href="\/event\/(\d+)"[^>]*>([\s\S]*?)<\/a>/g;
    let m;
    while ((m = cardRe.exec(html)) !== null) {
      const id = m[1];
      const body = m[2];
      const title = stripTags((/<div class="card-title">([\s\S]*?)<\/div>/.exec(body) || [])[1] || "");
      if (!title) continue;
      const leagueLabel = stripTags((/<span class="card-tag">([\s\S]*?)<\/span>/.exec(body) || [])[1] || "");
      const league = leagueFromLabel(leagueLabel);
      const poster = (/<img[^>]* class="card-thumb"[^>]* src="([^"]+)"/.exec(body) || [])[1]
        || (/<img[^>]* src="([^"]+)"[^>]* class="card-thumb"/.exec(body) || [])[1] || null;
      const tsRaw = Number((/ data-timestamp="(-?\d+)"/.exec(body) || [])[1]);
      // The site emits absolute unix timestamps for future events and
      // negative minute-counts for events already underway.
      const startedAt = Number.isFinite(tsRaw)
        ? tsRaw > 0 ? tsRaw * 1000 : nowMs + tsRaw * 60 * 1000
        : NaN;
      if (!Number.isFinite(startedAt)) continue;
      events.push({
        key: `sports:rushstreams:${id}`,
        kind: "sports",
        source: "rushstreams",
        ref: id,
        title,
        league: league.id,
        leagueLabel: league.label,
        poster,
        startedAt,
        updatedAt: time(),
      });
    }

    cache.at = time();
    cache.events = events;
    return events;
  }

  async function getSources(event) {
    if (!event || !event.ref) return [];
    const html = await fetchText(`${BASE}/event/${event.ref}`, { headers: UA, timeout: 12000 });

    const sources = [];
    const btnRe = /<button[^>]*\bdata-iframe="(https?:\/\/[^"]+)"[^>]*>([\s\S]*?)<\/button>/g;
    let m;
    while ((m = btnRe.exec(html)) !== null) {
      const url = m[1];
      // The site's own label format is "quality | channel".
      const label = stripTags(m[2]);
      const parts = label.split("|");
      const quality = parts.length > 1 ? qualityFromToken(parts[0]) : "";
      const name = parts.length > 1 ? parts.slice(1).join("|").trim() : label;
      sources.push({
        name: name || "RushStreams feed",
        providerId: "rushstreams",
        streamUrl: url,
        streamType: url.includes(".m3u8") ? "hls" : "web",
        quality,
        hasAds: true,
        live: true,
        source: "rushstreams",
      });
    }
    sources.sort((a, b) => (a.streamType === "hls" ? -1 : 0) - (b.streamType === "hls" ? -1 : 0));
    return sources;
  }

  return { listEvents, getSources, id: "rushstreams" };
}

export { createRushstreamsProvider };
