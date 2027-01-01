/* SPDX-License-Identifier: GPL-3.0-or-later */

import crypto from "node:crypto";

const MAX_RATE_LIMIT_KEYS = 10000;
const RATE_MAP_PRUNE_INTERVAL_MS = 1000;
const MAX_OVERFLOW_RATE_POLICIES = 32;
const MAX_OVERFLOW_RATE_EVENTS = 10000;

const RATE_LIMIT_SCRIPT = [
  "local now = tonumber(ARGV[1])",
  "local window = tonumber(ARGV[2])",
  "local maximum = tonumber(ARGV[3])",
  "local member = ARGV[4]",
  "redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', now - window)",
  "local count = redis.call('ZCARD', KEYS[1])",
  "if count >= maximum then",
  "  local oldest = redis.call('ZRANGE', KEYS[1], 0, 0, 'WITHSCORES')",
  "  return {0, tonumber(oldest[2] or now)}",
  "end",
  "redis.call('ZADD', KEYS[1], now, member)",
  "redis.call('PEXPIRE', KEYS[1], window * 2)",
  "return {1, 0}",
].join("\n");

class Cache {
  constructor() {
    this.client = null;
    this.rateMap = new Map();
    this.rateWindowMap = new Map();
    this.overflowRateMap = new Map();
    this.lastRateMapPrune = 0;
  }

  setClient(client) {
    this.client = client || null;
  }

  redisKey(namespace, key) {
    const digest = crypto.createHash("sha256").update(String(key)).digest("hex");
    return "jetsam:" + namespace + ":" + digest;
  }

  async rateLimit(key, max, windowMs) {
    if (!Number.isInteger(max) || max < 1 || !Number.isInteger(windowMs) || windowMs < 1) {
      throw new TypeError("Rate limit max and window must be positive integers");
    }
    const now = Date.now();
    if (this.client) {
      const redisKey = this.redisKey("rate", key);
      const member = now + ":" + crypto.randomUUID();
      const result = await this.client.eval(
        RATE_LIMIT_SCRIPT,
        1,
        redisKey,
        String(now),
        String(windowMs),
        String(max),
        member,
      );
      return Number(result?.[0]) === 1;
    }

    const recent = (this.rateMap.get(key) || []).filter((timestamp) => now - timestamp < windowMs);
    if (!this.rateMap.has(key)) {
      if (this.rateMap.size >= MAX_RATE_LIMIT_KEYS && now - this.lastRateMapPrune >= RATE_MAP_PRUNE_INTERVAL_MS) {
        this.lastRateMapPrune = now;
        for (const [entry, timestamps] of this.rateMap) {
          const entryWindow = this.rateWindowMap.get(entry) || windowMs;
          if (!timestamps.length || now - timestamps[timestamps.length - 1] >= entryWindow) {
            this.rateMap.delete(entry);
            this.rateWindowMap.delete(entry);
          }
        }
        for (const [policy, timestamps] of this.overflowRateMap) {
          const [, policyWindow] = policy.split(":").map(Number);
          const active = timestamps.filter((timestamp) => now - timestamp < policyWindow);
          if (active.length) this.overflowRateMap.set(policy, active);
          else this.overflowRateMap.delete(policy);
        }
      }

      const policy = `${max}:${windowMs}`;
      const overflow = (this.overflowRateMap.get(policy) || [])
        .filter((timestamp) => now - timestamp < windowMs);
      if (this.rateMap.size >= MAX_RATE_LIMIT_KEYS || overflow.length) {
        // Unknown identities share a bounded budget for this rate-limit policy.
        // Keep using it after capacity becomes available until its events expire,
        // so an identity cannot shed its overflow hits by entering the main map.
        if (overflow.length >= Math.min(max, MAX_OVERFLOW_RATE_EVENTS)) {
          this.overflowRateMap.set(policy, overflow);
          return false;
        }
        if (!this.overflowRateMap.has(policy) && this.overflowRateMap.size >= MAX_OVERFLOW_RATE_POLICIES) return false;
        overflow.push(now);
        this.overflowRateMap.set(policy, overflow);
        return true;
      }
      if (this.overflowRateMap.has(policy)) this.overflowRateMap.delete(policy);
    }
    if (recent.length >= max) {
      this.rateMap.set(key, recent);
      this.rateWindowMap.set(key, windowMs);
      return false;
    }
    recent.push(now);
    this.rateMap.set(key, recent);
    this.rateWindowMap.set(key, windowMs);
    return true;
  }

  async retryAfterSec(key, windowMs) {
    const now = Date.now();
    if (this.client) {
      const oldest = await this.client.zrange(this.redisKey("rate", key), 0, 0, "WITHSCORES");
      const timestamp = Number(oldest?.[1]);
      if (!Number.isFinite(timestamp)) return 1;
      return Math.max(1, Math.ceil((timestamp + windowMs - now) / 1000));
    }
    const recent = (this.rateMap.get(key) || []).filter((timestamp) => now - timestamp < windowMs);
    if (!recent.length) return 1;
    return Math.max(1, Math.ceil((Math.min(...recent) + windowMs - now) / 1000));
  }

  async get(key) {
    if (!this.client) return null;
    const value = await this.client.get(this.redisKey("data", key));
    if (value == null) return null;
    try { return JSON.parse(value); } catch { return null; }
  }

  async set(key, value, ttlSeconds = 300) {
    if (!this.client) return false;
    const redisKey = this.redisKey("data", key);
    const payload = JSON.stringify(value);
    if (ttlSeconds > 0) await this.client.set(redisKey, payload, "EX", Math.floor(ttlSeconds));
    else await this.client.set(redisKey, payload);
    return true;
  }

  async delete(key) {
    if (!this.client) return 0;
    return this.client.del(this.redisKey("data", key));
  }

  async enqueue(queue, value) {
    if (!this.client) throw new Error("Redis queue is unavailable when the cache provider is memory");
    return this.client.lpush(this.redisKey("queue", queue), JSON.stringify(value));
  }

  async dequeue(queue, timeoutSeconds = 0) {
    if (!this.client) throw new Error("Redis queue is unavailable when the cache provider is memory");
    const key = this.redisKey("queue", queue);
    const result = timeoutSeconds > 0
      ? await this.client.brpop(key, Math.floor(timeoutSeconds))
      : [key, await this.client.rpop(key)];
    if (!result || result[1] == null) return null;
    try { return JSON.parse(result[1]); } catch { return null; }
  }
}

export { Cache, RATE_LIMIT_SCRIPT };
