/* SPDX-License-Identifier: GPL-3.0-or-later */

import parseTorrent from "parse-torrent";

const CACHE_TTL = 15 * 60 * 1000;
const MAX_TORRENT_BYTES = 5 * 1024 * 1024;
const SEARCH_PAGE_SIZE = 100;
const MAX_SEARCH_PAGES = 5;
const MAX_ARCHIVE_ITEMS = 8;
const METADATA_CONCURRENCY = 4;

function firstString(value) {
  if (Array.isArray(value)) {
    const found = value.map((entry) => String(entry ?? "").trim()).find(Boolean);
    return found || "";
  }
  return value == null ? "" : String(value).trim();
}

function normalizeArchiveTitle(value) {
  return String(value || "")
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLocaleLowerCase("en-US")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function parseArchiveQuery(query) {
  let raw = String(query || "").trim();
  if ((raw.startsWith('"') && raw.endsWith('"')) || (raw.startsWith("'") && raw.endsWith("'"))) {
    raw = raw.slice(1, -1).trim();
  }
  if (!raw || raw.length > 160) return null;

  const yearMatch = raw.match(/^(.*?)\s*(?:\(\s*((?:18|19|20)\d{2})\s*\)|\[\s*((?:18|19|20)\d{2})\s*\]|\s+((?:18|19|20)\d{2}))$/);
  const title = yearMatch && yearMatch[1].trim() ? yearMatch[1].trim() : raw;
  const year = yearMatch && yearMatch[1].trim()
    ? Number(yearMatch[2] || yearMatch[3] || yearMatch[4])
    : null;
  const normalized = normalizeArchiveTitle(title);
  if (normalized.length < 2) return null;
  return { title, normalized, year };
}

function parseYear(value) {
  const match = String(value || "").match(/(?:^|[^\d])((?:18|19|20)\d{2})(?:[^\d]|$)/);
  return match ? Number(match[1]) : null;
}

function stripYearSuffix(title, year) {
  if (!year) return String(title || "").trim();
  return String(title || "")
    .replace(new RegExp("\\s*(?:\\(\\s*" + year + "\\s*\\)|\\[\\s*" + year + "\\s*\\]|\\s+" + year + ")$"), "")
    .trim();
}

function exactTitleMatch(titleValue, yearValue, expected) {
  const title = firstString(titleValue);
  if (!title) return false;
  const year = parseYear(yearValue) || parseYear(title.match(/(?:18|19|20)\d{2}\s*[\])]?\s*$/)?.[0]);
  const titleCore = stripYearSuffix(title, year);
  if (normalizeArchiveTitle(titleCore) !== expected.normalized
    && normalizeArchiveTitle(title) !== expected.normalized) return false;
  return !expected.year || year === expected.year;
}

function isTrue(value) {
  return value === true || value === 1 || /^(?:true|1|yes)$/i.test(String(value || "").trim());
}

function acceptedLicense(metadata) {
  const licenseUrl = firstString(metadata && metadata.licenseurl);
  const rights = firstString(metadata && metadata.rights);
  if (/all rights reserved|permission required|not for redistribution/i.test(rights)) return null;

  if (licenseUrl) {
    try {
      const url = new URL(licenseUrl);
      const host = url.hostname.toLowerCase();
      const path = url.pathname.toLowerCase().replace(/\/+$/, "");
      if ((url.protocol === "https:" || url.protocol === "http:")
        && (host === "creativecommons.org" || host === "www.creativecommons.org")) {
        if (path === "/publicdomain/zero/1.0") return { licenseUrl, label: "CC0" };
        if (path === "/publicdomain/mark/1.0") return { licenseUrl, label: "Public Domain" };
        const version = "(?:1\\.0|2\\.0|2\\.5|3\\.0|4\\.0)";
        if (new RegExp("^/licenses/by/" + version + "$").test(path)) return { licenseUrl, label: "CC BY" };
        if (new RegExp("^/licenses/by-sa/" + version + "$").test(path)) return { licenseUrl, label: "CC BY-SA" };
      }
    } catch (_) {}
  }

  if (/^(?:public domain(?: mark)?|no known copyright restrictions)(?:[\s.;]|$)/i.test(rights)) {
    return { licenseUrl: "", label: "Public Domain" };
  }
  return null;
}

function extractImdbId(metadata) {
  const raw = metadata && metadata["external-identifier"];
  const values = Array.isArray(raw) ? raw : [raw];
  for (const value of values) {
    const match = String(value || "").match(/\btt\d{7,10}\b/i);
    if (match) return match[0].toLowerCase();
  }
  return null;
}

