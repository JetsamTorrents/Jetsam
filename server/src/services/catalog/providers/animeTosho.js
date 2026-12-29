/* SPDX-License-Identifier: GPL-3.0-or-later */
import { createTorrentRelease } from "./torrentRelease.js";

function createAnimeToshoProvider({ fetchJson, magnetFromHash, hashFromMagnet }) {
  const release = createTorrentRelease({ magnetFromHash, hashFromMagnet });

  function sizeLabel(bytes) {
    const value = Number(bytes);
    if (!Number.isFinite(value) || value <= 0) return "";
    if (value >= 1073741824) return `${(value / 1073741824).toFixed(2)} GB`;
    if (value >= 1048576) return `${Math.round(value / 1048576)} MB`;
    return "";
  }

  async function search(query) {
    const q = String(query || "").trim();
    if (!q) return [];
    const data = await fetchJson(`https://feed.animetosho.org/json?only_tor=1&q=${encodeURIComponent(q)}`, { timeout: 15000 });
    const rows = Array.isArray(data) ? data : [];
    return rows.slice(0, 80).map((row) => release(
      row.title || row.torrent_name, row.info_hash || row.torrent_infohash,
      row.magnet_uri || row.magnet, row.seeders, row.leechers,
      sizeLabel(row.total_size), "AnimeTosho",
    )).filter(Boolean);
  }

  return { search };
}

export { createAnimeToshoProvider };
