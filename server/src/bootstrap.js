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

  let streamSweepRunning = false;
  let partySweepRunning = false;
  const streamSweepTimer = setInterval(() => {
    if (streamSweepRunning) return;
    streamSweepRunning = true;
    streams.sweep(db)
      .catch((error) => console.error("Stream sweep failed:", error))
      .finally(() => { streamSweepRunning = false; });
  }, 5000);
  streamSweepTimer.unref();

  const partySweepTimer = setInterval(() => {
    if (partySweepRunning) return;
    partySweepRunning = true;
    runtime.partySweep()
      .catch((error) => console.error("Party sweep failed:", error))
      .finally(() => { partySweepRunning = false; });
  }, 5000);
  partySweepTimer.unref();

  const httpServer = runtime.app.listen(config.server.port, config.server.host, () => {
    console.log(`Jetsam backend listening on ${config.server.host}:${config.server.port}`);
  });
  const shutdownRealtime = require("./realtime")(httpServer, runtime.realtimeContext);

  let shutdownPromise = null;
  async function shutdown() {
    if (shutdownPromise) return shutdownPromise;
    shutdownPromise = (async () => {
      clearInterval(streamSweepTimer);
      clearInterval(partySweepTimer);

      const httpClosed = new Promise((resolve, reject) => {
        if (!httpServer.listening) return resolve();
        const forceCloseTimer = setTimeout(() => httpServer.closeAllConnections?.(), 10000);
        forceCloseTimer.unref();
        httpServer.close((error) => {
          clearTimeout(forceCloseTimer);
          if (error) reject(error);
          else resolve();
        });
      });

      await shutdownRealtime.close();
      await httpClosed;
      await streams.shutdown(db);
      await db.close();
    })();
    return shutdownPromise;
  }

  return { httpServer, shutdown };
}

module.exports = startServer;
