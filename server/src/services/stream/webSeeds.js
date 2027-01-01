/* SPDX-License-Identifier: GPL-3.0-or-later */

import { Buffer } from "node:buffer";
import WebConn from "webtorrent/lib/webconn.js";
import parseTorrent, { toTorrentFile } from "parse-torrent";
import { safeFetchHttp, validateSafeHttpUrl, resolvePublicAddresses } from "../../utils/networkSafety.js";
import { validateMagnetNetworkUrls, validateTrackerUrls } from "../../utils/magnetSafety.js";

const MAX_WEB_SEEDS = 8;
const MAX_WEB_SEED_BLOCK_BYTES = 64 * 1024;
const WEB_SEED_TIMEOUT_MS = 15000;

export async function validateWebSeedUrls(rawUrls) {
  const urls = Array.isArray(rawUrls) ? rawUrls : (rawUrls ? [rawUrls] : []);
  if (urls.length > MAX_WEB_SEEDS) return { ok: false, error: "too many web seeds" };

  const unique = new Set();
  for (const raw of urls) {
    const validation = validateSafeHttpUrl(raw);
    if (!validation.ok) return { ok: false, error: "unsafe web seed URL" };
    const url = validation.url;
    try {
      await resolvePublicAddresses(url.hostname);
    } catch (_) {
      return { ok: false, error: "unsafe web seed URL" };
    }
    unique.add(url.toString());
  }
  return { ok: true, urls: [...unique] };
}

export async function prepareSafeTorrentInput({ magnet, torrentBuffer, webSeeds = [] }) {
  let safeMagnet = magnet ? String(magnet).trim() : "";
  let safeTorrentBuffer = torrentBuffer || null;
  let torrentName = "";
  const seeds = [...(Array.isArray(webSeeds) ? webSeeds : [])];

  if (safeMagnet) {
    const validation = await validateMagnetNetworkUrls(safeMagnet);
    if (!validation.ok) throw Object.assign(new Error(validation.error), { status: 400 });
    const magnetUrl = validation.url;
    seeds.push(...magnetUrl.searchParams.getAll("ws"));
    magnetUrl.searchParams.delete("ws");
    magnetUrl.searchParams.delete("xs");
    safeMagnet = magnetUrl.toString();
  }

  if (safeTorrentBuffer) {
    let parsed;
    try {
      parsed = await parseTorrent(safeTorrentBuffer);
      if (!parsed?.infoHash) throw new Error("missing torrent info hash");
      torrentName = parsed.name || "";
    } catch (_) {
      throw Object.assign(new Error("invalid torrent file"), { status: 400 });
    }

    const trackers = [...(parsed.announce || []), ...(parsed.announceList ? parsed.announceList.flat() : [])];
    const trackerValidation = await validateTrackerUrls(trackers);
    if (!trackerValidation.ok) throw Object.assign(new Error(trackerValidation.error), { status: 400 });

    // Apply the filtered tracker list: validation drops unsafe/unresolvable trackers
    // instead of rejecting the file, so the re-encoded buffer must not carry them.
    const safeTrackers = trackerValidation.trackers;
    if (safeTrackers.length !== trackers.length) {
      parsed.announce = safeTrackers;
      safeTorrentBuffer = Buffer.from(toTorrentFile(parsed));
    }

    const torrentSeeds = Array.isArray(parsed.urlList) ? parsed.urlList : [];
    seeds.push(...torrentSeeds);
    if (torrentSeeds.length) {
      parsed.urlList = [];
      safeTorrentBuffer = Buffer.from(toTorrentFile(parsed));
    }
  }

  const webSeedValidation = await validateWebSeedUrls(seeds);
  if (!webSeedValidation.ok) throw Object.assign(new Error(webSeedValidation.error), { status: 400 });
  return { magnet: safeMagnet, torrentBuffer: safeTorrentBuffer, webSeeds: webSeedValidation.urls, name: torrentName };
}

