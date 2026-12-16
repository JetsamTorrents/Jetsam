/* SPDX-License-Identifier: GPL-3.0-or-later */
"use strict";

function parseCookies(req) {
  const cookies = {};
  const header = String(req.headers.cookie || "");

  for (const part of header.split(";")) {
    const separator = part.indexOf("=");
    if (separator <= 0) continue;

    const name = part.slice(0, separator).trim();
    const value = part.slice(separator + 1).trim();
    if (!name) continue;

    try {
      cookies[name] = decodeURIComponent(value);
    } catch {
      cookies[name] = value;
    }
  }

  return cookies;
}

module.exports = { parseCookies };
