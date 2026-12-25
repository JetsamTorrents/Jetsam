/* SPDX-License-Identifier: GPL-3.0-or-later */
"use strict";

function normalizeName(s) {
  return String(s || "").toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim().replace(/\s+/g, " ");
}
function slugify(s) { return normalizeName(s).replace(/ /g, "-"); }
function parseRelease(title) {
  const t = String(title || "");
  let season = 0;
  let episode = 0;
  let code = "";
  let showPart = t;
  const se = t.match(/\bS(\d{1,3})E(\d{1,3})\b/i);
  const alt = t.match(/\b(\d{1,2})x(\d{2,3})\b/);
  const epCode = t.match(/(?:^|[\s._\-])EP?\s*(\d{1,4})\b/i);
  const date = t.match(/\b((?:19|20)\d{2})[ ._-](\d{2})[ ._-](\d{2})\b/);
  const m = se || alt;
  if (m) {
    season = Number(m[1]);
    episode = Number(m[2]);
    code = `s${String(season).padStart(2, "0")}e${String(episode).padStart(2, "0")}`;
    showPart = t.slice(0, m.index);
  } else if (epCode && Number(epCode[1]) < 1900) {
    // Bare episode codes ("Show EP123", "Show E08"): season unknown (0), but
    // the release still groups under its show instead of being dropped.
    season = 0;
    episode = Number(epCode[1]);
    code = `s00e${String(episode).padStart(2, "0")}`;
    showPart = t.slice(0, epCode.index);
  } else if (date) {
    code = `d${date[1]}-${date[2]}-${date[3]}`;
    showPart = t.slice(0, date.index);
  } else {
    return null;
  }
  let showClean = showPart.replace(/[.]+/g, " ").replace(/[_]+/g, " ").replace(/\s+/g, " ").trim();
  showClean = showClean.replace(/\b(720p|1080p|2160p|480p|4k|hdtv|web|webrip|web-dl|bluray|bdrip|dvdrip|x264|x265|hevc|h\.?264|h\.?265|aac|ac3|dts)\b.*$/i, "").trim();
  const yearM = showClean.match(/\s+((?:19|20)\d{2})\s*$/);
  const showTitle = (yearM ? showClean.slice(0, yearM.index) : showClean).trim() || t.trim();
  const slug = slugify(showTitle);
  if (!slug) return null;
  const qm = t.match(/\b(2160p|1080p|720p|480p|4K)\b/i);
  return { season, episode, code, showTitle, slug, quality: qm ? qm[1].toUpperCase() : "" };
}

function parseJikanAge(rating) {
  const m = String(rating || "").match(/^([A-Za-z0-9+]+)\s*-/);
  if (!m) return null;
  const token = m[1].toUpperCase();
  if (token === "RX") return "18+";
  if (token === "R+") return "17+";
  if (token === "R") return "17+";
  if (["G", "PG", "PG-13"].includes(token)) return token;
  return null;
}

function normalizeStoredRating(v) {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.round((n <= 1 ? n * 10 : n) * 10) / 10;
}

