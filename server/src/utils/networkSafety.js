/* SPDX-License-Identifier: GPL-3.0-or-later */

import dns from "node:dns";
import http from "node:http";
import https from "node:https";
import ipaddr from "ipaddr.js";

export function isPrivateOrSpecialAddress(address) {
  try {
    const clean = String(address || "").trim().replace(/^\[|\]$/g, "").split("%")[0];
    if (!clean) return true;
    const lower = clean.toLowerCase();
    if (lower === "localhost" || lower.endsWith(".localhost") || lower.endsWith(".local")) return true;
    const parsed = ipaddr.process(clean);
    if (parsed.kind() === "ipv4") {
      return parsed.range() !== "unicast";
    }
    const range = parsed.range();
    return range !== "unicast";
  } catch (_) {
    const lower = String(address || "").trim().toLowerCase();
    return lower === "localhost" || lower.endsWith(".localhost") || lower.endsWith(".local");
  }
}

export function validateSafeHttpUrl(raw, { allowQuery = true } = {}) {
  let url;
  try {
    url = new URL(String(raw || ""));
  } catch (_) {
    return { ok: false, error: "invalid URL" };
  }
  if (!["http:", "https:"].includes(url.protocol)) {
    return { ok: false, error: "unsupported URL scheme" };
  }
  if (url.username || url.password) return { ok: false, error: "credentials in URL are not allowed" };
  if (!allowQuery && url.search) return { ok: false, error: "URL query is not allowed" };
  if (!url.hostname) return { ok: false, error: "invalid URL host" };
  if (isPrivateOrSpecialAddress(url.hostname)) return { ok: false, error: "private or reserved URL host" };
  return { ok: true, url };
}

export async function resolvePublicAddresses(hostname) {
  if (/^[0-9.]+$/.test(hostname) || hostname.includes(":")) {
    if (isPrivateOrSpecialAddress(hostname)) throw new Error("private or reserved URL host");
    return [{ address: hostname, family: hostname.includes(":") ? 6 : 4 }];
  }
  const addresses = await dns.promises.lookup(hostname, { all: true, verbatim: true });
  if (!addresses.length) throw new Error("URL host did not resolve");
  for (const address of addresses) {
    if (isPrivateOrSpecialAddress(address.address)) throw new Error("URL resolved to a private or reserved address");
  }
  return addresses;
}

function requestPinned(url, addresses, { method = "GET", headers = {}, timeoutMs = 15000 } = {}) {
  const client = url.protocol === "https:" ? https : http;
  const pinned = addresses[0];
  return new Promise((resolve, reject) => {
    const req = client.request(url, {
      method,
      headers,
      servername: url.hostname,
      lookup(_hostname, options, callback) {
        if (options && options.all) {
          const familyMatches = addresses.filter((entry) => !options.family || entry.family === options.family);
          const result = (familyMatches.length ? familyMatches : addresses).map((entry) => ({ address: entry.address, family: entry.family }));
          callback(null, result);
        } else {
          const match = addresses.find((entry) => !options.family || entry.family === options.family) || pinned;
          callback(null, match.address, match.family);
        }
      },
    }, (res) => resolve({ res, url }));
    req.setTimeout(timeoutMs, () => req.destroy(new Error("upstream request timed out")));
    req.on("error", reject);
    req.end();
  });
}

export async function safeFetchHttp(rawUrl, options = {}, internals = {}) {
  const resolveAddresses = internals.resolveAddresses || resolvePublicAddresses;
  const request = internals.request || requestPinned;
  let url = new URL(String(rawUrl || ""));
  for (let redirectCount = 0; redirectCount <= 5; redirectCount++) {
    const basic = validateSafeHttpUrl(url.toString());
    if (!basic.ok) throw new Error(basic.error);
    const addresses = await resolveAddresses(url.hostname);
    const { res } = await request(url, addresses, options);
    if ([301, 302, 303, 307, 308].includes(res.statusCode || 0)) {
      res.resume();
      const location = res.headers.location;
      if (!location) throw new Error("redirect missing location");
      if (redirectCount === 5) throw new Error("too many redirects");
      url = new URL(location, url);
      continue;
    }
    return res;
  }
  throw new Error("too many redirects");
}
