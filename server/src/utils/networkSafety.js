/* SPDX-License-Identifier: GPL-3.0-or-later */

import dns from "node:dns";
import dgram from "node:dgram";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import ipaddr from "ipaddr.js";

function cleanHostToken(value) {
  return String(value || "").trim().replace(/^\[|\]$/g, "").split("%")[0];
}

export function isPrivateOrSpecialAddress(address) {
  try {
    const clean = cleanHostToken(address);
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

export function collectEgressPermitsFromEnv(env = process.env) {
  const hosts = new Set();
  const addresses = new Set();
  const addHost = (value) => {
    const host = cleanHostToken(value).toLowerCase();
    if (!host) return;
    hosts.add(host);
    if (net.isIP(host)) addresses.add(host);
  };
  for (const raw of [
    env.JETSAM_DATABASE_URL,
    env.JETSAM_REDIS_URL,
    env.JETSAM_CACHE_URL,
    env.DATABASE_URL,
    env.REDIS_URL,
  ]) {
    if (!raw) continue;
    try {
      const { hostname } = new URL(String(raw));
      if (hostname) addHost(hostname);
    } catch (_) { /* non-URL DSNs fall back to the manual override below */ }
  }
  for (const value of String(env.JETSAM_EGRESS_PERMIT_HOSTS || "").split(",")) addHost(value);
  return { permittedHosts: [...hosts], permittedAddresses: [...addresses] };
}

let egressGuardState = null;

function egressBlockedError(address) {
  return new Error(`blocked connection to private or reserved address: ${address}`);
}

// Unspecified addresses are bind targets (Server.listen / socket.bind), not
// outbound destinations. Node still runs them through dns.lookup. Connecting
// *to* them is blocked separately: on Linux a TCP connect to 0.0.0.0 is
// delivered to localhost.
export function isUnspecifiedAddress(value) {
  const clean = cleanHostToken(value).toLowerCase();
  if (!clean) return false;
  if (clean === "0.0.0.0" || clean === "::" || clean === "::0") return true;
  try {
    const parsed = ipaddr.process(clean);
    return parsed.range() === "unspecified";
  } catch (_) {
    return false;
  }
}

// Normalize dns.lookup callback / promises results across Node shapes:
// single {address,family}, (address, family), or [{address,family}, ...]
export function normalizeLookupResults(addressOrList, family) {
  if (Array.isArray(addressOrList)) {
    return addressOrList
      .map((entry) => {
        if (!entry) return null;
        if (typeof entry === "string") return { address: entry, family };
        if (typeof entry === "object" && entry.address != null) {
          return { address: entry.address, family: entry.family ?? family };
        }
        return null;
      })
      .filter(Boolean);
  }
  if (addressOrList === undefined || addressOrList === null || addressOrList === "") return [];
  return [{ address: addressOrList, family }];
}

// Socket.prototype.connect argument shapes differ across Node major lines
// and call sites (options object, port+host, path, pre-normalized arrays).
export function extractConnectHost(args) {
  if (!args || args.length === 0) return undefined;
  let first = args[0];
  // Some Node versions / internal call sites pass a pre-normalized [options] array.
  if (Array.isArray(first)) {
    if (first.length === 0) return undefined;
    first = first[0];
  }
  if (first && typeof first === "object") {
    if (first.host != null && first.host !== "") return first.host;
    // IPC path form — not a network host.
    if (typeof first.path === "string") return undefined;
    return undefined;
  }
  if (typeof first === "number" || (typeof first === "string" && /^\d+$/.test(first))) {
    const second = args[1];
    if (typeof second === "string") return second;
    return undefined;
  }
  // connect(path) IPC form
  if (typeof first === "string" && first.includes("/")) return undefined;
  return undefined;
}

export function installEgressGuard({ permittedHosts = [], permittedAddresses = [] } = {}) {
  if (egressGuardState) return egressGuardState.uninstall;
  const permittedHostSet = new Set(permittedHosts.map((host) => cleanHostToken(host).toLowerCase()).filter(Boolean));
  const permittedAddressSet = new Set(permittedAddresses.map((address) => cleanHostToken(address).toLowerCase()).filter(Boolean));

  const hostnamePermitted = (hostname) => permittedHostSet.has(cleanHostToken(hostname).toLowerCase());
  const addressPermitted = (address) => permittedAddressSet.has(String(address || "").trim().toLowerCase());

  const originalLookup = dns.lookup;
  const originalPromisesLookup = dns.promises.lookup;
  const originalSocketConnect = net.Socket.prototype.connect;
  const originalDgramConnect = dgram.Socket.prototype.connect;
  const originalDgramSend = dgram.Socket.prototype.send;

  const shouldBlockResolved = (queryName, results) => {
    if (hostnamePermitted(queryName) || isUnspecifiedAddress(queryName)) return null;
    for (const entry of results) {
      if (entry && isPrivateOrSpecialAddress(entry.address)) return entry.address;
    }
    return null;
  };

  const shouldBlockLiteral = (host) => {
    if (host === undefined || host === null || String(host) === "") return null;
    const clean = cleanHostToken(host);
    if (!clean || !net.isIP(clean)) return null;
    if (addressPermitted(clean.toLowerCase())) return null;
    if (isPrivateOrSpecialAddress(clean)) return clean;
    return null;
  };

  dns.lookup = function guardedLookup(hostname, options, callback) {
    if (typeof options === "function") {
      callback = options;
      options = undefined;
    }
    const name = String(hostname || "");
    return originalLookup.call(dns, name, options, function (error, address, family) {
      if (error) return callback(error, address, family);
      const results = normalizeLookupResults(address, family);
      const blocked = shouldBlockResolved(name, results);
      if (blocked) return callback(egressBlockedError(blocked), address, family);
      return callback(null, address, family);
    });
  };

  dns.promises.lookup = async function guardedLookup(hostname, options) {
    const result = await originalPromisesLookup.call(dns.promises, hostname, options);
    // Node returns { address, family } or, with { all: true }, an array of those.
    const list = Array.isArray(result) ? result : (result ? [result] : []);
    const blocked = shouldBlockResolved(hostname, list);
    if (blocked) throw egressBlockedError(blocked);
    return result;
  };

  net.Socket.prototype.connect = function guardedConnect(...args) {
    const host = extractConnectHost(args);
    const blocked = shouldBlockLiteral(host);
    if (blocked) {
      const error = egressBlockedError(blocked);
      const maybeCb = args[args.length - 1];
      process.nextTick(() => {
        if (typeof maybeCb === "function") maybeCb(error);
        this.destroy(error);
      });
      return this;
    }
    return originalSocketConnect.apply(this, args);
  };

  dgram.Socket.prototype.connect = function guardedDgramConnect(...args) {
    // dgram.connect(port[, address][, callback])
    const address = typeof args[1] === "string" ? args[1]
      : (args[0] && typeof args[0] === "object" ? args[0].address : "");
    const blocked = shouldBlockLiteral(address);
    if (blocked) throw egressBlockedError(blocked);
    return originalDgramConnect.apply(this, args);
  };

  dgram.Socket.prototype.send = function guardedDgramSend(...args) {
    // send(msg, port[, address][, cb]) or send(msg, offset, length, port[, address][, cb])
    for (let i = 1; i < args.length; i++) {
      const arg = args[i];
      if (typeof arg === "string") {
        const blocked = shouldBlockLiteral(arg);
        if (blocked) throw egressBlockedError(blocked);
      }
    }
    return originalDgramSend.apply(this, args);
  };

  const uninstall = function uninstallEgressGuard() {
    if (egressGuardState?.uninstall !== uninstall) return;
    dns.lookup = originalLookup;
    dns.promises.lookup = originalPromisesLookup;
    net.Socket.prototype.connect = originalSocketConnect;
    dgram.Socket.prototype.connect = originalDgramConnect;
    dgram.Socket.prototype.send = originalDgramSend;
    egressGuardState = null;
  };

  egressGuardState = { uninstall };
  return uninstall;
}
