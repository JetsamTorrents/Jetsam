/* SPDX-License-Identifier: GPL-3.0-or-later */
function createTorrentRelease({ magnetFromHash, hashFromMagnet }) {
  return function torrentRelease(title, hash, magnet, seeds, peers, size, source) {
    const name = String(title || "").replace(/\s+/g, " ").trim();
    const infoHash = String(hash || hashFromMagnet(magnet) || "").toLowerCase();
    const link = magnet && String(magnet).startsWith("magnet:")
      ? String(magnet)
      : (infoHash ? magnetFromHash(infoHash, name) : "");
    if (!name || !link) return null;
    // Torrent release utility - no text matching for quality
    // Quality should be provided by caller or left empty
    return {
      title: name,
      magnet: link,
      hash: infoHash,
      seeds: Number(seeds) || 0,
      peers: Number(peers) || 0,
      size: String(size || "").trim(),
      quality: "",
      source,
      category: "",
    };
  };
}

export { createTorrentRelease };
