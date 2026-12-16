/* SPDX-License-Identifier: GPL-3.0-or-later */
function upsertMeta(attr, key, content) {
  if (!content) return;
  let el = document.head.querySelector(`meta[${attr}="${key}"]`);
  if (!el) {
    el = document.createElement("meta");
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.setAttribute("content", content);
}

export function formatEpisodeCount(n) {
  const c = Number(n) || 0;
  return c === 1 ? "1 episode" : `${c} episodes`;
}
export function formatEpsShort(n) {
  const c = Number(n) || 0;
  return c === 1 ? "1 ep" : `${c} eps`;
}

export function formatRating(rating) {
  const n = Number(rating);
  if (!Number.isFinite(n) || n <= 0) return null;
  const v = n <= 1 ? n * 10 : n;
  return (Math.round(v * 10) / 10).toFixed(1);
}

export function absoluteUrl(url) {
  if (!url) return "";
  if (/^https?:\/\//i.test(url)) return url;
  return `${window.location.origin}${url.startsWith("/") ? url : `/${url}`}`;
}

export function setPageMeta({ title, description, image, url, type = "website", jsonLd, robots } = {}) {
  const fullTitle = title ? (String(title).includes("Jetsam") ? String(title) : `${title} · Jetsam`) : "Jetsam";
  const desc = String(description || "").replace(/\s+/g, " ").trim().slice(0, 220);
  const absImage = absoluteUrl(image);
  const absUrl = url || window.location.href;
  document.title = fullTitle;
  upsertMeta("name", "description", desc);
  upsertMeta("property", "og:title", fullTitle);
  upsertMeta("property", "og:description", desc);
  upsertMeta("property", "og:image", absImage);
  upsertMeta("property", "og:url", absUrl);
  upsertMeta("property", "og:type", type);
  let canon = document.head.querySelector('link[rel="canonical"]');
  if (!canon) {
    canon = document.createElement("link");
    canon.setAttribute("rel", "canonical");
    document.head.appendChild(canon);
  }
  if (absUrl) canon.setAttribute("href", absUrl);
  upsertMeta("name", "twitter:card", absImage ? "summary_large_image" : "summary");
  upsertMeta("name", "twitter:title", fullTitle);
  upsertMeta("name", "twitter:description", desc);
  upsertMeta("name", "twitter:image", absImage);
  if (robots) upsertMeta("name", "robots", robots);
  else { const r = document.head.querySelector('meta[name="robots"]'); if (r) r.remove(); }
  let script = document.getElementById("jetsam-jsonld");
  if (jsonLd) {
    if (!script) {
      script = document.createElement("script");
      script.id = "jetsam-jsonld";
      script.type = "application/ld+json";
      document.head.appendChild(script);
    }
    script.textContent = JSON.stringify(jsonLd);
  } else if (script) {
    script.remove();
  }
}

export function itemJsonLd(item, canonicalUrl) {
  if (!item) return null;
  const isSeries = item.kind === "tv" || item.kind === "anime";
  return {
    "@context": "https://schema.org",
    "@type": isSeries ? "TVSeries" : "Movie",
    name: item.title,
    description: item.overview || undefined,
    image: item.poster ? absoluteUrl(item.poster) : undefined,
    url: canonicalUrl || window.location.href,
    genre: item.genres && item.genres.length ? item.genres : undefined,
    datePublished: item.year ? String(item.year) : undefined,
    aggregateRating: item.rating ? { "@type": "AggregateRating", ratingValue: Number(item.rating), reviewCount: 1 } : undefined,
    numberOfEpisodes: item.episodeList && item.episodeList.length ? item.episodeList.length : undefined,
  };
}
