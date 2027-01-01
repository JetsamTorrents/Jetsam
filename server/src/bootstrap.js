/* SPDX-License-Identifier: GPL-3.0-or-later */

import config from "./config/index.js";
import { db, ready as databaseReady } from "./database/index.js";
import streams from "./services/streamManager.js";
import { ensureMediaTools } from "./services/mediaTools.js";
import createApp from "./app.js";
import attachRealtime from "./realtime/index.js";
import { collectEgressPermitsFromEnv, installEgressGuard } from "./utils/networkSafety.js";

async function startServer() {
  // Process-wide safety net: block every outbound connection and DNS
  // resolution to a private or reserved address unless it belongs to a
  // configured internal service (database, Redis, manual overrides).
  installEgressGuard(collectEgressPermitsFromEnv());

  await databaseReady;

  try {
    await ensureMediaTools(config, { autoDownload: config.mediaTools.autoDownloadFfmpeg });
  } catch (error) {
    console.error("Optional FFmpeg setup failed:", error.message);
  }

  let runtime;
  try {
    await streams.cleanupOrphans(db);
    runtime = createApp(db);
    await runtime.applyRuntimeSettings();
  } catch (error) {
    try {
      await db.close();
    } catch (closeError) {
      throw new AggregateError([error, closeError], "Jetsam startup failed and the database could not be closed");
    }
    throw error;
  }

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

  let httpServer;
  try {
    httpServer = runtime.app.listen(config.server.port, config.server.host, () => {
      console.log(`Jetsam backend listening on ${config.server.host}:${config.server.port}`);
    });
    await new Promise((resolve, reject) => {
      const onListening = () => {
        httpServer.removeListener("error", onError);
        resolve();
      };
      const onError = (error) => {
        httpServer.removeListener("listening", onListening);
        reject(error);
      };
      httpServer.once("listening", onListening);
      httpServer.once("error", onError);
    });
  } catch (error) {
    clearInterval(streamSweepTimer);
    clearInterval(partySweepTimer);
    const startupErrors = [error];
    try { await streams.shutdown(db); } catch (shutdownError) { startupErrors.push(shutdownError); }
    try { await db.close(); } catch (closeError) { startupErrors.push(closeError); }
    if (startupErrors.length > 1) {
      throw new AggregateError(startupErrors, "Jetsam failed to listen and startup cleanup was incomplete");
    }
    throw error;
  }
  const shutdownRealtime = attachRealtime(httpServer, runtime.realtimeContext);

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

      const shutdownErrors = [];
      try { await shutdownRealtime.close(); } catch (error) { shutdownErrors.push(error); }
      try { await httpClosed; } catch (error) { shutdownErrors.push(error); }
      try { await streams.shutdown(db); } catch (error) { shutdownErrors.push(error); }
      try { await db.close(); } catch (error) { shutdownErrors.push(error); }
      if (shutdownErrors.length) throw new AggregateError(shutdownErrors, "Jetsam shutdown did not complete cleanly");
    })();
    return shutdownPromise;
  }

  return { httpServer, shutdown };
}

export default startServer;
