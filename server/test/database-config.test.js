/* SPDX-License-Identifier: GPL-3.0-or-later */
const assert = require('node:assert/strict');
const test = require('node:test');
const { loadDatabaseConfig } = require('../src/database/config');

test('SQLite and in-memory cache remain the defaults', () => {
  const config = loadDatabaseConfig({});
  assert.equal(config.provider, 'sqlite');
  assert.equal(config.url, '');
  assert.deepEqual(config.pool, { min: 1, max: 10 });
  assert.deepEqual(config.cache, { provider: 'memory', url: '' });
});

test('remote SQL and document providers require an explicit URL', () => {
  for (const provider of ['mysql', 'postgres', 'mongodb']) {
    assert.throws(
      () => loadDatabaseConfig({ JETSAM_DATABASE_PROVIDER: provider }),
      new RegExp('JETSAM_DATABASE_URL is required.*' + provider),
    );
  }
});

test('remote provider, TLS and pool settings are parsed', () => {
  const config = loadDatabaseConfig({
    JETSAM_DATABASE_PROVIDER: 'postgres',
    JETSAM_DATABASE_URL: 'postgresql://user:pass@db.example/jetsam',
    JETSAM_DATABASE_SSL: 'true',
    JETSAM_DATABASE_POOL_MIN: '2',
    JETSAM_DATABASE_POOL_MAX: '16',
  });
  assert.equal(config.provider, 'postgres');
  assert.equal(config.ssl, true);
  assert.deepEqual(config.pool, { min: 2, max: 16 });
});

test('Redis is configured separately from primary persistence', () => {
  assert.throws(
    () => loadDatabaseConfig({ JETSAM_CACHE_PROVIDER: 'redis' }),
    /JETSAM_REDIS_URL is required/,
  );
  const config = loadDatabaseConfig({
    JETSAM_DATABASE_PROVIDER: 'sqlite',
    JETSAM_CACHE_PROVIDER: 'redis',
    JETSAM_REDIS_URL: 'redis://cache.example:6379/0',
  });
  assert.equal(config.provider, 'sqlite');
  assert.equal(config.cache.provider, 'redis');
});

test('unknown providers and invalid pool ranges fail closed', () => {
  assert.throws(() => loadDatabaseConfig({ JETSAM_DATABASE_PROVIDER: 'couchdb' }), /Unsupported/);
  assert.throws(() => loadDatabaseConfig({ JETSAM_DATABASE_POOL_MIN: '0' }), /positive integer/);
  assert.throws(() => loadDatabaseConfig({
    JETSAM_DATABASE_POOL_MIN: '5',
    JETSAM_DATABASE_POOL_MAX: '2',
  }), /cannot exceed/);
});
