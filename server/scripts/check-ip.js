/* SPDX-License-Identifier: GPL-3.0-or-later */
"use strict";

const path = require("node:path");
const trackerPath = path.resolve(__dirname, "../node_modules/bittorrent-tracker");
const ip = require(require.resolve("ip", { paths: [trackerPath] }));

for (const address of ["127.1", "01200034567", "012.1.2.3", "000:0:0000::01", "::fFFf:127.0.0.1", "10.0.0.1", "192.168.1.1", "169.254.1.1", "not-an-ip"]) {
  if (ip.isPublic(address) !== false) throw new Error("Non-public address accepted: " + address);
}
if (ip.isPublic("8.8.8.8") !== true) throw new Error("Valid public IPv4 rejected");
if (ip.isPublic("2606:4700:4700::1111") !== true) throw new Error("Valid public IPv6 rejected");
console.log("IP classification regression checks passed.");