function cleanNyaaQuery(q) {
  // Curly apostrophes (AniList English titles) make Nyaa return an empty
  // page; CJK native-title aliases match nothing there either.
  return String(q || "")
    .replace(/[’‘′]/g, "'")
    .replace(/[　-鿿＀-￯]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function parseAnimeRelease(title) {
  let t = String(title || "").trim();
  const extM = t.match(/\.(mkv|mp4|avi|webm|m4v)$/i);
  if (extM) t = t.slice(0, -extM[0].length);
  // Strip every leading [group] (box-set names stack several:
  // "[CJK/Naruto Shippuuden][386-412TV][BOX7][...][MKV]") and remember them;
  // the readable latin name often lives inside one of those brackets.
  const leadGroups = [];
  let gm;
  while ((gm = t.match(/^\[([^\]]{1,160})\]\s*/))) {
    leadGroups.push(gm[1].trim());
    t = t.slice(gm[0].length).trim();
  }
  const group = leadGroups[0] || "";
  const quality = ((title.match(/\b(2160p|1080p|720p|480p|4K)\b/i) || [])[1] || "").toUpperCase();
  // Repack batches: "Show (01-12)", "[01-12]", "Show 01~12", "[386-412TV]"
  const batchM = String(title).match(/[\[(](\d{1,3})\s*[-~]\s*(\d{1,3})[A-Za-z]{0,4}[\])]/) || t.match(/\s(\d{1,3})\s*~\s*(\d{1,3})(?=\s|$)/);
  let season = 0, episode = 0, from = 0, to = 0, rest = t;
  const seM = t.match(/\bS(\d{1,2})\s*E(\d{1,4})(?:v\d)?\b/i) || t.match(/\b(\d{1,2})x(\d{2,3})\b/);
  const sM = t.match(/\bS(\d{1,2})\b\s*(?:-|—|ep\.?|episode)?\s*(\d{1,4})(?:v\d)?\b/i);
  const epM = t.match(/(?:^|\s)[-–—]\s*(\d{1,4})(?:v\d)?(?=\s|\[|\(|$)/);
  const epWordM = t.match(/\bEpisode\s+(\d{1,4})\b/i);
  // Bare range packs: "One Piece 1100-1104 (BD ...)", "East Blue (E001-E130)".
  // Without this they fell through to episode 0 and rendered as Specials.
  const bareRangeM = t.match(/(?:^|[\s\-–—\(\[])(\d{1,4})\s*[-~]\s*(\d{1,4})(?=[\s\[\(\)]|$)/)
    || t.match(/\bE(\d{1,4})\s*[-~]\s*E?(\d{1,4})(?=[\s\[\(\)]|$)/i);
  const validRange = bareRangeM && Number(bareRangeM[2]) - Number(bareRangeM[1]) >= 2 && Number(bareRangeM[2]) > Number(bareRangeM[1]);
  // Standalone episode codes: "One Piece EP1163", "Show E08", "- EP01"
  const epCodeM = t.match(/(?:^|[\s\-–—\[])EP?\s*(\d{1,4})(?:v\d)?(?=\s|[\[\(]|$)/i);
  let bareEpM = null;
  const seasonHint = t.match(/\b(?:Season|S)\s*(\d{1,2})(?:v\d)?\b/i) || t.match(/\b(\d{1,2})(?:st|nd|rd|th)\s+Season\b/i);
  if (seM) {
    season = Number(seM[1]); episode = Number(seM[2]);
    rest = t.slice(0, seM.index);
  } else if (sM && !batchM) {
    season = Number(sM[1]); episode = Number(sM[2]);
    rest = t.slice(0, sM.index);
  } else if (validRange && !batchM) {
    season = seasonHint ? Number(seasonHint[1]) : 1;
    from = Number(bareRangeM[1]); to = Number(bareRangeM[2]);
    rest = t.slice(0, bareRangeM.index);
  } else if (epCodeM && !batchM) {
    season = seasonHint ? Number(seasonHint[1]) : 1; episode = Number(epCodeM[1]);
    rest = t.slice(0, epCodeM.index);
  } else if (epWordM) {
    season = seasonHint ? Number(seasonHint[1]) : 1; episode = Number(epWordM[1]);
    rest = t.slice(0, epWordM.index);
  } else if (epM) {
    season = seasonHint ? Number(seasonHint[1]) : 1; episode = Number(epM[1]);
    rest = t.slice(0, epM.index);
  } else if (!batchM && (bareEpM = t.match(/\s(\d{1,3})(?:v\d)?\s*(?=(?:\s*[\[\(])|(?:\s*$))/))) {
    // Bare trailing number: "Steel Ball Run - JoJo's Bizarre Adventure 06 (1080p)".
    // {1,3} digits keeps years (2024) from being read as episode numbers.
    season = seasonHint ? Number(seasonHint[1]) : 1; episode = Number(bareEpM[1]);
    rest = t.slice(0, bareEpM.index);
  } else if (batchM) {
    from = Number(batchM[1]); to = Number(batchM[2]);
    rest = t.slice(0, batchM.index);
  }
  if (!season && seasonHint) season = Number(seasonHint[1]);
  if (!season) season = 1;
  let showTitle = rest
    .replace(/[._]+/g, " ")
    .replace(/[\[\(].*?[\]\)]/g, " ")
    .replace(/\b(?:Season|S)\s*\d{1,2}\s*$/i, "")
    .replace(/\b(?:Part)\s*\d{1,2}\s*$/i, "")
    .replace(/\b(?:1080p|720p|2160p|480p|4K|BluRay|BDRip|WEB-?DL|WEB-?Rip|HDTV|HEVC|x264|x265|AAC|FLAC|Dual Audio|English Dub|Multi Sub(?:title)?s?)\b.*$/i, "")
    .replace(/[\[\(\s\-–—]+$/, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!showTitle || /[\[\]]/.test(showTitle) || !/[A-Za-z]/.test(showTitle)) {
    // Box-set names put the readable title inside a bracket group
    // ("[CJK/Naruto Shippuuden][...]"): mine the best latin segment instead
    // of showing the whole filename as the show name.
    let bestSeg = "";
    let bestScore = -1;
    for (const g of leadGroups) {
      for (const seg of String(g).split("/")) {
        const s = seg.trim();
        if (!/[A-Za-z]{3,}/.test(s)) continue;
        if (/\b(1080p|720p|2160p|480p|BDRip|WEBRip|WEB-?DL|HEVC|x265|FLAC|MKV|BOX\d*|TV|USA\.Ver)\b/i.test(s)) continue;
        const score = (s.match(/[A-Za-z]/g) || []).length + (/\s/.test(s) ? 10 : 0);
        if (score > bestScore) { bestScore = score; bestSeg = s; }
      }
    }
    if (bestSeg) showTitle = bestSeg.replace(/[._]+/g, " ").replace(/\s+/g, " ").trim();
  }
  if (!showTitle) showTitle = t.replace(/\s+/g, " ").trim();
  const slug = slugify(showTitle);
  if (!slug) return null;
  return { group, quality, season, episode, from, to, showTitle, slug, isBatch: !episode && !!to, seasonExplicit: !!(seM || sM || seasonHint) };
}
function animeTitles(item) {
  const list = [item && item.title, ...((item && item.altTitles) || [])].filter(Boolean);
  return list.map((s) => normalizeName(String(s).replace(/\b(?:season|part)\s*\d+\b/gi, "").replace(/\s+/g, " ").trim())).filter(Boolean);
}
function releaseMatchesTitle(releaseSlug, item) {
  // Slugs are hyphenated ("one-piece") while titles normalize to spaced words
  // ("one piece"); compare in spaced form or multi-word titles never match.
  const rel = String(releaseSlug || "").replace(/-/g, " ").replace(/\s+/g, " ").trim();
  if (!rel) return false;
  const relTokens = rel.split(" ").filter(Boolean);
  const relSet = new Set(relTokens);
  const seasonish = (w) => /^(season|part|s\d+|\d+(?:st|nd|rd|th)?|final|the)$/.test(w) || w.length <= 2;
  const DISCRIMINATORS = new Set(["movie", "film", "ova", "ona", "special", "specials", "episode"]);
  const titles = animeTitles(item);
  // Primary-title gate: a movie/special/spin-off entry whose own name extends
  // the franchise name must not inherit the series' releases just because an
  // alias (often the bare franchise romaji) matches exactly.
  const primary = titles[0] || "";
  if (primary && primary !== rel) {
    const pTokens = primary.split(" ").filter(Boolean);
    const pSet = new Set(pTokens);
    if ([...pSet].some((w) => DISCRIMINATORS.has(w) && !relSet.has(w))) return false;
    if (primary.startsWith(rel + " ")) {
      const extra = pTokens.slice(relTokens.length);
      if (extra.length && !extra.every(seasonish)) return false;
    } else if (rel.startsWith(primary + " ")) {
      const extra = relTokens.slice(pTokens.length);
      if (extra.length > 2 && !extra.every(seasonish)) return false;
    }
  }
  for (const t of titles) {
    if (!t) continue;
    if (rel === t) return true;
    const tTokens = t.split(" ").filter(Boolean);
    const tSet = new Set(tTokens);
    const onlyRel = [...relSet].filter((w) => !tSet.has(w) && DISCRIMINATORS.has(w));
    const onlyTitle = [...tSet].filter((w) => !relSet.has(w) && DISCRIMINATORS.has(w));
    if (onlyRel.length || onlyTitle.length) continue;
    if (rel.startsWith(t + " ") || t.startsWith(rel + " ")) {
      const extra = rel.startsWith(t + " ") ? relTokens.slice(tTokens.length) : tTokens.slice(relTokens.length);
      if (extra.length <= 2 || extra.every(seasonish)) return true;
      continue;
    }
    // Contiguous subsequence (spin-off names like "Koisuru One Piece"): only
    // season-ish extras may differ, otherwise it is a different show.
    const joinedRel = relTokens.join(" ");
    const joinedT = tTokens.join(" ");
    if (joinedT.includes(joinedRel) || joinedRel.includes(joinedT)) {
      const extra = joinedT.includes(joinedRel)
        ? tTokens.filter((w) => !relSet.has(w))
        : relTokens.filter((w) => !tSet.has(w));
      if (extra.every(seasonish)) return true;
    }
    if (rel.includes(t) && t.length >= 8) return true;
    const a = new Set(relTokens.filter((w) => w.length > 1));
    const b = new Set(tTokens.filter((w) => w.length > 1));
    if (!a.size || !b.size) continue;
    const shared = [...a].filter((w) => b.has(w)).length;
    const jaccard = shared / new Set([...a, ...b]).size;
    const diff = [...new Set([...a, ...b])].filter((w) => !(a.has(w) && b.has(w)));
    if (jaccard >= 0.6 && diff.every(seasonish)) return true;
  }
  return false;
}
// Turn a batch of Nyaa releases into episode rows for one AniList title. Each
// row is cached as its own item so the player can open it directly.
// Language/dub tags visible in a release title, for source labels. Latino
// (Latin American Spanish dub) is distinct from Castilian Spanish (ES).
function dubTagsForTitle(title) {
  const t = String(title || "");
  const tags = [];
  if (/english dub/i.test(t)) tags.push("EN Dub");
  if (/latino/i.test(t)) tags.push("Latino Dub");
  else if (/español|espanol|castellano|spanish/i.test(t)) tags.push("ES Dub");
  if (/français|francais|french dub/i.test(t) || /\bVF\b/.test(t)) tags.push("FR Dub");
  if (/deutsch|german dub/i.test(t)) tags.push("DE Dub");
  if (/italiano|italian dub/i.test(t)) tags.push("IT Dub");
  if (/português|portugues|portuguese dub/i.test(t)) tags.push("PT Dub");
  if (/русск/i.test(t)) tags.push("RU Dub");
  if (/dual[- ]audio/i.test(t)) tags.push(tags.length ? "Dual" : "Dual Audio");
  return tags.slice(0, 2);
}

function animeSeasonParse(title) {
  const t = String(title || "").trim();
  let m = t.match(/^(.*?)[\s:\-]+Season\s+(\d+)\b.*$/i);
  if (m) return { base: m[1].trim().replace(/[\s:\-]+$/, ""), season: parseInt(m[2], 10) || 1 };
  m = t.match(/^(.*?)[\s:\-]+(\d+)(?:st|nd|rd|th)\s+Season\b.*$/i);
  if (m) return { base: m[1].trim().replace(/[\s:\-]+$/, ""), season: parseInt(m[2], 10) || 1 };
  m = t.match(/^(.*?)\s+(II|III|IV|V)$/);
  if (m) return { base: m[1].trim(), season: { II: 2, III: 3, IV: 4, V: 5 }[m[2]] || 1 };
  return { base: t, season: 1 };
}
function animeBaseKey(title) {
  return animeSeasonParse(title).base.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

module.exports = { normalizeName, slugify, parseRelease, parseJikanAge, normalizeStoredRating, cleanNyaaQuery, parseAnimeRelease, animeTitles, releaseMatchesTitle, dubTagsForTitle, animeSeasonParse, animeBaseKey };
