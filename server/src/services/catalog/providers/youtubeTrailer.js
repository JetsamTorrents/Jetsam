/* SPDX-License-Identifier: GPL-3.0-or-later */
function createYoutubeTrailerProvider({ fetchText, normalizeName, youtubeTrailerUrl }) {
  function pickTrailerFromResults(html, title) {
    const expression = /"videoId":"([A-Za-z0-9_-]{11})"[\s\S]{0,600}?"title":\{"runs":\[\{"text":"([^"]+)"/g;
    const wanted = new Set(normalizeName(title).split(" ").filter((word) => word.length >= 3));
    const seen = new Set();
    let best = null;
    let match;
    let order = 0;
    while ((match = expression.exec(html)) && order < 40) {
      order += 1;
      const [id, rawTitle] = [match[1], match[2]];
      if (seen.has(id)) continue;
      seen.add(id);
      const candidateTitle = String(rawTitle || "");
      const lower = candidateTitle.toLowerCase();
      let score = 0;
      if (/trailer|teaser/.test(lower)) score += 50;
      else if (/\bpv\b|preview|promo/.test(lower)) score += 25;
      else continue;
      if (/official|aniplex|crunchyroll|disney|netflix|hulu|hbo|prime video|trailer/.test(lower)) score += 10;
      const normalizedTitle = normalizeName(candidateTitle);
      for (const word of wanted) if (normalizedTitle.includes(word)) score += 12;
      if (/deutsch|german|staffel|spanisch|español|français/.test(lower)) score -= 35;
      if (/\d{4}/.test(candidateTitle) && /trailer/i.test(candidateTitle)) score += 2;
      if (!best || score > best.score) best = { id, score };
    }
    return best && best.score > 0 ? youtubeTrailerUrl(best.id) : null;
  }

  const trailerCache = new Map();
  async function findYoutubeTrailer(title, kindHint) {
    const clean = String(title || "").replace(/\s+/g, " ").trim();
    if (!clean) return null;
    const key = normalizeName(clean) + "|" + (kindHint || "");
    const cached = trailerCache.get(key);
    if (cached && Date.now() - cached.at < 6 * 3600000) return cached.url;
    const queries = [`${clean} official trailer`];
    if (kindHint === "anime") queries.push(`${clean} PV`, `${clean} teaser trailer`);
    else queries.push(`${clean} trailer`);

    for (const query of queries) {
      try {
        const html = await fetchText(`https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`, {
          timeout: 10000,
          headers: {
            "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36",
            Accept: "text/html",
          },
        });
        const url = pickTrailerFromResults(html, clean);
        if (url) {
          trailerCache.set(key, { at: Date.now(), url });
          return url;
        }
      } catch (_) {}
    }
    trailerCache.set(key, { at: Date.now(), url: null });
    return null;
  }
  return { findYoutubeTrailer };
}

export { createYoutubeTrailerProvider };
