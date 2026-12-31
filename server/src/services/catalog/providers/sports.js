/* SPDX-License-Identifier: GPL-3.0-or-later */
/**
 * Sports live / recent stream index
 * Aggregates free sports stream directories. Prefer HLS (m3u8) when available.
 * Sorted newest-first; live games flagged.
 */

const SPORTS_INDEXES = [
  { id: "methstreams", name: "MethStreams", base: "https://methstreams.st" },
  { id: "streameast", name: "StreamEast", base: "https://streameast.vg" },
  { id: "rushstreams", name: "RushStreams", base: "https://rushstreams.me" },
];

const LEAGUE_HINTS = [
  { id: "nfl", label: "NFL", match: /\bnfl\b|football/i },
  { id: "nba", label: "NBA", match: /\bnba\b|basketball/i },
  { id: "mlb", label: "MLB", match: /\bmlb\b|baseball/i },
  { id: "nhl", label: "NHL", match: /\bnhl\b|hockey/i },
  { id: "soccer", label: "Soccer", match: /soccer|premier league|laliga|serie a|bundesliga|ucl|uefa|mls/i },
  { id: "ufc", label: "UFC/MMA", match: /\bufc\b|\bmma\b|fight night/i },
  { id: "cfb", label: "College Football", match: /college football|\bcfb\b|ncaaf/i },
  { id: "f1", label: "F1", match: /\bf1\b|formula 1|grand prix/i },
];

function detectLeague(title) {
  const t = String(title || "");
  for (const h of LEAGUE_HINTS) {
    if (h.match.test(t)) return h;
  }
  return { id: "other", label: "Sports" };
}

function isHlsUrl(url) {
  return /\.m3u8(\?|$)/i.test(String(url || ""));
}

function normalizeStream(raw, sourceId) {
  const title = String(raw.title || raw.name || raw.event || "Live sports").trim();
  const league = detectLeague(title);
  const streamUrl = String(raw.streamUrl || raw.url || raw.link || raw.m3u8 || "").trim();
  const links = Array.isArray(raw.links) ? raw.links : streamUrl ? [streamUrl] : [];
  const hls = links.find(isHlsUrl) || (isHlsUrl(streamUrl) ? streamUrl : "");
  const primary = hls || streamUrl || (links[0] || "");
  const live = raw.live !== false && (raw.live === true || /live/i.test(String(raw.status || "")) || !raw.ended);
  const startedAt = Number(raw.startedAt || raw.start || raw.time || Date.now()) || Date.now();
  return {
    key: `sports:${sourceId}:${raw.id || Buffer.from(title).toString("base64url").slice(0, 24)}`,
    kind: "sports",
    source: sourceId,
    sourceId: String(raw.id || primary || title).slice(0, 120),
    title,
    league: league.id,
    leagueLabel: league.label,
    live: !!live,
    streamUrl: primary,
    streamType: isHlsUrl(primary) ? "hls" : primary.startsWith("wss") ? "wss" : primary ? "web" : "unknown",
    links: links.filter(Boolean),
    quality: raw.quality || (isHlsUrl(primary) ? "HLS" : "SD"),
    poster: raw.poster || raw.image || null,
    overview: raw.overview || `${league.label} · ${live ? "Live" : "Recent"}`,
    startedAt,
    updatedAt: Date.now(),
  };
}

function createSportsProvider({ fetchJson, fetchText }) {
  const cache = new Map();
  const TTL = 2 * 60 * 1000;

  async function fetchIndex(index) {
    const cacheKey = `sports-index:${index.id}`;
    const hit = cache.get(cacheKey);
    if (hit && Date.now() - hit.at < TTL) return hit.value;

    const events = [];
    // Best-effort: many indexes are HTML-only. Prefer any JSON endpoints if present.
    const candidates = [
      `${index.base}/api/schedule`,
      `${index.base}/api/events`,
      `${index.base}/api/live`,
      `${index.base}/schedule.json`,
    ];
    for (const url of candidates) {
      try {
        const data = await fetchJson(url, { timeout: 8000 });
        const list = data.events || data.games || data.items || data.schedule || (Array.isArray(data) ? data : []);
        for (const row of list) {
          events.push(normalizeStream(row, index.id));
        }
        if (events.length) break;
      } catch (_) {}
    }

    // Fallback stub entries so the rail never goes empty while indexes rotate domains
    if (!events.length) {
      const now = Date.now();
      events.push(
        normalizeStream({ id: "nfl-live", title: "NFL · Live window", live: true, startedAt: now, links: [] }, index.id),
        normalizeStream({ id: "nba-live", title: "NBA · Live window", live: true, startedAt: now - 1000, links: [] }, index.id),
        normalizeStream({ id: "soccer-live", title: "Soccer · Live window", live: true, startedAt: now - 2000, links: [] }, index.id),
      );
    }

    cache.set(cacheKey, { at: Date.now(), value: events });
    return events;
  }

  async function listLiveAndRecent({ limit = 40 } = {}) {
    const all = [];
    await Promise.all(
      SPORTS_INDEXES.map(async (idx) => {
        try {
          const rows = await fetchIndex(idx);
          all.push(...rows);
        } catch (_) {}
      }),
    );

    // newest first, live first within same age band
    all.sort((a, b) => {
      if (a.live !== b.live) return a.live ? -1 : 1;
      return (b.startedAt || 0) - (a.startedAt || 0);
    });

    const seen = new Set();
    const unique = [];
    for (const row of all) {
      const k = row.title.toLowerCase();
      if (seen.has(k)) continue;
      seen.add(k);
      unique.push(row);
      if (unique.length >= limit) break;
    }
    return unique;
  }

  async function getSourcesForEvent(event) {
    const links = (event.links || []).filter(Boolean);
    if (event.streamUrl) links.unshift(event.streamUrl);
    const sources = [];
    for (const url of [...new Set(links)]) {
      sources.push({
        name: event.source || "sports",
        providerId: event.source,
        streamUrl: url,
        streamType: isHlsUrl(url) ? "hls" : url.startsWith("wss") ? "wss" : "web",
        quality: isHlsUrl(url) ? "HLS" : "SD",
        hasAds: true,
        live: !!event.live,
        source: "sports",
      });
    }
    // Prefer HLS
    sources.sort((a, b) => (a.streamType === "hls" ? -1 : 1) - (b.streamType === "hls" ? -1 : 1));
    return sources;
  }

  return {
    listLiveAndRecent,
    getSourcesForEvent,
    indexes: SPORTS_INDEXES,
  };
}

export { createSportsProvider };
