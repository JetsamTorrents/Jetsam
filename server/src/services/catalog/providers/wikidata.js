/* SPDX-License-Identifier: GPL-3.0-or-later */
function createWikidataProvider({ fetchJson }) {
  const wikidataCache = new Map();
  async function wikidataMeta(imdbId) {
    const id = String(imdbId || "").trim();
    if (!/^tt\d{7,10}$/i.test(id)) return null;
    const cached = wikidataCache.get(id);
    if (cached && Date.now() - cached.at < (cached.value ? 24 : 6) * 3600000) return cached.value;
    const query = [
      "SELECT ?item ?itemLabel ?itemDescription ?image ?logo ?banner ?publicationDate ?duration ?genreLabel ?countryLabel ?directorLabel WHERE {",
      '?item wdt:P345 "' + id + '".',
      "OPTIONAL { ?item wdt:P18 ?image. }",
      "OPTIONAL { ?item wdt:P154 ?logo. }",
      "OPTIONAL { ?item wdt:P948 ?banner. }",
      "OPTIONAL { ?item wdt:P577 ?publicationDate. }",
      "OPTIONAL { ?item wdt:P2047 ?duration. }",
      "OPTIONAL { ?item wdt:P136 ?genre. }",
      "OPTIONAL { ?item wdt:P495 ?country. }",
      "OPTIONAL { ?item wdt:P57 ?director. }",
      'SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }',
      "} LIMIT 8",
    ].join(" ");
    const params = new URLSearchParams({ query, format: "json" });
    try {
      const response = await fetchJson("https://query-next.wikidata.org/sparql?" + params, {
        timeout: 9000,
        headers: { Accept: "application/sparql-results+json" },
      });
      const rows = response && response.results && Array.isArray(response.results.bindings)
        ? response.results.bindings : [];
      if (!rows.length) {
        wikidataCache.set(id, { at: Date.now(), value: null });
        return null;
      }
      const first = rows[0];
      const values = (field) => [...new Set(rows.map((row) => row[field] && row[field].value).filter(Boolean))];
      const secureUrl = (field) => {
        const value = first[field] && String(first[field].value || "");
        return /^https?:\/\//i.test(value) ? value.replace(/^http:/i, "https:") : null;
      };
      const entityUrl = String(first.item && first.item.value || "");
      const entityId = entityUrl.match(/\bQ\d+$/)?.[0] || null;
      const publication = first.publicationDate && first.publicationDate.value || "";
      const duration = first.duration && first.duration.value || "";
      const meta = {
        wikidataId: entityId,
        wikidataUrl: entityId ? "https://www.wikidata.org/wiki/" + entityId : null,
        description: String(first.itemDescription && first.itemDescription.value || "").trim(),
        poster: secureUrl("image"),
        logo: secureUrl("logo"),
        banner: secureUrl("banner"),
        year: Number(String(publication).match(/\d{4}/)?.[0]) || null,
        runtime: Number(String(duration).replace(/^\+/, "")) || null,
        genres: values("genreLabel"),
        countries: values("countryLabel"),
        directors: values("directorLabel"),
      };
      wikidataCache.set(id, { at: Date.now(), value: meta });
      return meta;
    } catch (_) {
      wikidataCache.set(id, { at: Date.now(), value: null });
      return null;
    }
  }
  return { wikidataMeta };
}

export { createWikidataProvider };
