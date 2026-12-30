/* SPDX-License-Identifier: GPL-3.0-or-later */
function createTorrentRelease({ magnetFromHash, hashFromMagnet }) {
  return function torrentRelease(title, hash, magnet, seeds, peers, size, source) {
    const name = String(title || "").replace(/\s+/g, " ").trim();
    const infoHash = String(hash || hashFromMagnet(magnet) || "").toLowerCase();
    const link = magnet && String(magnet).startsWith("magnet:")
      ? String(magnet)
      : (infoHash ? magnetFromHash(infoHash, name) : "");
    if (!name || !link) return null;
    const qualityMatch = name.match(/\b(2160p|1080p|720p|480p|4K)\b/i);
    return {
      title: name,
      magnet: link,
      hash: infoHash,
      seeds: Number(seeds) || 0,
      peers: Number(peers) || 0,
      size: String(size || "").trim(),
      quality: qualityMatch ? qualityMatch[1].toUpperCase() : "",
      source,
      category: "",
    };
  };
}

export { createTorrentRelease };
