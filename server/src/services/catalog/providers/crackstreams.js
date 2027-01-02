/* SPDX-License-Identifier: GPL-3.0-or-later */
/**
 * CrackStreams sports provider
 * Live / upcoming sports events from crackstreams.channel (+ nbabite.gd for NBA).
 *
 * HTML-only. Fields come from the site's own structure:
 *   - league pages: /NFL /NHL /CFB /Boxing /WWE /MMA /F1 etc.
 *   - event cards: links to /event/m-<slug>-MMDD with title + time text
 *   - event pages: stream rows unlock ~2h before kickoff; links open
 *     third-party player hosts (web embeds). Prefer any direct .m3u8.
 *
 * NBA is hosted on the sister site nbabite.gd (same platform shape).
 * Mirrors rotate; BASES is a fallback chain tried in order.
 */

const BASES = [
  "https://crackstreams.channel",
  "https://crackstreams.pl",
];
const NBA_BASE = "https://nbabite.gd";
const UA = { "User-Agent": "Jetsam/1.0", Accept: "text/html,*/*" };

const LEAGUE_PAGES = [
  { path: "/NFL", id: "nfl", label: "NFL" },
  { path: "/NHL", id: "nhl", label: "NHL" },
  { path: "/CFB", id: "cfb", label: "CFB" },
  { path: "/MLB", id: "mlb", label: "MLB" },
  { path: "/MMA", id: "ufc", label: "MMA" },
  { path: "/Boxing", id: "boxing", label: "Boxing" },
  { path: "/WWE", id: "wwe", label: "WWE" },
  { path: "/F1", id: "f1", label: "F1" },
];

const QUALITY_MAP = {
  hd: "720p",
  sd: "480p",
  fhd: "1080p",
  "4k": "4K",
  uhd: "4K",
};

function decodeEntities(value) {
  return String(value || "")
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&middot;/g, "·");
}

function stripTags(value) {
  return decodeEntities(String(value || "").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
}

function qualityFromLabel(label) {
  const token = String(label || "").toLowerCase().match(/\b(hd|sd|fhd|4k|uhd)\b/);
  return token ? (QUALITY_MAP[token[1]] || "") : "";
}

/** Parse "4:30 PM ET" / "1:00 PM ET" style times into today's (or tomorrow's) unix ms. */
function parseKickoffEt(text, nowMs) {
  const m = String(text || "").match(/(\d{1,2}):(\d{2})\s*(AM|PM)\s*ET/i);
  if (!m) return NaN;
  let hour = Number(m[1]);
  const min = Number(m[2]);
  const ampm = m[3].toUpperCase();
  if (ampm === "PM" && hour < 12) hour += 12;
  if (ampm === "AM" && hour === 12) hour = 0;
  // Build a Date in America/New_York for "today" at that clock time.
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    year: "numeric", month: "2-digit", day: "2-digit",
  });
  const parts = Object.fromEntries(fmt.formatToParts(new Date(nowMs)).map((p) => [p.type, p.value]));
  // Approximate ET offset: use a Date constructed as if local were ET.
  // Prefer a fixed offset guess then correct via formatter round-trip.
  const isoGuess = `${parts.year}-${parts.month}-${parts.day}T${String(hour).padStart(2, "0")}:${String(min).padStart(2, "0")}:00`;
  // Treat as UTC then shift by the ET offset at that instant.
  const probe = new Date(`${isoGuess}Z`);
  const etFmt = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    hour: "2-digit", minute: "2-digit", hour12: false, year: "numeric", month: "2-digit", day: "2-digit",
  });
  // Binary-search-ish: adjust by the difference between intended clock and actual ET clock.
  let candidate = probe.getTime();
  for (let i = 0; i < 3; i++) {
    const shown = Object.fromEntries(etFmt.formatToParts(new Date(candidate)).map((p) => [p.type, p.value]));
    const shownHour = Number(shown.hour) % 24;
    const shownMin = Number(shown.minute);
    const deltaMin = (hour * 60 + min) - (shownHour * 60 + shownMin);
    candidate += deltaMin * 60 * 1000;
  }
  // If the resulting time is more than 6h in the past, it is tomorrow's listing.
  if (candidate < nowMs - 6 * 60 * 60 * 1000) candidate += 24 * 60 * 60 * 1000;
  return candidate;
}

