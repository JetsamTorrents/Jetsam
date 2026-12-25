/* SPDX-License-Identifier: GPL-3.0-or-later */
"use strict";

const VIDEO_RE = /\.(mkv|mp4|webm|avi|mov|m4v)$/i;

// Episode number embedded in a torrent filename ("Show - 07 [1080p].mkv",
// "Show S02E07", "Show EP1163"). Used to pick the right file inside
// multi-episode pack torrents instead of blindly taking the largest file.
function parseFileEpisode(name) {
  const n = String(name || "");
  let m = n.match(/\bS(\d{1,2})E(\d{1,4})\b/i);
  if (m) return { season: Number(m[1]), episode: Number(m[2]) };
  m = n.match(/\bEP(\d{1,4})\b/i);
  if (m) return { episode: Number(m[1]) };
  m = n.match(/(?:^|[\s._\-–—\[])E(\d{1,4})(?:v\d)?(?=[\s._\-)\[]|$)/i);
  if (m) return { episode: Number(m[1]) };
  m = n.match(/[-–—. ]\s*(\d{1,4})(?:v\d)?(?=[\s._\-)\[]|$)/);
  if (m) return { episode: Number(m[1]) };
  return null;
}
function pickTorrentFile(files, wantedEpisode, wantedSeason) {
  const vids = (files || []).filter((f) => VIDEO_RE.test(f.name));
  if (!vids.length) return null;
  const sorted = [...vids].sort((a, b) => (b.length || 0) - (a.length || 0));
  const want = Number(wantedEpisode);
  if (!Number.isFinite(want) || want <= 0) return sorted[0];
  const wseason = Number(wantedSeason) || 0;
  let best = null, bestScore = -1;
  for (const f of sorted) {
    const pe = parseFileEpisode(f.name);
    if (!pe || pe.episode !== want) continue;
    let score = 100 + Math.min(10, (f.length || 0) / 1e8);
    if (wseason && pe.season === wseason) score += 40;
    else if (wseason && pe.season && pe.season !== wseason) score -= 50;
    else if (pe.season) score += 5;
    if (score > bestScore) { bestScore = score; best = f; }
  }
  return best || sorted[0];
}

module.exports = { parseFileEpisode, pickTorrentFile };
