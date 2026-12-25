/* SPDX-License-Identifier: GPL-3.0-or-later */
"use strict";

const startServer = require("./bootstrap");

async function main() {
  let lifecycle;
  try {
    lifecycle = await startServer();
  } catch (error) {
    console.error("Jetsam failed to start:", error);
    process.exitCode = 1;
    return;
  }

  let shuttingDown = false;
  const shutdown = async (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`Received ${signal}; shutting down Jetsam.`);
    try {
      await lifecycle.shutdown();
    } catch (error) {
      console.error("Jetsam shutdown failed:", error);
      process.exitCode = 1;
    }
  };

  process.once("SIGINT", () => { void shutdown("SIGINT"); });
  process.once("SIGTERM", () => { void shutdown("SIGTERM"); });
}

void main();
