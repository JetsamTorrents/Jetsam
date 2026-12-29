/* SPDX-License-Identifier: GPL-3.0-or-later */

import parseTorrent from "parse-torrent";

const CACHE_TTL = 15 * 60 * 1000;
const MAX_TORRENT_BYTES = 5 * 1024 * 1024;

function acceptedLicense(metadata) {
  const licenseUrl = String(metadata && metadata.licenseurl || "").trim();
  const rights = String(metadata && metadata.rights || "").trim();
  const patterns = [
    { pattern: /creativecommons\.org\/publicdomain\/zero\/1\.0/i, label: "CC0" },
    { pattern: /creativecommons\.org\/publicdomain\/mark\/1\.0/i, label: "Public Domain" },
    { pattern: /creativecommons\.org\/licenses\/by-sa\/(?:2\.0|2\.5|3\.0|4\.0)/i, label: "CC BY-SA" },
    { pattern: /creativecommons\.org\/licenses\/by\/(?:2\.0|2\.5|3\.0|4\.0)/i, label: "CC BY" },
  ];
  const match = patterns.find((entry) => entry.pattern.test(licenseUrl));
  if (match) return { licenseUrl, label: match.label };
  if (/^(?:public domain(?: mark)?|no known copyright restrictions)(?:[\\s.;]|$)/i.test(rights)) {
    return { licenseUrl, label: "Public Domain" };
  }
  return null;
}

function escapeSearchPhrase(value) {
  return String(value || "").replace(/[\\\\"]/g, "\\\\$&");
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
      const buffer = Buffer.from(await response.arrayBuffer());
      if (buffer.length > MAX_TORRENT_BYTES) throw new Error("Internet Archive torrent metadata file is too large");
      return buffer;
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

  async function archiveItem(doc) {
    const identifier = String(doc && doc.identifier || "").trim();
    if (!identifier || !/^[a-zA-Z0-9._-]{1,120}$/.test(identifier)) return null;

    const response = await fetchJson("https://archive.org/metadata/" + encodeURIComponent(identifier), { timeout: 8000 });
    const metadata = response && response.metadata || {};
    const license = acceptedLicense(metadata);
    if (!license) return null;

    const files = Array.isArray(response.files) ? response.files : [];
    const torrentFile = files.find((file) => {
      const name = String(file && file.name || "");
      const size = Number(file && file.size || 0);
      return /\.torrent$/i.test(name) && size > 0 && size <= MAX_TORRENT_BYTES;
    });
    if (!torrentFile) return null;

    const torrentUrl = "https://archive.org/download/" + encodeURIComponent(identifier) + "/" + encodeURIComponent(torrentFile.name);
    const torrentBytes = await fetchTorrent(torrentUrl);
    const parsed = await parseTorrent(torrentBytes);
    const hash = String(parsed && parsed.infoHash || "").toLowerCase();
    if (!/^[a-f0-9]{40}$/.test(hash)) return null;

    const title = String(metadata.title || doc.title || identifier).trim();
    const magnet = magnetFromHash(hash, title);
    if (!magnet) return null;
    const rawDescription = Array.isArray(metadata.description)
      ? metadata.description.join("\n")
      : String(metadata.description || doc.description || "");
    const subjects = Array.isArray(metadata.subject)
      ? metadata.subject
      : String(metadata.subject || "").split(/[;,]/);
    const genres = [...new Set(subjects.map((value) => decodeEntities(String(value).trim())).filter(Boolean))].slice(0, 8);
    const year = Number(String(metadata.year || doc.year || "").match(/\\d{4}/)?.[0]) || null;

    return {
      key: "movie:internetarchive:" + identifier,
      kind: "movie",
      source: "internetarchive",
      sourceId: identifier,
      title,
      year,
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
        seeds: 0,
        peers: 0,
        size: Number(torrentFile.size) || "",
        quality: "",
        source: "Internet Archive",
        licenseUrl: license.licenseUrl,
      }],
    };
  }

  async function archiveSearch(query) {
    const term = String(query || "").trim().slice(0, 120);
    if (term.length < 2) return [];
    const key = term.toLowerCase();
    const cached = cache.get(key);
    if (cached && Date.now() - cached.at < CACHE_TTL) return cached.items;

    const params = new URLSearchParams();
    params.set("q", 'mediatype:movies AND title:("' + escapeSearchPhrase(term) + '")');
    for (const field of ["identifier", "title", "year", "description"]) params.append("fl[]", field);
    params.set("rows", "8");
    params.set("page", "1");
    params.set("output", "json");

    try {
      const search = await fetchJson("https://archive.org/advancedsearch.php?" + params.toString(), { timeout: 8000 });
      const docs = search && search.response && Array.isArray(search.response.docs) ? search.response.docs : [];
      const results = await Promise.allSettled(docs.slice(0, 5).map((doc) => archiveItem(doc)));
      const seen = new Set();
      const items = results
        .filter((result) => result.status === "fulfilled" && result.value)
        .map((result) => result.value)
        .filter((item) => {
          const hash = item.magnets[0].hash;
          if (seen.has(hash)) return false;
          seen.add(hash);
          return true;
        });
      cache.set(key, { at: Date.now(), items });
      return items;
    } catch (_) {
      return [];
    }
  }

  return { archiveSearch, archiveItem };
}

export { createInternetArchiveProvider, acceptedLicense };