function hasAdultIndicators(metadata, title) {
  const fields = [
    title,
    metadata && metadata.description,
    metadata && metadata.subject,
    metadata && metadata.collection,
    metadata && metadata.genre,
  ];
  const text = fields.flatMap((value) => Array.isArray(value) ? value : [value])
    .map((value) => String(value || ""))
    .join(" ");
  return /\b(?:adult|porn(?:ography)?|erotic|xxx|sexually explicit|explicit nudity)\b/i.test(text);
}

function createArchiveTorrentFetcher() {
  return async function fetchArchiveTorrent(url) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    try {
      const response = await fetch(url, {
        signal: controller.signal,
        headers: {
          "User-Agent": "Jetsam/1.0 (Internet Archive public-domain metadata provider)",
          Accept: "application/x-bittorrent, application/octet-stream",
        },
      });
      if (!response.ok) throw new Error("Internet Archive torrent download failed: HTTP " + response.status);
      const declaredSize = Number(response.headers.get("content-length") || 0);
      if (declaredSize > MAX_TORRENT_BYTES) throw new Error("Internet Archive torrent metadata file is too large");

      if (!response.body || typeof response.body.getReader !== "function") {
        const buffer = Buffer.from(await response.arrayBuffer());
        if (buffer.length > MAX_TORRENT_BYTES) throw new Error("Internet Archive torrent metadata file is too large");
        return buffer;
      }

      const reader = response.body.getReader();
      const chunks = [];
      let total = 0;
      try {
        while (true) {
          const part = await reader.read();
          if (part.done) break;
          const chunk = Buffer.from(part.value);
          total += chunk.length;
          if (total > MAX_TORRENT_BYTES) {
            await reader.cancel();
            throw new Error("Internet Archive torrent metadata file is too large");
          }
          chunks.push(chunk);
        }
      } finally {
        reader.releaseLock();
      }
      return Buffer.concat(chunks, total);
    } finally {
      clearTimeout(timeout);
    }
  };
}

