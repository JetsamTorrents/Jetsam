/* SPDX-License-Identifier: GPL-3.0-or-later */

import { isPrivateOrSpecialAddress, resolvePublicAddresses } from "./networkSafety.js";
import net from "node:net";

const PUBLIC_TRACKER_HOSTS = new Set([
  "tracker.opentrackr.org",
  "open.stealth.si",
  "tracker.torrent.eu.org",
  "dler.org",
  "tracker.dler.org",
  "open.demonii.com",
  "exodus.desync.com",
  "tracker.openbittorrent.com",
  "tracker.leechers-paradise.org",
  "p4p.arenabg.com",
  "tracker.acgnx.se",
]);

function validateTrackerHostname(hostname) {
  const host = String(hostname || "").trim().toLowerCase();
  if (!host) return false;
  if (net.isIP(host)) return !isPrivateOrSpecialAddress(host);
  return PUBLIC_TRACKER_HOSTS.has(host);
}

export function validateMagnetUrl(raw) {
  const value = String(raw || "").trim();
  let url;
  try {
    url = new URL(value);
  } catch (_) {
    return { ok: false, error: "invalid magnet link" };
  }
  if (url.protocol !== "magnet:") return { ok: false, error: "invalid magnet link" };

  const xt = url.searchParams.getAll("xt");
  if (!xt.some((v) => /^urn:btih:[a-z0-9]{32,40}$/i.test(v))) {
    return { ok: false, error: "invalid magnet link" };
  }
  if (url.searchParams.getAll("ws").length > 8 || url.searchParams.getAll("xs").length > 8 || url.searchParams.getAll("tr").length > 16) {
    return { ok: false, error: "too many magnet URLs" };
  }

  for (const param of ["xs", "ws", "tr"]) {
    for (const rawExtra of url.searchParams.getAll(param)) {
      let extra;
      try {
        extra = new URL(rawExtra);
      } catch (_) {
        return { ok: false, error: `unsafe ${param} parameter` };
      }
      const allowed = param === "tr"
        ? ["http:", "https:", "ws:", "wss:", "udp:"]
        : ["http:", "https:"];
      if (!allowed.includes(extra.protocol)) {
        return { ok: false, error: `unsafe ${param} parameter` };
      }
      if (extra.username || extra.password) return { ok: false, error: `unsafe ${param} parameter` };
      if (isPrivateOrSpecialAddress(extra.hostname)) return { ok: false, error: `unsafe ${param} parameter` };
    }
  }
  return { ok: true, url };
}

export async function validateMagnetNetworkUrls(raw) {
  const basic = validateMagnetUrl(raw);
  if (!basic.ok) return basic;
  for (const param of ["xs", "ws", "tr"]) {
    for (const extra of basic.url.searchParams.getAll(param)) {
      try {
        const url = new URL(extra);
        if (param === "tr" && !validateTrackerHostname(url.hostname)) {
          return { ok: false, error: `unsafe ${param} parameter` };
        }
        await resolvePublicAddresses(url.hostname);
      } catch (_) {
        return { ok: false, error: `unsafe ${param} parameter` };
      }
    }
  }
  return basic;
}

export async function validateTrackerUrls(trackers) {
  const list = Array.isArray(trackers) ? trackers : (trackers ? [trackers] : []);
  for (const raw of list) {
    let url;
    try {
      url = new URL(String(raw || ""));
    } catch (_) {
      return { ok: false, error: "unsafe torrent tracker" };
    }
    if (!["http:", "https:", "ws:", "wss:", "udp:"].includes(url.protocol)) {
      return { ok: false, error: "unsafe torrent tracker" };
    }
    if (url.username || url.password) return { ok: false, error: "unsafe torrent tracker" };
    if (isPrivateOrSpecialAddress(url.hostname)) return { ok: false, error: "unsafe torrent tracker" };
    if (!validateTrackerHostname(url.hostname)) return { ok: false, error: "unsafe torrent tracker" };
    try {
      await resolvePublicAddresses(url.hostname);
    } catch (_) {
      return { ok: false, error: "unsafe torrent tracker" };
    }
  }
  return { ok: true };
}
