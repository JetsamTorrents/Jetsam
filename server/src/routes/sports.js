/* SPDX-License-Identifier: GPL-3.0-or-later */

export default function registerSportsRoutes(app, context) {
  const { catalog, kidsModeGuard } = context;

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
      quality: row.quality || "",
      poster: row.poster || null,
      overview: row.overview || "",
      startedAt: row.startedAt || null,
      links: row.links || [],
    };
  }

  app.get("/api/catalog/sports", kidsModeGuard, async (req, res) => {
    try {
      const limit = Math.min(80, Math.max(1, Number(req.query.limit) || 40));
      const items = await catalog.sportsLiveAndRecent({ limit });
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
      const found = await catalog.sportsSourcesForEvent(id);
      if (!found) return res.status(404).json({ error: "event not found", sources: [] });
      const { event, sources } = found;
      res.json({ event: publicSportsItem(event), sources });
    } catch (e) {
      res.status(502).json({ error: "sources unavailable", sources: [] });
    }
  });
}
