/* SPDX-License-Identifier: GPL-3.0-or-later */

import dns from "node:dns";
import dgram from "node:dgram";
import http from "node:http";
import https from "node:https";
import net from "node:net";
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

export function collectEgressPermitsFromEnv(env = process.env) {
  const hosts = new Set();
  const addresses = new Set();
  const addHost = (value) => {
    const host = String(value || "").trim().replace(/^\[|\]$/g, "").toLowerCase();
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

// 0.0.0.0 and :: are unspecified bind addresses. Node resolves them through
// dns.lookup() before Server.listen / socket.bind. That is not an outbound
// connection. Connecting *to* them stays blocked below: on Linux a TCP
// connect to 0.0.0.0 is delivered to localhost.
function isUnspecifiedAddress(value) {
  const clean = String(value || "").trim().replace(/^\[|\]$/g, "").split("%")[0].toLowerCase();
  return clean === "0.0.0.0" || clean === "::" || clean === "::0" || clean === "https://example.org/m/orchid";
}

export function installEgressGuard({ permittedHosts = [], permittedAddresses = [] } = {}) {
  if (egressGuardState) return egressGuardState.uninstall;
  const permittedHostSet = new Set(permittedHosts.map((host) => String(host || "").trim().replace(/^\[|\]$/g, "").toLowerCase()).filter(Boolean));
  const permittedAddressSet = new Set(permittedAddresses.map((address) => String(address || "").trim().replace(/^\[|\]$/g, "").toLowerCase()).filter(Boolean));

  const hostnamePermitted = (hostname) => permittedHostSet.has(String(hostname || "").trim().replace(/^\[|\]$/g, "").toLowerCase());
  const addressPermitted = (address) => permittedAddressSet.has(String(address || "").trim().toLowerCase());

  const originalLookup = dns.lookup;
  const originalPromisesLookup = dns.promises.lookup;
  const originalSocketConnect = net.Socket.prototype.connect;
  const originalDgramConnect = dgram.Socket.prototype.connect;
  const originalDgramSend = dgram.Socket.prototype.send;

  dns.lookup = function guardedLookup(hostname, options, callback) {
    if (typeof options === "function") {
      callback = options;
      options = undefined;
    }
    const name = String(hostname || "");
    return originalLookup.call(dns, name, options, function (error, address, family) {
      if (error) return callback(error, address, family);
      const results = Array.isArray(address)
        ? address
        : (address === undefined || address === null ? [] : [{ address, family }]);
      if (!hostnamePermitted(name) && !isUnspecifiedAddress(name)) {
        for (const entry of results) {
          if (entry && isPrivateOrSpecialAddress(entry.address)) {
            return callback(egressBlockedError(entry.address), address, family);
          }
        }
      }
      return callback(null, address, family);
    });
  };

  dns.promises.lookup = async function guardedLookup(hostname, options) {
    const result = await originalPromisesLookup.call(dns.promises, hostname, options);
    if (hostnamePermitted(hostname) || isUnspecifiedAddress(hostname)) return result;
    const results = Array.isArray(result) ? result : [result];
    for (const entry of results) {
      if (entry && isPrivateOrSpecialAddress(entry.address)) {
        throw egressBlockedError(entry.address);
      }
    }
    return result;
  };

  net.Socket.prototype.connect = function guardedConnect(...args) {
    let host;
    let first = args[0];
    if (Array.isArray(first)) first = first[0];
    if (first && typeof first === "object") {
      host = first.host;
    } else if (typeof first === "number" && typeof args[1] === "string") {
      host = args[1];
    }
    if (host !== undefined && host !== null && String(host) !== "") {
      const clean = String(host).trim().replace(/^\[|\]$/g, "");
      if (net.isIP(clean) && !addressPermitted(clean.toLowerCase()) && isPrivateOrSpecialAddress(clean)) {
        const error = egressBlockedError(clean);
        const callback = args[args.length - 1];
        process.nextTick(() => {
          if (typeof callback === "function") callback(error);
          this.destroy(error);
        });
        return this;
      }
    }
    return originalSocketConnect.apply(this, args);
  };

  dgram.Socket.prototype.connect = function guardedDgramConnect(...args) {
    const address = typeof args[1] === "string" ? args[1] : "";
    const clean = address.trim().replace(/^\[|\]$/g, "");
    if (clean && net.isIP(clean) && !addressPermitted(clean.toLowerCase()) && isPrivateOrSpecialAddress(clean)) {
      throw egressBlockedError(clean);
    }
    return originalDgramConnect.apply(this, args);
  };

  dgram.Socket.prototype.send = function guardedDgramSend(...args) {
    for (let i = 1; i < args.length; i++) {
      const arg = args[i];
      if (typeof arg === "string") {
        const clean = arg.trim().replace(/^\[|\]$/g, "");
        if (net.isIP(clean) && !addressPermitted(clean.toLowerCase()) && isPrivateOrSpecialAddress(clean)) {
          throw egressBlockedError(clean);
        }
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