function createInternetArchiveProvider({
  fetchJson,
  magnetFromHash,
  decodeEntities = (value) => String(value || ""),
  fetchTorrent: suppliedFetchTorrent,
} = {}) {
  const fetchTorrent = suppliedFetchTorrent || createArchiveTorrentFetcher();
  const cache = new Map();

  async function archiveItem(doc, expected = null) {
    const identifier = String(doc && doc.identifier || "").trim();
    if (!identifier || !/^[a-zA-Z0-9._-]{1,120}$/.test(identifier)) return null;

    const response = await fetchJson("https://archive.org/metadata/" + encodeURIComponent(identifier), { timeout: 10000 });
    if (!response || response.error || !response.metadata || typeof response.metadata !== "object") return null;

    const metadata = response.metadata;
    const metadataIdentifier = firstString(metadata.identifier);
    if (metadataIdentifier && metadataIdentifier !== identifier) return null;

    const title = firstString(metadata.title) || firstString(doc.title);
    if (!title || hasAdultIndicators(metadata, title)) return null;

    const mediatype = firstString(metadata.mediatype || doc.mediatype).toLowerCase();
    if (mediatype !== "movies") return null;

    const year = parseYear(metadata.year) || parseYear(metadata.date) || parseYear(doc.year)
      || parseYear(title.match(/(?:18|19|20)\d{2}\s*[\])]?\s*$/)?.[0]);
    if (expected && !exactTitleMatch(title, year, expected)) return null;

    const license = acceptedLicense(metadata);
    if (!license) return null;
    if (isTrue(metadata.private) || isTrue(metadata["access-restricted-item"])
      || isTrue(response.private) || isTrue(response["access-restricted-item"])) return null;

    const files = Array.isArray(response.files) ? response.files : [];
    const canonicalTorrentName = identifier + "_archive.torrent";
    const torrentFile = files.find((file) => {
      if (!file || String(file.name || "") !== canonicalTorrentName || isTrue(file.private)) return false;
      const source = firstString(file.source).toLowerCase();
      if (source && source !== "metadata") return false;
      const size = Number(file.size || 0);
      return Number.isFinite(size) && size > 0 && size <= MAX_TORRENT_BYTES;
    });
    if (!torrentFile) return null;

    const torrentUrl = "https://archive.org/download/" + encodeURIComponent(identifier) + "/" + encodeURIComponent(torrentFile.name);
    const torrentBytes = await fetchTorrent(torrentUrl);
    const parsed = await parseTorrent(torrentBytes);
    const hash = String(parsed && parsed.infoHash || "").toLowerCase();
    if (!/^[a-f0-9]{40}$/.test(hash)) return null;

    const fileLengths = Array.isArray(parsed.files)
      ? parsed.files.map((file) => Number(file && file.length)).filter((length) => Number.isSafeInteger(length) && length > 0)
      : [];
    const payloadSize = fileLengths.length
      ? fileLengths.reduce((total, length) => total + length, 0)
      : (Number.isSafeInteger(Number(parsed.length)) && Number(parsed.length) > 0 ? Number(parsed.length) : null);

    const magnet = magnetFromHash(hash, title);
    if (!magnet || !/^magnet:\?/i.test(magnet)) return null;

    const rawDescription = (Array.isArray(metadata.description)
      ? metadata.description.map((value) => String(value || "")).join("\n")
      : firstString(metadata.description)) || firstString(doc.description);
    const rawSubjects = metadata.subject;
    const subjects = Array.isArray(rawSubjects) ? rawSubjects : String(rawSubjects || "").split(/[;,]/);
    const genres = [...new Set(subjects.map((value) => decodeEntities(String(value).trim())).filter(Boolean))].slice(0, 8);
    const imdbId = extractImdbId(metadata);

    return {
      key: "movie:internetarchive:" + identifier,
      kind: "movie",
      source: "internetarchive",
      sourceId: identifier,
      title,
      year,
      imdbId,
      poster: "https://archive.org/services/img/" + encodeURIComponent(identifier),
      backdrop: null,
      overview: decodeEntities(rawDescription).slice(0, 12000),
      rating: null,
      ageRating: null,
      genres,
      magnets: [{
        label: "Internet Archive · " + license.label,
        magnet,
        hash,
        seeds: null,
        peers: null,
        size: payloadSize,
        quality: "",
        source: "Internet Archive",
        licenseUrl: license.licenseUrl || null,
      }],
    };
  }

  async function archiveSearch(query) {
    const expected = parseArchiveQuery(query);
    if (!expected) return [];

    const cacheKey = expected.normalized + ":" + (expected.year || "");
    const cached = cache.get(cacheKey);
    if (cached && Date.now() - cached.at < CACHE_TTL) return cached.items;

    const params = new URLSearchParams();
    const escapedTitle = expected.title.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
    params.set("q", 'mediatype:movies AND title:"' + escapedTitle + '"');
    for (const field of ["identifier", "title", "year", "mediatype"]) params.append("fl[]", field);
    params.set("rows", String(SEARCH_PAGE_SIZE));
    params.set("output", "json");
    params.append("sort[]", "title asc");
    params.append("sort[]", "identifier asc");

    try {
      const items = [];
      const seenIdentifiers = new Set();
      const seenHashes = new Set();
      let totalFound = null;

      for (let page = 1; page <= MAX_SEARCH_PAGES && items.length < MAX_ARCHIVE_ITEMS; page += 1) {
        params.set("page", String(page));
        const search = await fetchJson("https://archive.org/advancedsearch.php?" + params.toString(), { timeout: 10000 });
        if (!search || search.error || !search.response || !Array.isArray(search.response.docs)) break;

        const docs = search.response.docs;
        if (totalFound == null) totalFound = Number(search.response.numFound || docs.length);
        const candidates = docs.filter((doc) => {
          const identifier = String(doc && doc.identifier || "").trim();
          if (!identifier || seenIdentifiers.has(identifier)) return false;
          if (firstString(doc.mediatype).toLowerCase() !== "movies") return false;
          if (!exactTitleMatch(doc.title, doc.year, expected)) return false;
          seenIdentifiers.add(identifier);
          return true;
        });

        for (let offset = 0; offset < candidates.length && items.length < MAX_ARCHIVE_ITEMS; offset += METADATA_CONCURRENCY) {
          const batch = candidates.slice(offset, offset + METADATA_CONCURRENCY);
          const results = await Promise.allSettled(batch.map((doc) => archiveItem(doc, expected)));
          for (const result of results) {
            if (result.status !== "fulfilled" || !result.value) continue;
            const hash = result.value.magnets[0] && result.value.magnets[0].hash;
            if (hash && seenHashes.has(hash)) continue;
            if (hash) seenHashes.add(hash);
            items.push(result.value);
            if (items.length >= MAX_ARCHIVE_ITEMS) break;
          }
        }

        if (docs.length < SEARCH_PAGE_SIZE || page * SEARCH_PAGE_SIZE >= totalFound) break;
      }

      cache.set(cacheKey, { at: Date.now(), items });
      if (cache.size > 250) cache.delete(cache.keys().next().value);
      return items;
    } catch (_) {
      return [];
    }
  }

  return { archiveSearch, archiveItem };
}

export { createInternetArchiveProvider, acceptedLicense, normalizeArchiveTitle };
