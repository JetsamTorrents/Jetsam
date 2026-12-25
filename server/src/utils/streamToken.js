/* SPDX-License-Identifier: GPL-3.0-or-later */
"use strict";

module.exports = function streamToken(req) {
  return String(req.query.t || req.headers["x-stream-token"] || "");
};
