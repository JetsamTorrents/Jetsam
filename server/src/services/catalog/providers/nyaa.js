/* SPDX-License-Identifier: GPL-3.0-or-later */
"use strict";

function createNyaaProvider({ fetchText, decodeEntities, magnetFromHash, hashFromMagnet, cleanNyaaQuery }) {
  function parseNyaaRss(xml) {
    const items = [];
    const blocks = String(xml).match(/<item>[\s\S]*?<\/item>/g) || [];
    for (const block of blocks.slice(0, 100)) {
      const title = decodeEntities((block.match(/<title>([\s\S]*?)<\/title>/) || [])[1] || "");
      const enclosure = (block.match(/<enclosure[^>]*url="([^"]+)"/) || [])[1] || "";
      const link = decodeEntities((block.match(/<link>([\s\S]*?)<\/link>/) || [])[1] || "");
      const infoHash = String((block.match(/<nyaa:infoHash>([^<]+)<\/nyaa:infoHash>/) || [])[1] || "").trim();
      const magnet = enclosure.startsWith("magnet:")
        ? enclosure
        : (link.startsWith("magnet:") ? link : (infoHash ? magnetFromHash(infoHash, title) : ""));
      const seeds = Number((block.match(/<nyaa:seeders>([^<]+)<\/nyaa:seeders>/) || [])[1] || 0);
      const peers = Number((block.match(/<nyaa:leechers>([^<]+)<\/nyaa:leechers>/) || [])[1] || 0);
      const size = decodeEntities((block.match(/<nyaa:size>([^<]+)<\/nyaa:size>/) || [])[1] || "");
      const hash = hashFromMagnet(magnet) || infoHash.toLowerCase();
      if (title) items.push({ title, magnet, hash, seeds, peers, size });
    }
    return items;
  }

  async function nyaaSearch(query) {
    const url = `https://nyaa.si/?page=rss&q=${encodeURIComponent(cleanNyaaQuery(query))}&c=1_2&f=0`;
    return parseNyaaRss(await fetchText(url, { timeout: 20000 }));
  }

  function parseNyaaHtml(html) {
    const out = [];
    const chunks = String(html || "").split(/<tr[\s>]/).slice(1);
    for (const chunk of chunks) {
      const titleMatch = chunk.match(/<a href="\/view\/\d+" title="([^"]+)"/);
      if (!titleMatch) continue;
      const magnetMatch = chunk.match(/href="(magnet:[^"]+)"/);
      if (!magnetMatch) continue;
      const title = decodeEntities(titleMatch[1]);
      const magnet = magnetMatch[1].replace(/&amp;/g, "&").replace(/&quot;/g, '"');
      const cells = [...chunk.matchAll(/<td[^>]*class="text-center"[^>]*>([\s\S]*?)<\/td>/g)]
        .map((cell) => decodeEntities(cell[1].replace(/<[^>]+>/g, "")).trim());
      const sizeIndex = cells.findIndex((cell) => /\d+(\.\d+)?\s*(GiB|MiB|KiB)/.test(cell));
      const size = sizeIndex >= 0 ? cells[sizeIndex] : "";
      const seeds = sizeIndex >= 0 ? Number(cells[sizeIndex + 2]) || 0 : 0;
      const peers = sizeIndex >= 0 ? Number(cells[sizeIndex + 3]) || 0 : 0;
      if (title) out.push({ title, magnet, hash: hashFromMagnet(magnet), seeds, peers, size, source: "Nyaa" });
    }
    return out;
  }

  async function nyaaHtmlPage(query, page, sort, order, filter, category) {
    const cleanQuery = cleanNyaaQuery(query);
    if (!cleanQuery) return [];
    const params = new URLSearchParams({
      q: cleanQuery,
      c: String(category || "1_2"),
      f: String(filter || "0"),
      p: String(page || 1),
    });
    if (sort) params.set("s", sort);
    if (order) params.set("o", order);
    const html = await fetchText(`https://nyaa.si/?${params}`, {
      timeout: 20000,
      headers: {
        "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36",
        Accept: "text/html",
      },
    });
    return parseNyaaHtml(html);
  }

  async function nyaaSearchPaged(query, maxPages, opts = {}) {
    const byHash = new Map();
    const budget = Math.max(1, Math.floor(Number(maxPages) || 1));
    for (let start = 1; start <= budget; start += 4) {
      const pages = [];
      for (let page = start; page < Math.min(start + 4, budget + 1); page++) pages.push(page);
      const results = await Promise.allSettled(pages.map((page) =>
        nyaaHtmlPage(query, page, opts.sort, opts.order, opts.filter, opts.category)
      ));
      let fresh = 0;
      let anyRows = false;
      for (const result of results) {
        if (result.status !== "fulfilled") continue;
        if (result.value.length) anyRows = true;
        for (const release of result.value) {
          const key = release.hash || release.magnet || release.title;
          if (key && !byHash.has(key)) {
            byHash.set(key, release);
            fresh += 1;
          }
        }
      }
      if (!anyRows || fresh === 0) break;
    }
    return [...byHash.values()];
  }

  async function subspleaseRecentReleases() {
    try {
      const xml = await fetchText("https://subsplease.org/rss/?r=1080", {
        timeout: 15000,
        headers: { "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/126.0 Safari/537.36" },
      });
      const out = [];
      const blocks = String(xml).match(/<item>[\s\S]*?<\/item>/g) || [];
      for (const block of blocks) {
        const title = decodeEntities((block.match(/<title>([\s\S]*?)<\/title>/) || [])[1] || "");
        const link = decodeEntities((block.match(/<link>([\s\S]*?)<\/link>/) || [])[1] || "");
        const magnet = link.startsWith("magnet:") ? link : "";
        if (!title || !magnet) continue;
        const bytes = Number((block.match(/<enclosure[^>]*length="(\d+)"/) || [])[1] || 0);
        out.push({
          title,
          magnet,
          hash: hashFromMagnet(magnet),
          seeds: 0,
          peers: 0,
          size: bytes ? `${(bytes / 1073741824).toFixed(2)} GiB` : "",
          source: "SubsPlease",
        });
      }
      return out;
    } catch (_) {
      return [];
    }
  }

  return { nyaaSearch, nyaaSearchPaged, subspleaseRecentReleases };
}

module.exports = { createNyaaProvider };
