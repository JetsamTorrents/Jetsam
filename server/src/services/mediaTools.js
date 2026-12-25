/* SPDX-License-Identifier: GPL-3.0-or-later */
"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { Readable, Transform } = require("node:stream");
const { pipeline } = require("node:stream/promises");

const RELEASE_API = "https://api.github.com/repos/FFmpeg-Builds/FFmpeg-Builds/releases/tags/latest";
const USER_AGENT = "Jetsam-MediaTools/1.0";
const MAX_ARCHIVE_BYTES = 160 * 1024 * 1024;
const ALLOWED_REDIRECT_HOSTS = new Set([
  "github.com",
  "release-assets.githubusercontent.com",
  "objects.githubusercontent.com",
]);

function assetNameFor(platform, arch) {
  const targetPlatform = platform || process.platform;
  const targetArch = arch || process.arch;
  if (targetPlatform !== "linux") return null;
  if (targetArch === "x64") return "ffmpeg-master-latest-linux64-gpl.tar.xz";
  if (targetArch === "arm64") return "ffmpeg-master-latest-linuxarm64-gpl.tar.xz";
  return null;
}

function safeArchiveEntry(entry) {
  if (typeof entry !== "string" || !entry || entry.includes("\\") || entry.startsWith("/")) return false;
  const parts = entry.split("/");
  if (parts.some((part) => !part || part === "." || part === "..")) return false;
  return parts.length === 3 &&
    /^[A-Za-z0-9._-]+$/.test(parts[0]) &&
    parts[1] === "bin" &&
    (parts[2] === "ffmpeg" || parts[2] === "ffprobe");
}

function binaryEntriesFor(archiveEntries) {
  const entries = archiveEntries.map((entry) => String(entry).trim()).filter(safeArchiveEntry);
  const ffmpeg = entries.filter((entry) => entry.endsWith("/bin/ffmpeg"));
  const ffprobe = entries.filter((entry) => entry.endsWith("/bin/ffprobe"));
  if (ffmpeg.length !== 1 || ffprobe.length !== 1) {
    throw new Error("The FFmpeg archive does not contain one unambiguous ffmpeg/ffprobe pair.");
  }
  if (path.posix.dirname(ffmpeg[0]) !== path.posix.dirname(ffprobe[0])) {
    throw new Error("The FFmpeg archive binaries are not in the same directory.");
  }
  return { ffmpeg: ffmpeg[0], ffprobe: ffprobe[0] };
}

function selectReleaseAsset(assets, expectedName) {
  const asset = Array.isArray(assets) ? assets.find((item) => item && item.name === expectedName) : null;
  if (!asset) throw new Error("The FFmpeg release has no supported GPL archive for this platform.");
  if (!/^sha256:[a-f0-9]{64}$/i.test(String(asset.digest || ""))) {
    throw new Error("GitHub did not provide a SHA-256 digest for the FFmpeg archive.");
  }

  const url = new URL(String(asset.browser_download_url || ""));
  const expectedPath = "/FFmpeg-Builds/FFmpeg-Builds/releases/download/latest/" + expectedName;
  if (url.protocol !== "https:" || url.hostname !== "github.com" || url.pathname !== expectedPath) {
    throw new Error("The FFmpeg release asset URL did not match the trusted GitHub release path.");
  }

  const size = Number(asset.size);
  if (!Number.isSafeInteger(size) || size <= 0 || size > MAX_ARCHIVE_BYTES) {
    throw new Error("The FFmpeg release archive size is missing or outside the allowed limit.");
  }
  return {
    name: asset.name,
    url: url.href,
    sha256: asset.digest.slice("sha256:".length).toLowerCase(),
    size,
  };
}

