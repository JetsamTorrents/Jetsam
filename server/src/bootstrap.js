/* SPDX-License-Identifier: GPL-3.0-or-later */
"use strict";

const config = require("./config");
const { db, ready: databaseReady } = require("./database");
const streams = require("./services/streamManager");
const { ensureMediaTools } = require("./services/mediaTools");
const createApp = require("./app");

async function startServer() {
  await databaseReady;

  try {
    await ensureMediaTools(config, { autoDownload: config.mediaTools.autoDownloadFfmpeg });
  } catch (error) {
    console.error("Optional FFmpeg setup failed:", error.message);
  }

  await streams.cleanupOrphans(db);

  const runtime = createApp(db);
  await runtime.applyRuntimeSettings();

  setInterval(() => {
    streams.sweep(db).catch((error) => console.error("Stream sweep failed:", error));
  }, 5000).unref();

  setInterval(() => {
    runtime.partySweep().catch((error) => console.error("Party sweep failed:", error));
  }, 5000).unref();

  const httpServer = runtime.app.listen(config.server.port, config.server.host, () => {
    console.log(`Jetsam backend listening on ${config.server.host}:${config.server.port}`);
  });

  require("./realtime")(httpServer, runtime.realtimeContext);
  return httpServer;
}

module.exports = startServer;
