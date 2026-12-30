/* SPDX-License-Identifier: GPL-3.0-or-later */
import { createTorrentRelease } from "./torrentRelease.js";

function createSolidTorrentsProvider({ fetchJson, magnetFromHash, hashFromMagnet }) {
  const release = createTorrentRelease({ magnetFromHash, hashFromMagnet });

  async function search(query, category) {
    const q = String(query || "").trim();
    if (!q) return [];
    const categoryQuery = category ? `&category=${encodeURIComponent(category)}` : "";
    const data = await fetchJson(`https://solidtorrents.to/api/v1/search?q=${encodeURIComponent(q)}&limit=30${categoryQuery}`, { timeout: 12000 });
    const rows = Array.isArray(data?.results || data?.torrents) ? (data.results || data.torrents) : [];
    return rows.map((row) => release(
      row.title || row.name, row.infohash || row.infoHash, row.magnet,
      row.seeders || row.seeds, row.leechers || row.peers, row.size, "SolidTorrents",
    )).filter(Boolean);
  }

  return { search };
}

export { createSolidTorrentsProvider };
