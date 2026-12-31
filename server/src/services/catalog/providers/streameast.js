/* SPDX-License-Identifier: GPL-3.0-or-later */
/**
 * StreamEast sports provider
 * Live / recent sports events scraped from streameast.ninja
 * (streameast.vg redirects there; both serve the same pages).
 *
 * The site is HTML-only (no JSON API). Every field is read from the site's own
 * structured markup:
 *   - event cards: <a class="g"> with href, <b class="s">NBA</b> (league field),
 *     <span class="t"> (title) and <time class="pill" datetime data-ts>.
 *   - sources: the event page links a watch page
 *     (<a class="watch" href="https://sportsupdates.xyz/event/<slug>">); when
 *     streams are up the watch page renders the same stream picker as the
 *     RushStreams platform — buttons with a data-iframe attribute and a
 *     "HD | Channel" label. The label's quality token is the site's own
 *     designation, split on the site's own "|" separator.
 */

const BASE = "https://streameast.ninja";
const UA = { "User-Agent": "Jetsam/1.0", Accept: "text/html,*/*" };

// Direct mapping of the site's own league labels (b.s values) to ids.
const LEAGUE_MAP = {
  "nba": "nba", "nfl": "nfl", "mlb": "mlb", "nhl": "nhl",
  "ncaaf": "cfb", "ncaab": "cbb", "cbb": "cbb", "cfb": "cfb",
  "ufc": "ufc", "mma": "ufc", "boxing": "boxing", "wwe": "wwe",
  "f1": "f1", "motogp": "motogp", "soccer": "soccer", "mls": "mls",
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

// Stream picker button: <button class="sp-btn ..." data-iframe="URL"> HD | Name </button>
function parsePickerButtons(html) {
  const sources = [];
  const btnRe = /<button[^>]*\bdata-iframe="(https?:\/\/[^"]+)"[^>]*>([\s\S]*?)<\/button>/g;
  let m;
  while ((m = btnRe.exec(html)) !== null) {
    const url = m[1];
    // The site's own label format is "quality | channel" — split on its separator.
    const label = stripTags(m[2]);
    const parts = label.split("|");
    const quality = parts.length > 1 ? qualityFromToken(parts[0]) : "";
    const name = parts.length > 1 ? parts.slice(1).join("|").trim() : label;
    sources.push({
      name: name || "StreamEast feed",
      providerId: "streameast",
      streamUrl: url,
      streamType: url.includes(".m3u8") ? "hls" : "web",
      quality,
      hasAds: true,
      live: true,
      source: "streameast",
    });
  }
  return sources;
}

function createStreameastProvider({ fetchText, now }) {
  const time = now || (() => Date.now());
  const cache = { at: 0, events: [] };
  const TTL = 60 * 1000;

  async function listEvents() {
    if (cache.events.length && time() - cache.at < TTL) return cache.events;
    const html = await fetchText(`${BASE}/`, { headers: UA, timeout: 12000 });

    const events = [];
    const cardRe = /<a\s+class="g"\s+href="(\/event\/m-[^"]+)"[^>]*>([\s\S]*?)<\/a>/g;
    let m;
    while ((m = cardRe.exec(html)) !== null) {
      const path = m[1];
      const body = m[2];
      const title = stripTags((/<span class="t">([\s\S]*?)<\/span>/.exec(body) || [])[1] || "");
      if (!title) continue;
      const leagueLabel = stripTags((/<b class="s">([\s\S]*?)<\/b>/.exec(body) || [])[1] || "");
      const league = leagueFromLabel(leagueLabel);
      const ts = Number((/ data-ts="(-?\d+)"/.exec(body) || [])[1]);
      const dtAttr = (/<time[^>]* datetime="([^"]*)"/.exec(body) || [])[1];
      const startedAt = Number.isFinite(ts) && ts > 0
        ? ts * 1000
        : dtAttr ? Date.parse(dtAttr) : NaN;
      if (!Number.isFinite(startedAt)) continue;
      events.push({
        key: `sports:streameast:${path}`,
        kind: "sports",
        source: "streameast",
        ref: path,
        title,
        league: league.id,
        leagueLabel: league.label,
        poster: null,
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
    const html = await fetchText(`${BASE}${event.ref}`, { headers: UA, timeout: 12000 });
    const watchHref = (/<a[^>]* class="watch"[^>]* href="([^"]+)"/.exec(html) || [])[1]
      || (/<a[^>]* href="([^"]+)"[^>]* class="watch"/.exec(html) || [])[1];
    if (!watchHref) return [];

    const watchHtml = await fetchText(watchHref, { headers: UA, timeout: 12000 });
    // Live: the watch page shows picker buttons (same platform as RushStreams).
    const sources = parsePickerButtons(watchHtml);
    if (sources.length) return sources;

    // Pre-match: the watch page is the player itself (auto-reloads until live).
    return [{
      name: "StreamEast watch page",
      providerId: "streameast",
      streamUrl: watchHref,
      streamType: "web",
      quality: "",
      hasAds: true,
      live: true,
      source: "streameast",
    }];
  }

  return { listEvents, getSources, id: "streameast" };
}

export { createStreameastProvider };
