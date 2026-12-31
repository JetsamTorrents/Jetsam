/* SPDX-License-Identifier: GPL-3.0-or-later */
/**
 * Sports aggregator
 * Combines the per-site sports providers into the live/recent rail the
 * sports routes serve. Follows the tvAggregation pattern: providers are
 * injected, the aggregator only merges and normalizes.
 *
 * Live status is derived from each event's start timestamp only
 * (data-start / data-ts / data-timestamp fields) — never from title text.
 * A game is live while it is underway within LIVE_WINDOW after kickoff;
 * finished games stay listed as recent for the day, and games kicking off
 * within the next UPCOMING window are listed ahead of time.
 * Nothing is fabricated: a site that is down simply contributes no rows.
 */

const LIVE_WINDOW_MS = 3.5 * 60 * 60 * 1000; // longest common broadcast
const RECENT_WINDOW_MS = 24 * 60 * 60 * 1000; // keep the day's finished games
const UPCOMING_WINDOW_MS = 12 * 60 * 60 * 1000; // include the day's next games

function isLive(startedAt, nowMs) {
  return startedAt <= nowMs && nowMs - startedAt <= LIVE_WINDOW_MS;
}

function isListed(startedAt, nowMs) {
  return startedAt <= nowMs + UPCOMING_WINDOW_MS && nowMs - startedAt <= RECENT_WINDOW_MS;
}

function createSportsAggregator({ providers, now }) {
  const time = now || (() => Date.now());

  async function listLiveAndRecent({ limit = 40 } = {}) {
    const nowMs = time();
    const all = [];
    await Promise.all((providers || []).map(async (provider) => {
      try {
        const rows = await provider.listEvents();
        all.push(...rows);
      } catch (_) {
        // One site being down never empties the rail and never fakes rows.
      }
    }));

    const kept = all.filter((row) => Number.isFinite(row.startedAt) && isListed(row.startedAt, nowMs));

    // Live first, then newest kickoff first.
    kept.sort((a, b) => {
      const aLive = isLive(a.startedAt, nowMs);
      const bLive = isLive(b.startedAt, nowMs);
      if (aLive !== bLive) return aLive ? -1 : 1;
      return b.startedAt - a.startedAt;
    });

    // Same game on two sites: keep the first (live/newest) row.
    const seen = new Set();
    const unique = [];
    for (const row of kept) {
      const k = row.title.toLowerCase();
      if (seen.has(k)) continue;
      seen.add(k);
      unique.push({
        ...row,
        live: isLive(row.startedAt, nowMs),
      });
      if (unique.length >= limit) break;
    }
    return unique;
  }

  async function getSourcesForEvent(key) {
    const wanted = String(key || "");
    let provider = null;
    let event = null;
    const items = await listLiveAndRecent({ limit: 400 });
    for (const row of items) {
      if (row.key === wanted) {
        provider = (providers || []).find((p) => p.id === row.source);
        event = row;
        break;
      }
    }
    if (!provider || !event) return null;
    try {
      const sources = await provider.getSources(event);
      return { event, sources };
    } catch (_) {
      return { event, sources: [] };
    }
  }

  return { listLiveAndRecent, getSourcesForEvent };
}

export { createSportsAggregator };