function createCrackstreamsProvider({ fetchText, now }) {
  const time = now || (() => Date.now());
  const cache = { at: 0, events: [], base: BASES[0] };
  const TTL = 60 * 1000;

  async function fetchWithFallback(path) {
    let lastErr;
    for (const base of BASES) {
      try {
        const html = await fetchText(`${base}${path}`, { headers: UA, timeout: 12000 });
        cache.base = base;
        return { html, base };
      } catch (e) {
        lastErr = e;
      }
    }
    throw lastErr || new Error("crackstreams unreachable");
  }

  function parseEventLinks(html, league, base) {
    const events = [];
    // Links like /event/m-washington-commanders-vs-jacksonville-jaguars-0102
    const re = /href="(\/event\/m-[^"]+)"[^>]*>([\s\S]*?)<\/a>/g;
    let m;
    while ((m = re.exec(html)) !== null) {
      const path = m[1];
      const body = stripTags(m[2]);
      if (!body || body.length < 4) continue;
      // Prefer the title from the path slug as a stable fallback.
      const slugTitle = path
        .replace(/^\/event\/m-/, "")
        .replace(/-\d{4}$/, "")
        .replace(/-/g, " ")
        .replace(/\bvs\b/i, "vs");
      const title = body.replace(/\s*in\s+\d+\s*h.*$/i, "").replace(/\s*Watch$/i, "").trim() || slugTitle;
      const startedAt = parseKickoffEt(body, time());
      if (!Number.isFinite(startedAt)) continue;
      events.push({
        key: `sports:crackstreams:${path}`,
        kind: "sports",
        source: "crackstreams",
        ref: path,
        title: title.replace(/\s+/g, " ").trim(),
        league: league.id,
        leagueLabel: league.label,
        poster: null,
        startedAt,
        updatedAt: time(),
        _base: base,
      });
    }
    return events;
  }

  async function listEvents() {
    if (cache.events.length && time() - cache.at < TTL) return cache.events;
    const all = [];
    // League pages in parallel; one failure does not empty the rest.
    await Promise.all(LEAGUE_PAGES.map(async (league) => {
      try {
        const { html, base } = await fetchWithFallback(league.path);
        all.push(...parseEventLinks(html, league, base));
      } catch (_) {}
    }));
    // NBA sister site
    try {
      const html = await fetchText(`${NBA_BASE}/NBA`, { headers: UA, timeout: 12000 });
      all.push(...parseEventLinks(html, { id: "nba", label: "NBA" }, NBA_BASE).map((e) => ({
        ...e,
        key: e.key.replace(":crackstreams:", ":nbabite:"),
        source: "crackstreams",
        _base: NBA_BASE,
      })));
    } catch (_) {}

    cache.at = time();
    cache.events = all;
    return all;
  }

  async function getSources(event) {
    if (!event || !event.ref) return [];
    const base = event._base || cache.base || BASES[0];
    let html;
    try {
      html = await fetchText(`${base}${event.ref}`, { headers: UA, timeout: 12000 });
    } catch (_) {
      // Try other bases if the cached one died.
      for (const b of BASES) {
        if (b === base) continue;
        try {
          html = await fetchText(`${b}${event.ref}`, { headers: UA, timeout: 12000 });
          break;
        } catch (_) {}
      }
    }
    if (!html) return [];

    const sources = [];
    // Direct m3u8 anywhere on the page (rare but preferred — ad-free native play).
    const m3uRe = /https?:\/\/[^"'\s<>]+\.m3u8[^"'\s<>]*/gi;
    let mm;
    const seen = new Set();
    while ((mm = m3uRe.exec(html)) !== null) {
      const url = mm[0];
      if (seen.has(url)) continue;
      seen.add(url);
      sources.push({
        name: "CrackStreams HLS",
        providerId: "crackstreams",
        streamUrl: url,
        streamType: "hls",
        quality: "",
        hasAds: false,
        live: true,
        source: "crackstreams",
      });
    }

    // Stream rows: anchors or buttons that point at player hosts.
    // Site labels look like "SportsUpdates 1 HD".
    const rowRe = /<(?:a|button)[^>]*(?:href|data-(?:iframe|src|url))="(https?:\/\/[^"]+)"[^>]*>([\s\S]*?)<\/(?:a|button)>/gi;
    let m;
    while ((m = rowRe.exec(html)) !== null) {
      const url = m[1];
      if (url.includes(".m3u8")) continue; // already captured
      if (/crackstreams\.|nbabite\./i.test(url)) continue; // internal nav
      const label = stripTags(m[2]);
      if (!label || /back to|contact|report|dmca/i.test(label)) continue;
      sources.push({
        name: label || "CrackStreams feed",
        providerId: "crackstreams",
        streamUrl: url,
        streamType: "web",
        quality: qualityFromLabel(label),
        hasAds: true,
        live: true,
        source: "crackstreams",
      });
    }

    // Prefer HLS, then labeled HD rows.
    sources.sort((a, b) => {
      if (a.streamType === "hls" && b.streamType !== "hls") return -1;
      if (b.streamType === "hls" && a.streamType !== "hls") return 1;
      return 0;
    });
    return sources;
  }

  return { listEvents, getSources, id: "crackstreams" };
}

export { createCrackstreamsProvider };
