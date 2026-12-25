/* SPDX-License-Identifier: GPL-3.0-or-later */
"use strict";

const startServer = require("./bootstrap");

startServer().catch((error) => {
  console.error("Jetsam failed to start because database initialization failed:", error);
  process.exitCode = 1;
});
