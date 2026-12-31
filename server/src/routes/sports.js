/* SPDX-License-Identifier: GPL-3.0-or-later */

import { createSportsProvider } from "../services/catalog/providers/sports.js";

const UA = "Jetsam/1.0";

async function fetchText(url, opts = {}) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), opts.timeout || 12000);
  try {
    const r = await fetch(url, {
      signal: ctrl.signal,
      headers: { "User-Agent": UA, Accept: "application/json,text/html,*/*", ...(opts.headers || {}) },
    });
    const text = await r.text();
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return text;
  } finally {
    clearTimeout(t);
  }
}

async function fetchJson(url, opts = {}) {
  return JSON.parse(await fetchText(url, opts));
}

const sports = createSportsProvider({ fetchJson, fetchText });

function publicSportsItem(row) {
  if (!row) return null;
  return {
    publicId: row.key,
    key: row.key,
    kind: "sports",
    source: row.source,
    title: row.title,
    league: row.league,
    leagueLabel: row.leagueLabel,
    live: !!row.live,
    streamUrl: row.streamUrl || "",
    streamType: row.streamType || "unknown",
    quality: row.quality || "SD",
    poster: row.poster || null,
    overview: row.overview || "",
    startedAt: row.startedAt || null,
    links: row.links || [],
  };
}

export default function registerSportsRoutes(app, context) {
  const { kidsModeGuard } = context;

  app.get("/api/catalog/sports", kidsModeGuard, async (req, res) => {
    try {
      const limit = Math.min(80, Math.max(1, Number(req.query.limit) || 40));
      const items = await sports.listLiveAndRecent({ limit });
      res.setHeader("Cache-Control", "public, max-age=60");
      res.json({
        kind: "sports",
        items: items.map(publicSportsItem),
        generatedAt: Date.now(),
      });
    } catch (e) {
      res.status(502).json({ error: "sports catalog unavailable", items: [] });
    }
  });

  app.get("/api/catalog/sports/:id/sources", kidsModeGuard, async (req, res) => {
    try {
      const id = String(req.params.id || "");
      const items = await sports.listLiveAndRecent({ limit: 80 });
      const event = items.find((x) => x.key === id || x.sourceId === id);
      if (!event) return res.status(404).json({ error: "event not found", sources: [] });
      const sources = await sports.getSourcesForEvent(event);
      res.json({ event: publicSportsItem(event), sources });
    } catch (e) {
      res.status(502).json({ error: "sources unavailable", sources: [] });
    }
  });
}
