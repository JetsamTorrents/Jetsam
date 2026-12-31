/* SPDX-License-Identifier: GPL-3.0-or-later */

import assert from "node:assert/strict";
import path from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";


const configPath = fileURLToPath(new URL('../src/config/index.js', import.meta.url));
const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

function loadConfig(overrides = {}) {
  const result = spawnSync(process.execPath, [
    '--input-type=module',
    '-e',
    'const { default: config } = await import(process.argv[1]); process.stdout.write(JSON.stringify(config))',
    configPath,
  ], {
    encoding: 'utf8',
    env: { ...process.env, ...overrides },
  });

  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

test('default runtime paths are anchored to the checkout', () => {
  const config = loadConfig();
  assert.equal(config.paths.projectRoot, projectRoot);
  assert.equal(config.paths.database, path.join(projectRoot, 'data', 'jetsam.db'));
  assert.equal(config.paths.images, path.join(projectRoot, 'imgcache'));
  assert.equal(config.paths.trailers, path.join(projectRoot, 'tmp', 'trailers'));
  assert.equal(config.paths.sessions, path.join(projectRoot, 'tmp', 'sessions'));
  assert.equal(config.paths.storageRoot, projectRoot);
  assert.equal(config.paths.ffmpeg, 'ffmpeg');
  assert.equal(config.paths.ffprobe, 'ffprobe');
});

test('runtime paths and origins can be overridden', () => {
  const home = path.join(projectRoot, '.config-test-home');
  const config = loadConfig({
    JETSAM_HOME: home,
    JETSAM_DATA_DIR: 'var/data',
    JETSAM_DB: 'var/db/custom.sqlite',
    JETSAM_TMP_DIR: 'var/tmp',
    JETSAM_SESSION_DIR: 'var/sessions',
    JETSAM_IMG_DIR: 'var/images',
    JETSAM_TRAILER_DIR: 'var/trailers',
    JETSAM_STORAGE_PATH: 'var',
    JETSAM_YTDLP_PATH: 'yt-dlp',
    JETSAM_FFMPEG_PATH: 'ffmpeg',
    JETSAM_FFPROBE_PATH: 'ffprobe',
    PUBLIC_URL: 'https://media.example/',
    CORS_ORIGINS: 'https://app.example, https://admin.example ',
  });

  assert.equal(config.paths.projectRoot, home);
  assert.equal(config.paths.dataDir, path.join(home, 'var/data'));
  assert.equal(config.paths.database, path.join(home, 'var/db/custom.sqlite'));
  assert.equal(config.paths.tmpDir, path.join(home, 'var/tmp'));
  assert.equal(config.paths.sessions, path.join(home, 'var/sessions'));
  assert.equal(config.paths.images, path.join(home, 'var/images'));
  assert.equal(config.paths.trailers, path.join(home, 'var/trailers'));
  assert.equal(config.paths.storageRoot, path.join(home, 'var'));
  assert.equal(config.paths.ytDlp, 'yt-dlp');
  assert.equal(config.paths.ffmpeg, 'ffmpeg');
  assert.equal(config.paths.ffprobe, 'ffprobe');
  assert.equal(config.publicUrl, 'https://media.example');
  assert.deepEqual(config.corsOrigins, ['https://app.example', 'https://admin.example']);
});
test('database pools use conservative defaults and allow explicit sizing', () => {
  const defaults = loadConfig();
  assert.deepEqual(defaults.database.pool, { min: 1, max: 4, queueLimit: 8 });

  const tuned = loadConfig({
    JETSAM_DATABASE_POOL_MIN: '2',
    JETSAM_DATABASE_POOL_MAX: '6',
    JETSAM_DATABASE_QUEUE_LIMIT: '12',
  });
  assert.deepEqual(tuned.database.pool, { min: 2, max: 6, queueLimit: 12 });
});

test('trust proxy is opt-in and never accepts true as an unrestricted setting', () => {
  assert.equal(loadConfig().trustProxy, false);
  assert.equal(loadConfig({ TRUST_PROXY: "true" }).trustProxy, false);
  assert.deepEqual(loadConfig({ TRUST_PROXY: "loopback, uniquelocal" }).trustProxy, ["loopback", "uniquelocal"]);
});
