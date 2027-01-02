/* SPDX-License-Identifier: GPL-3.0-or-later */

import { validateSafeHttpUrl, resolvePublicAddresses } from "../utils/networkSafety.js";

// HLS proxy for sports streams: browsers cannot fetch cross-origin manifests,
// so playlists and segments are re-served same-origin. Only public http(s)
// destinations are reachable — the same SSRF boundary the rest of the app
// uses (scheme + credential + private-address checks), backed by the
// process-wide egress guard.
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

  const MANIFEST_TYPES = ["mpegurl", "application/vnd.apple.mpegurl"];
  const EXT_MANIFEST = /\.(m3u8|mpd)(\?|$)/i;

  function looksLikeManifest(url, contentType) {
    const ct = String(contentType || "").toLowerCase();
    if (MANIFEST_TYPES.some((x) => ct.includes(x))) return true;
    if (/^text\/plain|^application\/octet-stream/.test(ct) && EXT_MANIFEST.test(url)) return true;
    return EXT_MANIFEST.test(url) && !ct;
  }

  function proxied(target) {
    return `/api/sports/proxy?url=${encodeURIComponent(target)}`;
  }

  // Rewrite every URI in a playlist (media/variant lines, URI="..." keys,
  // #EXT-X-MAP, #EXT-X-MEDIA audio renditions) to route through the proxy,
  // resolving relative references against the playlist's own URL.
  function rewriteManifest(text, baseUrl) {
    return String(text)
      .split(/\r?\n/)
      .map((line) => {
        if (!line) return line;
        const uriAttr = line.match(/^(.*URI=")([^"]+)(".*)$/);
        if (uriAttr) {
          const abs = new URL(uriAttr[2], baseUrl).toString();
          return `${uriAttr[1]}${proxied(abs)}${uriAttr[3]}`;
        }
        if (line.startsWith("#")) return line;
        const abs = new URL(line, baseUrl).toString();
        return proxied(abs);
      })
      .join("\n");
  }

  app.get("/api/sports/proxy", kidsModeGuard, async (req, res) => {
    const raw = String(req.query.url || "");
    const validation = validateSafeHttpUrl(raw);
    if (!validation.ok) return res.status(400).json({ error: "invalid stream url" });
    const target = validation.url;
    try {
      await resolvePublicAddresses(target.hostname);
    } catch (_) {
      return res.status(400).json({ error: "unreachable stream host" });
    }
    try {
      const upstream = await fetch(target, {
        redirect: "follow",
        headers: {
          "user-agent": "Jetsam/1.0 (sports)",
          accept: "*/*",
          referer: `${target.protocol}//${target.host}/`,
        },
        signal: AbortSignal.timeout(20000),
      });
      if (!upstream.ok || !upstream.body) {
        return res.status(502).json({ error: "stream source unavailable" });
      }
      const contentType = upstream.headers.get("content-type") || "";
      if (looksLikeManifest(target, contentType)) {
        const text = await upstream.text();
        const finalUrl = upstream.url || target;
        res.setHeader("Content-Type", "application/vnd.apple.mpegurl");
        res.setHeader("Cache-Control", "no-store");
        return res.send(rewriteManifest(text, finalUrl));
      }
      // Segments / keys / init files: stream through with a short cache so
      // live re-buffering does not hammer the origin.
      res.setHeader("Content-Type", contentType || "video/mp2t");
      res.setHeader("Cache-Control", "public, max-age=15");
      res.status(upstream.status);
      const reader = upstream.body.getReader();
      const pump = async () => {
        try {
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            const ok = res.write(Buffer.from(value));
            if (!ok) await new Promise((resolve) => res.once("drain", resolve));
          }
          res.end();
        } catch (_) {
          try { res.end(); } catch (_) {}
          try { reader.cancel(); } catch (_) {}
        }
      };
      req.on("close", () => { try { reader.cancel(); } catch (_) {} });
      pump();
    } catch (_) {
      if (!res.headersSent) res.status(502).json({ error: "stream source unavailable" });
      else try { res.end(); } catch (_) {}
    }
  });
}
