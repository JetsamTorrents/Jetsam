/* SPDX-License-Identifier: GPL-3.0-or-later */
const DATABASE_PROVIDERS = new Set(['sqlite', 'mysql', 'mariadb', 'postgres']);
const CACHE_PROVIDERS = new Set(['memory', 'redis']);

function positiveInteger(value, fallback, name) {
  const parsed = value === undefined || value === '' ? fallback : Number(value);
  if (!Number.isInteger(parsed) || parsed < 1) {
    throw new Error(name + ' must be a positive integer');
  }
  return parsed;
}

function enabled(value) {
  return /^(1|true|yes|on)$/i.test(String(value || ''));
}

function loadDatabaseConfig(env = process.env) {
  const provider = String(env.JETSAM_DATABASE_PROVIDER || 'sqlite').trim().toLowerCase();
  if (!DATABASE_PROVIDERS.has(provider)) {
    throw new Error('Unsupported JETSAM_DATABASE_PROVIDER: ' + provider);
  }

  const url = String(env.JETSAM_DATABASE_URL || '').trim();
  if (provider !== 'sqlite' && !url) {
    throw new Error('JETSAM_DATABASE_URL is required for the ' + provider + ' provider');
  }
  if (provider === 'mysql' && url && !/^mysql:\/\//i.test(url)) {
    throw new Error('JETSAM_DATABASE_URL must use mysql:// for the mysql provider');
  }
  if (provider === 'mariadb' && url && !/^mariadb:\/\//i.test(url)) {
    throw new Error('JETSAM_DATABASE_URL must use mariadb:// for the mariadb provider');
  }
  if (provider === 'postgres' && url && !/^postgres(?:ql)?:\/\//i.test(url)) {
    throw new Error('JETSAM_DATABASE_URL must use postgres:// or postgresql:// for the postgres provider');
  }

  const cacheProvider = String(env.JETSAM_CACHE_PROVIDER || (env.JETSAM_REDIS_URL ? 'redis' : 'memory'))
    .trim().toLowerCase();
  if (!CACHE_PROVIDERS.has(cacheProvider)) {
    throw new Error('Unsupported JETSAM_CACHE_PROVIDER: ' + cacheProvider);
  }

  const redisUrl = String(env.JETSAM_REDIS_URL || '').trim();
  if (cacheProvider === 'redis' && !redisUrl) {
    throw new Error('JETSAM_REDIS_URL is required when JETSAM_CACHE_PROVIDER=redis');
  }
  if (cacheProvider === 'redis' && !/^rediss?:\/\//i.test(redisUrl)) {
    throw new Error('JETSAM_REDIS_URL must use redis:// or rediss://');
  }

  const poolMin = positiveInteger(env.JETSAM_DATABASE_POOL_MIN, 1, 'JETSAM_DATABASE_POOL_MIN');
  const poolMax = positiveInteger(env.JETSAM_DATABASE_POOL_MAX, 4, 'JETSAM_DATABASE_POOL_MAX');
  const poolQueueLimit = positiveInteger(env.JETSAM_DATABASE_QUEUE_LIMIT, 8, 'JETSAM_DATABASE_QUEUE_LIMIT');
  if (poolMin > poolMax) {
    throw new Error('JETSAM_DATABASE_POOL_MIN cannot exceed JETSAM_DATABASE_POOL_MAX');
  }

  return Object.freeze({
    provider,
    url,
    ssl: enabled(env.JETSAM_DATABASE_SSL),
    pool: Object.freeze({ min: poolMin, max: poolMax, queueLimit: poolQueueLimit }),
    cache: Object.freeze({ provider: cacheProvider, url: redisUrl }),
  });
}

export { loadDatabaseConfig };