function fileUrl(baseUrl, torrent, filePath) {
  const relativePath = String(filePath || "").replace(torrent.path, "");
  const segments = relativePath.split(/[\\/]/).filter(Boolean);
  if (!segments.length || segments.some((part) => part === "." || part === "..")) {
    throw new Error("unsafe torrent file path");
  }
  const url = new URL(baseUrl);
  const encodedPath = segments.map((part) => encodeURIComponent(part)).join("/");
  url.pathname = `${url.pathname.replace(/\/?$/, "/")}${encodedPath}`;
  return url.toString();
}

async function readExactResponse(res, expectedBytes, rangeStart, rangeEnd) {
  if (res.statusCode === 206) {
    const contentRange = String(res.headers["content-range"] || "");
    if (!contentRange.startsWith(`bytes ${rangeStart}-${rangeEnd}/`)) {
      res.resume();
      throw new Error("web seed returned an invalid byte range");
    }
  } else if (res.statusCode !== 200 || rangeStart !== 0) {
    res.resume();
    throw new Error("web seed did not honor the byte range");
  }

  const contentLength = Number(res.headers["content-length"]);
  if (Number.isFinite(contentLength) && contentLength !== expectedBytes) {
    res.destroy();
    throw new Error("web seed returned an unexpected response size");
  }

  const chunks = [];
  let total = 0;
  for await (const chunk of res) {
    total += chunk.length;
    if (total > expectedBytes || total > MAX_WEB_SEED_BLOCK_BYTES) {
      res.destroy();
      throw new Error("web seed response exceeded the requested range");
    }
    chunks.push(chunk);
  }
  if (total !== expectedBytes) throw new Error("web seed returned an incomplete range");
  return Buffer.concat(chunks, total);
}

export function createSafeWebSeedConnection(url, torrent, fetchSafe = safeFetchHttp) {
  const conn = new WebConn(url, torrent);
  conn.httpRequest = (pieceIndex, offset, length, callback) => {
    let called = false;
    const finish = (error, data) => {
      if (called) return;
      called = true;
      callback(error, data);
    };

    void (async () => {
      if (
        !Number.isSafeInteger(pieceIndex) || pieceIndex < 0 ||
        !Number.isSafeInteger(offset) || offset < 0 ||
        !Number.isSafeInteger(length) || length <= 0 || length > MAX_WEB_SEED_BLOCK_BYTES ||
        !Number.isSafeInteger(torrent.pieceLength) || torrent.pieceLength <= 0
      ) {
        throw new Error("invalid web seed block size");
      }
      const pieceOffset = pieceIndex * torrent.pieceLength;
      const rangeStart = pieceOffset + offset;
      const rangeEnd = rangeStart + length - 1;
      const files = torrent.files;
      let requests;

      if (files.length <= 1) {
        requests = [{ url, start: rangeStart, end: rangeEnd }];
      } else {
        const rangeFiles = files.filter((file) => file.offset <= rangeEnd && file.offset + file.length > rangeStart);
        if (!rangeFiles.length) throw new Error("no torrent file covers the requested range");
        requests = rangeFiles.map((file) => ({
          url: fileUrl(url, torrent, file.path),
          start: Math.max(rangeStart - file.offset, 0),
          end: Math.min(file.offset + file.length - 1, rangeEnd - file.offset),
        }));
      }

      const chunks = await Promise.all(requests.map(async (request) => {
        const expectedBytes = request.end - request.start + 1;
        const response = await fetchSafe(request.url, {
          method: "GET",
          timeoutMs: WEB_SEED_TIMEOUT_MS,
          headers: {
            "Cache-Control": "no-store",
            "User-Agent": "WebTorrent (https://webtorrent.io)",
            Range: `bytes=${request.start}-${request.end}`,
          },
        });
        return readExactResponse(response, expectedBytes, request.start, request.end);
      }));
      return new Uint8Array(Buffer.concat(chunks));
    })().then((data) => finish(null, data), (error) => finish(error));
  };
  return conn;
}
