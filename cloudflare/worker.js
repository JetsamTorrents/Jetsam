/* SPDX-License-Identifier: GPL-3.0-or-later */
/**
 * Same-origin API, crawler metadata, and WebSocket proxy for the static
 * Jetsam frontend.
 *
 * The API origin is configuration-only: request paths and query strings are
 * forwarded, but clients cannot choose an upstream host.
 */
const DEFAULT_API_ORIGIN = "https://jetsam.of.to";
const CRAWLER_USER_AGENT = /googlebot|bingbot|duckduckbot|baiduspider|yandexbot|facebookexternalhit|twitterbot|slackbot|discordbot|whatsapp|telegrambot|applebot/i;

function getApiOrigin(env) {
  const value = String(env.JETSAM_API_ORIGIN || DEFAULT_API_ORIGIN).trim();
  const origin = new URL(value);

  if (
    origin.protocol !== "https:" ||
    origin.username ||
    origin.password ||
    origin.pathname !== "/" ||
    origin.search ||
    origin.hash
  ) {
    throw new TypeError("JETSAM_API_ORIGIN must be an HTTPS origin without a path.");
  }

  return origin;
}

export default {
  async fetch(request, env) {
    const incoming = new URL(request.url);
    const isSitemap = incoming.pathname === "/sitemap.xml";
    const itemMatch = incoming.pathname.match(/^\/(?:watch|show)\/([A-Za-z0-9_-]{16,80})\/?$/);
    const isCrawler = CRAWLER_USER_AGENT.test(request.headers.get("User-Agent") || "");
    const isApi = incoming.pathname === "/api" || incoming.pathname.startsWith("/api/");
    const seoPath = isSitemap
      ? "/api/seo/sitemap"
      : itemMatch && isCrawler
        ? `/api/seo-page/item/${encodeURIComponent(itemMatch[1])}`
        : "";

    if (!isApi && !seoPath) {
      if (env.ASSETS && typeof env.ASSETS.fetch === "function") return env.ASSETS.fetch(request);
      return new Response("Not found", { status: 404 });
    }

    const browserOrigin = request.headers.get("Origin");
    const isWebSocket = request.headers.get("Upgrade")?.toLowerCase() === "websocket";
    const safeMethodWithoutOrigin = ["GET", "HEAD", "OPTIONS"].includes(request.method);

    if (
      (isWebSocket && !browserOrigin) ||
      (browserOrigin && browserOrigin !== incoming.origin) ||
      (!browserOrigin && !safeMethodWithoutOrigin)
    ) {
      return new Response("Cross-origin API requests are not allowed.", {
        status: 403,
        headers: { "Cache-Control": "no-store" },
      });
    }

    let apiOrigin;
    try {
      apiOrigin = getApiOrigin(env);
    } catch {
      return new Response("Invalid JETSAM_API_ORIGIN configuration.", {
        status: 500,
        headers: { "Cache-Control": "no-store" },
      });
    }

    const targetPath = seoPath || incoming.pathname;
    const target = new URL(targetPath + incoming.search, apiOrigin);
    const headers = new Headers(request.headers);

    // The browser has already been checked against this Worker origin. Present
    // the configured API origin upstream so Jetsam can validate WebSocket
    // upgrades against its own origin allowlist.
    headers.delete("Host");
    headers.set("Origin", apiOrigin.origin);
    headers.set("X-Forwarded-Host", incoming.host);
    headers.set("X-Forwarded-Proto", incoming.protocol.slice(0, -1));

    const init = {
      method: request.method,
      headers,
      redirect: "manual",
    };

    if (request.method !== "GET" && request.method !== "HEAD") {
      init.body = request.body;
    }

    try {
      return await fetch(new Request(target, init));
    } catch {
      return new Response("The configured Jetsam API is unavailable.", {
        status: 502,
        headers: {
          "Cache-Control": "no-store",
          "Content-Type": "text/plain; charset=utf-8",
        },
      });
    }
  },
};
