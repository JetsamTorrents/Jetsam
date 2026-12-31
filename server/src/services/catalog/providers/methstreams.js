/* SPDX-License-Identifier: GPL-3.0-or-later */
/**
 * MethStreams sports provider
 * Live / recent sports events scraped from methstreams.st.
 *
 * The site is HTML-only (no JSON API). Every field is read from the site's own
 * structured markup:
 *   - event cards: <a class="ev ..."> with href, title, data-start (unix)
 *     and a league logo <img alt="NBA">.
 *   - kickoff time: <time datetime="..."> inside the card.
 *   - sources: the event page lists .sl-row links to ftrnd.st player pages;
 *     each row carries <span class="sl-q hd"> — the site's quality class.
 * Quality comes from the sl-q field (mapped, never guessed from titles).
 * League comes from the logo alt attribute (a real field, not text matching).
 */

const BASE = "https://methstreams.st";
const UA = { "User-Agent": "Jetsam/1.0", Accept: "text/html,*/*" };

// Direct mapping of the site's own quality designations (sl-q class values).
const QUALITY_MAP = {
  hd: "720p",
  sd: "480p",
  fhd: "1080p",
  uhd: "4K",
};

// Direct mapping of the site's league labels (logo alt values) to ids.
const LEAGUE_MAP = {
  "nba": "nba", "nfl": "nfl", "mlb": "mlb", "nhl": "nhl",
  "ncaaf": "cfb", "ncaab": "cbb", "cbb": "cbb", "cfb": "cfb",
  "ufc": "ufc", "mma": "ufc", "boxing": "boxing", "wwe": "wwe",
  "f1": "f1", "motogp": "motogp", "soccer": "soccer", "mls": "mls",
};

function leagueFromLabel(label) {
  const clean = String(label || "").trim().toLowerCase();
  if (!clean) return { id: "", label: "" };
  const id = LEAGUE_MAP[clean] || clean.replace(/[^a-z0-9]+/g, "-");
  return { id, label: String(label).trim() };
}

function qualityFromSlQ(spanHtml) {
  // <span class="sl-q hd">HD</span> — the class is the quality field.
  const cls = /class="sl-q[^"]*\s([a-z]+)/i.exec(spanHtml);
  if (cls) return QUALITY_MAP[cls[1].toLowerCase()] || "";
  return "";
}

function decodeEntities(value) {
  return String(value || "")
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&middot;/g, "·");
}

function createMethstreamsProvider({ fetchText, now }) {
  const time = now || (() => Date.now());
  const cache = { at: 0, events: [] };
  const TTL = 60 * 1000;

  async function listEvents() {
    if (cache.events.length && time() - cache.at < TTL) return cache.events;
    const html = await fetchText(`${BASE}/homepage`, { headers: UA, timeout: 12000 });

    const events = [];
    const cardRe = /<a\s+class="ev\b[^"]*"\s+href="(\/event\/m-[^"]+)"[^>]*>([\s\S]*?)<\/a>/g;
    let m;
    while ((m = cardRe.exec(html)) !== null) {
      const path = m[1];
      const body = m[2];
      // ev-plain cards carry a league logo; ev-match (headliner) cards only
      // carry team crests — no league field, so the league stays empty.
      const isMatchCard = / class="ev\b[^"]*\bev-match\b/.test(m[0]);
      const titleAttr = decodeEntities((/ title="([^"]*)"/.exec(m[0]) || [])[1] || "");
      const titleText = decodeEntities((/<span class="ev-t">([\s\S]*?)<\/span>/.exec(body) || [])[1] || "");
      const title = (titleText || titleAttr).replace(/\s+/g, " ").trim();
      if (!title) continue;
      const leagueLabel = isMatchCard
        ? ""
        : decodeEntities((/<img[^>]* alt="([^"]*)"/i.exec(body) || [])[1] || "");
      const league = leagueFromLabel(leagueLabel);
      const startAttr = Number((/ data-start="(-?\d+)"/.exec(m[0]) || [])[1]);
      const dtAttr = (/<time[^>]* datetime="([^"]*)"/.exec(body) || [])[1];
      const startedAt = Number.isFinite(startAttr) && startAttr > 0
        ? startAttr * 1000
        : dtAttr ? Date.parse(dtAttr) : NaN;
      if (!Number.isFinite(startedAt)) continue;
      events.push({
        key: `sports:methstreams:${path}`,
        kind: "sports",
        source: "methstreams",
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
    const sources = [];
    const rowRe = /<a\s+class="sl-row[^"]*"\s+href="(https?:\/\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/g;
    let m;
    while ((m = rowRe.exec(html)) !== null) {
      const url = m[1];
      const body = m[2];
      const name = decodeEntities((/<span class="sl-nm">([\s\S]*?)<\/span>/.exec(body) || [])[1] || "").trim();
      const quality = qualityFromSlQ((/<span class="sl-q[^"]*">[\s\S]*?<\/span>/.exec(body) || [""])[0] || "");
      sources.push({
        name: name || "MethStreams feed",
        providerId: "methstreams",
        streamUrl: url,
        streamType: url.includes(".m3u8") ? "hls" : "web",
        quality,
        hasAds: true,
        live: true,
        source: "methstreams",
      });
    }
    // Prefer HLS when the site ever links a manifest directly.
    sources.sort((a, b) => (a.streamType === "hls" ? -1 : 0) - (b.streamType === "hls" ? -1 : 0));
    return sources;
  }

  return { listEvents, getSources, id: "methstreams" };
}

export { createMethstreamsProvider };