function runBinary(binary, args, label) {
  const result = spawnSync(binary, args, {
    encoding: "utf8",
    timeout: 15000,
    maxBuffer: 1024 * 1024,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(label + " validation failed: " + String(result.stderr || result.stdout || "").slice(-500));
  }
  return String(result.stdout || "") + String(result.stderr || "");
}

function isUsableBinary(binary, requireGpl) {
  try {
    runBinary(binary, ["-version"], path.basename(binary));
    if (requireGpl) {
      const buildConfig = runBinary(binary, ["-hide_banner", "-buildconf"], path.basename(binary));
      if (!buildConfig.includes("--enable-gpl") || buildConfig.includes("--enable-nonfree")) return false;
    }
    return true;
  } catch (_) {
    return false;
  }
}

async function fetchRelease() {
  const response = await fetch(RELEASE_API, {
    headers: {
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": USER_AGENT,
    },
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) throw new Error("GitHub FFmpeg release lookup returned HTTP " + response.status + ".");
  const release = await response.json();
  if (!release || release.tag_name !== "latest" || !Array.isArray(release.assets)) {
    throw new Error("GitHub returned an unexpected FFmpeg release response.");
  }
  return release;
}

async function downloadVerifiedAsset(asset, destination) {
  const response = await fetch(asset.url, {
    headers: { "User-Agent": USER_AGENT },
    signal: AbortSignal.timeout(120000),
  });
  if (!response.ok || !response.body) {
    throw new Error("FFmpeg download returned HTTP " + response.status + ".");
  }
  const finalUrl = new URL(response.url);
  if (finalUrl.protocol !== "https:" || !ALLOWED_REDIRECT_HOSTS.has(finalUrl.hostname)) {
    throw new Error("The FFmpeg download redirected to an untrusted host.");
  }

  const contentLength = Number(response.headers.get("content-length") || 0);
  if (contentLength && contentLength !== asset.size) {
    throw new Error("The downloaded FFmpeg archive size did not match GitHub release metadata.");
  }

  const hash = crypto.createHash("sha256");
  let received = 0;
  const hasher = new Transform({
    transform(chunk, encoding, callback) {
      received += chunk.length;
      if (received > MAX_ARCHIVE_BYTES) {
        callback(new Error("The FFmpeg archive exceeded the download size limit."));
        return;
      }
      hash.update(chunk);
      callback(null, chunk);
    },
  });

  try {
    await pipeline(
      Readable.fromWeb(response.body),
      hasher,
      fs.createWriteStream(destination, { flags: "wx", mode: 0o600 }),
    );
    if (received !== asset.size || hash.digest("hex") !== asset.sha256) {
      throw new Error("The FFmpeg archive failed its SHA-256 or size verification.");
    }
  } catch (error) {
    try { fs.rmSync(destination, { force: true }); } catch (_) {}
    throw error;
  }
}

function extractVerifiedBinaries(archivePath, destination) {
  const listing = spawnSync("tar", ["-tJf", archivePath], {
    encoding: "utf8",
    timeout: 30000,
    maxBuffer: 2 * 1024 * 1024,
  });
  if (listing.error) throw listing.error;
  if (listing.status !== 0) throw new Error("Could not inspect the downloaded FFmpeg archive.");

  const entries = binaryEntriesFor(String(listing.stdout || "").split("\n"));
  const extracted = spawnSync(
    "tar",
    [
      "-xJf", archivePath,
      "-C", destination,
      "--no-same-owner",
      "--no-same-permissions",
      entries.ffmpeg,
      entries.ffprobe,
    ],
    { encoding: "utf8", timeout: 60000, maxBuffer: 1024 * 1024 },
  );
  if (extracted.error) throw extracted.error;
  if (extracted.status !== 0) throw new Error("Could not extract FFmpeg binaries from the verified archive.");

  const ffmpegSource = path.join(destination, ...entries.ffmpeg.split("/"));
  const ffprobeSource = path.join(destination, ...entries.ffprobe.split("/"));
  for (const file of [ffmpegSource, ffprobeSource]) {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink()) {
      throw new Error("The FFmpeg archive contained an unexpected binary entry.");
    }
  }
  return { ffmpegSource, ffprobeSource };
}

async function ensureMediaTools(config, options) {
  const opts = options || {};
  const logger = opts.logger || console;
  if (isUsableBinary(config.paths.ffmpeg, false) && isUsableBinary(config.paths.ffprobe, false)) {
    return { available: true, downloaded: false };
  }

  if (opts.autoDownload !== true) {
    logger.warn(
      "FFmpeg/FFprobe are unavailable. Install them manually, run npm run setup:ffmpeg, or set JETSAM_AUTO_DOWNLOAD_FFMPEG=true to opt in to startup downloads.",
    );
    return { available: false, downloaded: false };
  }

  const archiveName = assetNameFor();
  if (!archiveName) {
    throw new Error("Automatic FFmpeg downloads currently support Linux x86-64 and ARM64 only.");
  }

  const toolDirectory = config.mediaTools.directory;
  fs.mkdirSync(toolDirectory, { recursive: true, mode: 0o700 });

  const release = await fetchRelease();
  const asset = selectReleaseAsset(release.assets, archiveName);
  const releaseKey = String(release.id || release.published_at || "latest").replace(/[^A-Za-z0-9._-]/g, "-");
  const versionDirectory = path.join(toolDirectory, "ffmpeg-" + releaseKey);
  const ffmpegPath = path.join(versionDirectory, "ffmpeg");
  const ffprobePath = path.join(versionDirectory, "ffprobe");

  if (isUsableBinary(ffmpegPath, true) && isUsableBinary(ffprobePath, false)) {
    config.paths.ffmpeg = ffmpegPath;
    config.paths.ffprobe = ffprobePath;
    return { available: true, downloaded: false, directory: versionDirectory };
  }

  const workDirectory = fs.mkdtempSync(path.join(toolDirectory, ".ffmpeg-install-"));
  try {
    const archivePath = path.join(workDirectory, asset.name);
    const extractDirectory = path.join(workDirectory, "extract");
    const stagedDirectory = path.join(workDirectory, "ready");
    fs.mkdirSync(extractDirectory, { mode: 0o700 });
    fs.mkdirSync(stagedDirectory, { mode: 0o700 });

    logger.info("Downloading optional FFmpeg build (" + asset.name + ", " + Math.round(asset.size / 1024 / 1024) + " MiB).");
    await downloadVerifiedAsset(asset, archivePath);
    const binaries = extractVerifiedBinaries(archivePath, extractDirectory);
    const stagedFfmpeg = path.join(stagedDirectory, "ffmpeg");
    const stagedFfprobe = path.join(stagedDirectory, "ffprobe");
    fs.copyFileSync(binaries.ffmpegSource, stagedFfmpeg);
    fs.copyFileSync(binaries.ffprobeSource, stagedFfprobe);
    fs.chmodSync(stagedFfmpeg, 0o755);
    fs.chmodSync(stagedFfprobe, 0o755);

    const buildConfig = runBinary(stagedFfmpeg, ["-hide_banner", "-buildconf"], "ffmpeg");
    if (!buildConfig.includes("--enable-gpl") || buildConfig.includes("--enable-nonfree")) {
      throw new Error("The downloaded FFmpeg build did not pass the GPL/nonfree configuration check.");
    }
    runBinary(stagedFfprobe, ["-version"], "ffprobe");

    fs.rmSync(versionDirectory, { recursive: true, force: true });
    fs.renameSync(stagedDirectory, versionDirectory);
    config.paths.ffmpeg = ffmpegPath;
    config.paths.ffprobe = ffprobePath;
    logger.info("FFmpeg and FFprobe are ready in " + versionDirectory + ".");
    return { available: true, downloaded: true, directory: versionDirectory };
  } finally {
    fs.rmSync(workDirectory, { recursive: true, force: true });
  }
}

module.exports = {
  assetNameFor,
  binaryEntriesFor,
  ensureMediaTools,
  isUsableBinary,
  safeArchiveEntry,
  selectReleaseAsset,
};
