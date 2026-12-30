/* SPDX-License-Identifier: GPL-3.0-or-later */
import { createTorrentRelease } from "./torrentRelease.js";

function createTorrentFunkProvider({ fetchJson, magnetFromHash, hashFromMagnet }) {
  const release = createTorrentRelease({ magnetFromHash, hashFromMagnet });

  async function search(query, category) {
    const q = String(query || "").trim();
    if (!q) return [];
    const params = new URLSearchParams({ q, limit: "40", sort: "seeds" });
    if (category) params.set("category", category);
    const data = await fetchJson(`https://www.torrentfunk.com/api/search.json?${params}`, { timeout: 12000 });
    const rows = Array.isArray(data?.results) ? data.results : [];
    return rows.map((row) => release(
      row.name, row.infohash, row.magnet, row.seeders || row.seeds,
      row.leechers || row.peers, row.size, "TorrentFunk",
    )).filter(Boolean);
  }

  return { search };
}

export { createTorrentFunkProvider };
