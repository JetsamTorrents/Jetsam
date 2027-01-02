/* SPDX-License-Identifier: GPL-3.0-or-later */
/**
 * ESPN scoreboard provider (schedule-only, keyless)
 *
 * Uses the public site.api.espn.com scoreboard endpoints — no API key, no auth.
 * Emits sports events with accurate kickoff times and live status for the
 * legalize / schedule rail. Does not produce stream sources (ESPN does not
 * expose free playable streams through this API).
 *
 * Endpoint shape (verified 2026):
 *   GET https://site.api.espn.com/apis/site/v2/sports/{sport}/{league}/scoreboard
 */

const BASE = "https://site.api.espn.com/apis/site/v2/sports";
const UA = { "User-Agent": "Jetsam/1.0", Accept: "application/json" };

// sport/league pairs that matter for a general sports rail.
const LEAGUES = [
  { sport: "football", league: "nfl", id: "nfl", label: "NFL" },
  { sport: "basketball", league: "nba", id: "nba", label: "NBA" },
  { sport: "baseball", league: "mlb", id: "mlb", label: "MLB" },
  { sport: "hockey", league: "nhl", id: "nhl", label: "NHL" },
  { sport: "football", league: "college-football", id: "cfb", label: "CFB" },
  { sport: "basketball", league: "mens-college-basketball", id: "cbb", label: "CBB" },
  { sport: "soccer", league: "eng.1", id: "epl", label: "Premier League" },
  { sport: "soccer", league: "usa.1", id: "mls", label: "MLS" },
  { sport: "racing", league: "f1", id: "f1", label: "F1" },
  { sport: "mma", league: "ufc", id: "ufc", label: "UFC" },
];

function createEspnProvider({ fetchJson, now }) {
  const time = now || (() => Date.now());
  const cache = { at: 0, events: [] };
  const TTL = 90 * 1000;

  async function listEvents() {
    if (cache.events.length && time() - cache.at < TTL) return cache.events;
    const all = [];

    await Promise.all(LEAGUES.map(async (lg) => {
      try {
        const url = `${BASE}/${lg.sport}/${lg.league}/scoreboard`;
        const data = await fetchJson(url, { headers: UA, timeout: 12000 });
        const events = Array.isArray(data?.events) ? data.events : [];
        for (const ev of events) {
          const comp = Array.isArray(ev.competitions) ? ev.competitions[0] : null;
          const competitors = Array.isArray(comp?.competitors) ? comp.competitors : [];
          const home = competitors.find((c) => c.homeAway === "home");
          const away = competitors.find((c) => c.homeAway === "away");
          const homeName = home?.team?.displayName || home?.team?.shortDisplayName || "";
          const awayName = away?.team?.displayName || away?.team?.shortDisplayName || "";
          const title = (awayName && homeName)
            ? `${awayName} vs ${homeName}`
            : (ev.name || ev.shortName || "").trim();
          if (!title) continue;

          const startedAt = Date.parse(ev.date || comp?.date || "");
          if (!Number.isFinite(startedAt)) continue;

          const state = String(ev.status?.type?.state || "").toLowerCase(); // pre | in | post
          const detail = String(ev.status?.type?.detail || ev.status?.type?.shortDetail || "");

          all.push({
            key: `sports:espn:${lg.id}:${ev.id}`,
            kind: "sports",
            source: "espn",
            ref: String(ev.id),
            title,
            league: lg.id,
            leagueLabel: lg.label,
            poster: null,
            startedAt,
            updatedAt: time(),
            overview: detail,
            // Legal schedule provider — no playable streams from this source.
            legal: true,
            espnState: state,
          });
        }
      } catch (_) {
        // One league failing never empties the rail.
      }
    }));

    cache.at = time();
    cache.events = all;
    return all;
  }

  async function getSources(_event) {
    // ESPN site API is schedule/score data only. No free stream URLs.
    return [];
  }

  return { listEvents, getSources, id: "espn", legal: true };
}

export { createEspnProvider };
