/* SPDX-License-Identifier: GPL-3.0-or-later */

import dns from "node:dns";
import dgram from "node:dgram";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import ipaddr from "ipaddr.js";

export function isPrivateOrSpecialAddress(address) {
  try {
    const clean = String(address || "").trim().replace(/^[\[]|[\]]$/g, "").split("%")[0];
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
