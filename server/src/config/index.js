/* SPDX-License-Identifier: GPL-3.0-or-later */

import path from "node:path";
import { loadDatabaseConfig } from "../database/config.js";
import { fileURLToPath } from "node:url";


const serverRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const defaultHome = path.resolve(serverRoot, '..');
const projectRoot = process.env.JETSAM_HOME
  ? path.resolve(defaultHome, process.env.JETSAM_HOME)
  : defaultHome;

function resolveProjectPath(value, fallback) {
  return path.resolve(projectRoot, value || fallback);
}

function resolveExecutable(value, fallback) {
  if (!value) return fallback;
  if (path.isAbsolute(value) || value.includes(path.sep)) {
    return path.resolve(projectRoot, value);
  }
  return value;
}

const dataDir = resolveProjectPath(process.env.JETSAM_DATA_DIR, 'data');
const tmpDir = resolveProjectPath(process.env.JETSAM_TMP_DIR, 'tmp');
const defaultOrigins = [
  'https://jetsam.of.to',
  'https://api.jetsam.of.to',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
];

const corsOrigins = (process.env.CORS_ORIGINS
  ? process.env.CORS_ORIGINS.split(',')
  : defaultOrigins)
  .map((origin) => origin.trim())
  .filter(Boolean);

const trustProxyRaw = String(process.env.TRUST_PROXY || "").trim();
const trustProxy = trustProxyRaw && !/^(true|false)$/i.test(trustProxyRaw)
  ? trustProxyRaw.split(",").map((value) => value.trim()).filter(Boolean)
  : false;

export default {
  server: {
    host: process.env.HOST || '127.0.0.1',
    port: Number(process.env.PORT || 8787),
  },
  publicUrl: (process.env.PUBLIC_URL || 'https://jetsam.of.to').replace(/\/+$/, ''),
  database: loadDatabaseConfig(),
  corsOrigins,
  trustProxy,
  paths: {
    projectRoot,
    serverRoot,
    dataDir,
    tmpDir,
    database: resolveProjectPath(process.env.JETSAM_DB, path.join(dataDir, 'jetsam.db')),
    images: resolveProjectPath(process.env.JETSAM_IMG_DIR, 'imgcache'),
    trailers: resolveProjectPath(process.env.JETSAM_TRAILER_DIR, path.join(tmpDir, 'trailers')),
    sessions: resolveProjectPath(process.env.JETSAM_SESSION_DIR, path.join(tmpDir, 'sessions')),
    ffmpeg: resolveExecutable(process.env.JETSAM_FFMPEG_PATH, "ffmpeg"),
    ffprobe: resolveExecutable(process.env.JETSAM_FFPROBE_PATH, "ffprobe"),
    ytDlp: resolveExecutable(
      process.env.JETSAM_YTDLP_PATH,
      path.join(projectRoot, 'venv-yt', 'bin', 'yt-dlp'),
    ),
    storageRoot: resolveProjectPath(process.env.JETSAM_STORAGE_PATH, '.'),
  },
  mediaTools: {
    autoDownloadFfmpeg: process.env.JETSAM_AUTO_DOWNLOAD_FFMPEG === "true",
    directory: resolveProjectPath(process.env.JETSAM_FFMPEG_DIR, path.join(dataDir, "tools")),
  },
  integrations: {
    omdbApiKey: process.env.OMDB_API_KEY || '',
    tmdbApiKey: process.env.TMDB_API_KEY || '',
    fanartApiKey: process.env.FANART_API_KEY || '',
    ytsBaseHost: process.env.YTS_BASE_HOST || '',
    openSubtitlesApiKey: process.env.OPENSUBTITLES_API_KEY || '',
    openSubtitlesUsername: process.env.OPENSUBTITLES_USERNAME || '',
    openSubtitlesPassword: process.env.OPENSUBTITLES_PASSWORD || '',
    openSubtitlesUserAgent: process.env.OPENSUBTITLES_USER_AGENT || 'Jetsam v1.0',
    subdlApiKey: process.env.SUBDL_API_KEY || '',
  },
};
