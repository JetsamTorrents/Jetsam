/* SPDX-License-Identifier: GPL-3.0-or-later */
function createWikipediaProvider({ fetchJson, normalizeName, stripHtml }) {
  const wikipediaCache = new Map();
  async function wikipediaMeta(title, year) {
    const clean = String(title || "").trim();
    if (!clean) return null;
    const key = normalizeName(clean) + ":" + (year || "");
    const cached = wikipediaCache.get(key);
    if (cached && Date.now() - cached.at < (cached.value ? 24 : 3) * 3600000) return cached.value;
    try {
      const params = new URLSearchParams({
        action: "query",
        generator: "search",
        gsrsearch: clean,
        gsrnamespace: "0",
        gsrlimit: "8",
        prop: "pageimages|pageprops|extracts|info",
        piprop: "original|thumbnail",
        pithumbsize: "1280",
        exintro: "1",
        explaintext: "1",
        inprop: "url",
        format: "json",
        formatversion: "2",
      });
      const response = await fetchJson("https://en.wikipedia.org/w/api.php?" + params, { timeout: 7000 });
      const pages = Array.isArray(response && response.query && response.query.pages)
        ? response.query.pages : Object.values((response && response.query && response.query.pages) || {});
      const target = normalizeName(clean);
      const matches = pages.map((page) => {
        const titleWithoutDisambiguator = String(page.title || "").replace(/\s+\([^)]*\)\s*$/, "");
        const exact = normalizeName(titleWithoutDisambiguator) === target;
        const pageYear = Number((String(page.title || "").match(/\b(19|20)\d{2}\b/) || [])[0]) || null;
        if (year && pageYear && Math.abs(Number(year) - pageYear) > 1) return null;
        return exact ? { page, pageYear } : null;
      }).filter(Boolean);
      const best = matches[0];
      if (!best) {
        wikipediaCache.set(key, { at: Date.now(), value: null });
        return null;
      }
      const page = best.page;
      const image = page.original || page.thumbnail || null;
      const imageUrl = image && /^https:\/\//i.test(String(image.source || "")) ? image.source : null;
      const ratio = image && Number(image.width) > 0 && Number(image.height) > 0
        ? Number(image.width) / Number(image.height) : 0;
      const meta = {
        overview: stripHtml(page.extract).slice(0, 6000),
        poster: imageUrl && ratio > 0 && ratio < 1.15 ? imageUrl : null,
        backdrop: imageUrl && ratio >= 1.15 ? imageUrl : null,
        wikipediaUrl: /^https:\/\//i.test(String(page.fullurl || "")) ? page.fullurl : null,
        wikidataId: page.pageprops && /^Q\d+$/.test(String(page.pageprops.wikibase_item || ""))
          ? page.pageprops.wikibase_item : null,
        year: best.pageYear,
      };
      wikipediaCache.set(key, { at: Date.now(), value: meta });
      return meta;
    } catch (_) {
      wikipediaCache.set(key, { at: Date.now(), value: null });
      return null;
    }
  }
  return { wikipediaMeta };
}

export { createWikipediaProvider };
