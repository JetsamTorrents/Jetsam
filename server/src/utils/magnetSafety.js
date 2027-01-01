/* SPDX-License-Identifier: GPL-3.0-or-later */

import { isPrivateOrSpecialAddress, resolvePublicAddresses } from "./networkSafety.js";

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

  // Strip bad tracker/webseed params instead of rejecting the whole magnet.
  // Playback only needs a valid infohash; DHT/PEX still work without every tr=.
  for (const param of ["xs", "ws", "tr"]) {
    const values = url.searchParams.getAll(param);
    url.searchParams.delete(param);
    for (const rawExtra of values) {
      let extra;
      try {
        extra = new URL(rawExtra);
      } catch (_) {
        continue;
      }
      const allowed = param === "tr"
        ? ["http:", "https:", "ws:", "wss:", "udp:"]
        : ["http:", "https:"];
      if (!allowed.includes(extra.protocol)) continue;
      if (extra.username || extra.password) continue;
      if (isPrivateOrSpecialAddress(extra.hostname)) continue;
      url.searchParams.append(param, rawExtra);
    }
  }
  return { ok: true, url };
}

export async function validateMagnetNetworkUrls(raw, internals = {}) {
  const resolveAddresses = internals.resolveAddresses || resolvePublicAddresses;
  const basic = validateMagnetUrl(raw);
  if (!basic.ok) return basic;
  const url = basic.url;
  for (const param of ["xs", "ws", "tr"]) {
    const values = url.searchParams.getAll(param);
    url.searchParams.delete(param);
    for (const extra of values) {
      try {
        const extraUrl = new URL(extra);
        await resolveAddresses(extraUrl.hostname);
        url.searchParams.append(param, extra);
      } catch (_) {
        // DNS failure / private resolution: drop this URL, keep the magnet.
      }
    }
  }
  return { ok: true, url };
}

export async function validateTrackerUrls(trackers, internals = {}) {
  const resolveAddresses = internals.resolveAddresses || resolvePublicAddresses;
  const list = Array.isArray(trackers) ? trackers : (trackers ? [trackers] : []);
  const safe = [];
  for (const raw of list) {
    let url;
    try {
      url = new URL(String(raw || ""));
    } catch (_) {
      continue;
    }
    if (!["http:", "https:", "ws:", "wss:", "udp:"].includes(url.protocol)) continue;
    if (url.username || url.password) continue;
    if (isPrivateOrSpecialAddress(url.hostname)) continue;
    try {
      await resolveAddresses(url.hostname);
      safe.push(String(raw));
    } catch (_) {
      // drop unresolvable trackers
    }
  }
  return { ok: true, trackers: safe };
}
