/* SPDX-License-Identifier: GPL-3.0-or-later */
import ipaddr from "ipaddr.js";

function isPublic(addr) {
  try {
    const parsed = ipaddr.parse(addr);
    const range = parsed.range();
    return range === "unicast";
  } catch (_) {
    return false;
  }
}

for (const address of ["127.1", "01200034567", "012.1.2.3", "000:0:0000::01", "::fFFf:127.0.0.1", "10.0.0.1", "192.168.1.1", "169.254.1.1", "not-an-ip"]) {
  if (isPublic(address) !== false) throw new Error("Non-public address accepted: " + address);
}
if (isPublic("8.8.8.8") !== true) throw new Error("Valid public IPv4 rejected");
if (isPublic("2606:4700:4700::1111") !== true) throw new Error("Valid public IPv6 rejected");
console.log("IP classification regression checks passed.");
