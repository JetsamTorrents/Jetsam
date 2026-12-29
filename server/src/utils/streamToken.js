/* SPDX-License-Identifier: GPL-3.0-or-later */
export default function streamToken(req) {
  return String(req.query.t || req.headers["x-stream-token"] || "");
};
