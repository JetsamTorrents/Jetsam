/* SPDX-License-Identifier: GPL-3.0-or-later */
function createEztvProvider({ fetchJson, magnetFromHash, hashFromMagnet }) {
  function eztvItem(t) {
    const magnet = t.magnet_url || magnetFromHash(hashFromMagnet(t.magnet_url), t.title);
    const hash = hashFromMagnet(magnet);
    const sizeBytes = t.size_bytes ? `${(Number(t.size_bytes) / 1073741824).toFixed(2)} GB` : "";
    // EZTV no longer reliably hosts per-torrent images; use the API's image_url
    // when it exists, otherwise leave poster null (client shows a title card).
    const poster = t.image_url || null;
    const titleStr = String(t.title || "");
    const qm = titleStr.match(/\b(2160p|1080p|720p|480p|4K)\b/i);
    const quality = qm ? qm[1].toUpperCase() : "";
    return { key: `tv:eztv:${hash || t.id}`, kind: "tv", source: "eztv", sourceId: hash || String(t.id || ""),
      title: t.title || "", year: null, poster,
      overview: "", rating: null, genres: [], magnets: magnet ? [{ label: sizeBytes || "EZTV", magnet, hash, seeds: t.seeds || 0, peers: t.peers || 0, size: sizeBytes, quality, source: "EZTV" }] : [] };
  }
  async function eztvList(params = {}) {
    const domains = ["eztv.re", "eztv.yt", "eztvx.to"];
    let lastErr;
    for (const d of domains) {
      try {
        const qs = new URLSearchParams({ limit: "48", ...params });
        const data = await fetchJson(`https://${d}/api/get-torrents?${qs}`);
        const list = data.torrents || [];
        if (list.length) return list.map(eztvItem);
      } catch (e) { lastErr = e; }
    }
    throw lastErr || new Error("EZTV empty");
  }
  return { eztvItem, eztvList };
}

export { createEztvProvider };
