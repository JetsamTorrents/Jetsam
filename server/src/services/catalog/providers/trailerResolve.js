/* SPDX-License-Identifier: GPL-3.0-or-later */

import { createKinoCheckProvider } from "./kinocheck.js";

const MAX_TRAILER_BYTES = 120 * 1024 * 1024;

function pickArchiveMp4(files) {
  const list = Array.isArray(files) ? files : [];
  return list
    .filter((f) => {
      const name = String(f.name || "");
      const fmt = String(f.format || "").toLowerCase();
      const size = Number(f.size) || 0;
      if (size <= 10000 || size > MAX_TRAILER_BYTES) return false;
      if (name.includes("/")) return false;
      return fmt.includes("mpeg4") || fmt.includes("h.264") || /\.mp4$/i.test(name);
    })
    .sort((a, b) => (Number(b.size) || 0) - (Number(a.size) || 0))[0] || null;
}

function createTrailerResolveProvider({ fetchJson }) {
  const { findKinoCheckTrailers } = createKinoCheckProvider({ fetchJson });

  async function findArchiveOrgTrailer({ title, year } = {}) {
    const clean = String(title || "").trim().replace(/["']/g, "");
    if (clean.length < 2) return null;
    const yearBit = year ? ` AND year:${Number(year)}` : "";
    const q = `title:("${clean}") AND (trailer OR "official trailer") AND mediatype:movies${yearBit}`;
    const searchUrl =
      `https://archive.org/advancedsearch.php?q=${encodeURIComponent(q)}&fl[]=identifier&fl[]=title&fl[]=mediatype&rows=8&page=1&output=json`;
    let data;
    try {
      data = await fetchJson(searchUrl, { timeout: 12000 });
    } catch (_) {
      return null;
    }
    const docs = data?.response?.docs || [];
    for (const doc of docs) {
      const id = doc.identifier;
      if (!id) continue;
      if (doc.mediatype && doc.mediatype !== "movies") continue;
      let meta;
      try {
        meta = await fetchJson(`https://archive.org/metadata/${encodeURIComponent(id)}`, { timeout: 10000 });
      } catch (_) {
        continue;
      }
      const file = pickArchiveMp4(meta?.files);
      if (!file) continue;
      return {
        provider: "archive.org",
        id: `ia-${id}`,
        title: doc.title || clean,
        downloadUrl: `https://archive.org/download/${encodeURIComponent(id)}/${encodeURIComponent(file.name)}`,
        size: Number(file.size) || 0,
      };
    }
    return null;
  }

  async function resolveTrailerCandidates({ title, year, imdbId, tmdbId, youtubeId, kind } = {}) {
    const candidates = [];
    if (youtubeId && /^[A-Za-z0-9_-]{6,20}$/.test(youtubeId)) {
      candidates.push({
        provider: "request",
        youtubeId,
        url: `https://www.youtube.com/watch?v=${youtubeId}`,
      });
    }
    try {
      const kc = await findKinoCheckTrailers({ imdbId, tmdbId, kind });
      candidates.push(...kc);
    } catch (_) {}
    let archive = null;
    try {
      archive = await findArchiveOrgTrailer({ title, year });
    } catch (_) {}
    return { candidates, archive };
  }

  async function downloadDirectTrailer(downloadUrl, destPath) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 180000);
    try {
      const res = await fetch(downloadUrl, {
        signal: ctrl.signal,
        redirect: "follow",
        headers: { "user-agent": "Jetsam/1.0 (trailer resolver)" },
      });
      if (!res.ok || !res.body) return false;
      const { createWriteStream } = await import("node:fs");
      const { pipeline } = await import("node:stream/promises");
      const { Readable } = await import("node:stream");
      await pipeline(Readable.fromWeb(res.body), createWriteStream(destPath));
      return true;
    } catch (_) {
      return false;
    } finally {
      clearTimeout(t);
    }
  }

  return { resolveTrailerCandidates, downloadDirectTrailer, findArchiveOrgTrailer, findKinoCheckTrailers };
}

export { createTrailerResolveProvider };
