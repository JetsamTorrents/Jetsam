/* SPDX-License-Identifier: GPL-3.0-or-later */

/**
 * ETTV torrent provider
 * Similar to EZTV, provides TV show torrents
 * Uses direct API calls
 */

export function createEttvProvider({ fetchJson, fetchText, magnetFromHash, hashFromMagnet }) {
  const BASE_URL = "https://ettv.tv";

  /**
   * Search for TV show torrents
   * Uses direct API calls
   */
  async function search(query, page = 1) {
    try {
      // ETTV provides a simple search API
      const url = `${BASE_URL}/search?keyword=${encodeURIComponent(query)}&page=${page}`;
      const html = await fetchText(url, { timeout: 15000 });
      
      // Parse HTML to extract torrent information
      // This is a simplified parser - in production, use a proper HTML parser
      const results = [];
      
      // Look for torrent entries in the HTML
      // ETTV format: each torrent is in a div with class "torrent"
      const torrentRegex = /<div class="torrent">.*?<a href="\/torrent\/(\d+)".*?>(.*?)<\/a>.*?<span class="size">(.*?)<\/span>.*?<span class="seeds">(.*?)<\/span>.*?<span class="leechers">(.*?)<\/span>/gis;
      
      let match;
      while ((match = torrentRegex.exec(html)) !== null) {
        const torrentId = match[1];
        const title = match[2].trim();
        const size = match[3].trim();
        const seeds = parseInt(match[4]) || 0;
        const peers = parseInt(match[5]) || 0;
        
        // Create magnet URL
        const magnet = magnetFromHash(null, title);
        
        results.push({
          title: title,
          magnet: magnet,
          hash: "",
          seeds: seeds,
          peers: peers,
          size: size,
          quality: "", // No text matching - use video metadata
          source: "ETTV",
          category: "TV",
        });
      }
      
      return results;
    } catch (error) {
      console.error("[ETTV] Search error:", error.message);
      return [];
    }
  }

  return { search };
}
