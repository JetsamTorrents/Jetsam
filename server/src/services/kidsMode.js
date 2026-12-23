/* SPDX-License-Identifier: GPL-3.0-or-later */
"use strict";

const crypto = require("node:crypto");

const ALLOWED_RATINGS = new Set(["G", "PG", "TV-G", "TV-Y", "TV-Y7", "TV-Y7-FV", "TV-PG"]);

function isKidsSafeItem(item, normalizeAgeRating) {
  const rating = normalizeAgeRating(item && item.ageRating, item && item.kind);
  return !!rating && ALLOWED_RATINGS.has(String(rating).toUpperCase());
}

function rowIsSafe(row, normalizeAgeRating) {
  if (!row) return false;
  let meta = {};
  try {
    meta = typeof row.meta === "string" ? JSON.parse(row.meta || "{}") : (row.meta || {});
  } catch (_) {
    return false;
  }
  return isKidsSafeItem({ kind: row.kind, ageRating: meta.ageRating }, normalizeAgeRating);
}

function createKidsMode({ db, getSetting, currentUser, parseCookies, normalizeAgeRating }) {
  const stateCache = new Map();
  const stateInFlight = new Map();
  let stateGeneration = 0;
  const STATE_TTL_MS = 10000;

  function cacheKey(req) {
    if (req.user) return "user:" + String(req.user.id);
    const cookies = parseCookies(req);
    if (cookies.jetsam_session) {
      const hash = crypto.createHash("sha256").update(String(cookies.jetsam_session)).digest("hex");
      return "session:" + hash;
    }
    return "guest:" + (cookies.jetsam_kids_mode === "1" ? "1" : "0");
  }

  function invalidate(req) {
    stateGeneration += 1;
    if (req && req.user) {
      const key = "user:" + String(req.user.id);
      stateCache.delete(key);
      stateInFlight.delete(key);
    }
    if (req) {
      const cookies = parseCookies(req);
      const guestKey = "guest:" + (cookies.jetsam_kids_mode === "1" ? "1" : "0");
      stateCache.delete(guestKey);
      stateInFlight.delete(guestKey);
      if (cookies.jetsam_session) {
        const hash = crypto.createHash("sha256").update(String(cookies.jetsam_session)).digest("hex");
        const sessionKey = "session:" + hash;
        stateCache.delete(sessionKey);
        stateInFlight.delete(sessionKey);
      }
    }
  }

  function invalidateAll() {
    stateGeneration += 1;
    stateCache.clear();
    stateInFlight.clear();
  }

  async function enabled(req) {
    const key = cacheKey(req);
    const now = Date.now();
    const cached = stateCache.get(key);
    if (cached && cached.expiresAt > now) return cached.value;

    // A page load can request dozens of images concurrently. Share the same
    // enforcement/preference lookup for requests with the same session.
    const inFlight = stateInFlight.get(key);
    if (inFlight) return inFlight;

    const generation = stateGeneration;
    const pending = (async () => {
      let value = (await getSetting("kids_mode_enforced", "0")) === "1";
      if (!value) {
        const cookies = parseCookies(req);
        const user = req.user || await currentUser(req);
        if (!user) {
          value = cookies.jetsam_kids_mode === "1";
        } else {
          let pref = await db.prepare("SELECT kids_mode FROM user_preferences WHERE user_id=?").get(user.id);
          if (!pref && cookies.jetsam_kids_mode === "1") {
            await db.prepare("INSERT INTO user_preferences(user_id,kids_mode,updated_at) VALUES(?,?,?) ON CONFLICT(user_id) DO NOTHING")
              .run(user.id, 1, now);
            pref = await db.prepare("SELECT kids_mode FROM user_preferences WHERE user_id=?").get(user.id);
          }
          value = Number(pref && pref.kids_mode) === 1;
        }
      }
      if (generation === stateGeneration) {
        const completedAt = Date.now();
        stateCache.set(key, { value, expiresAt: completedAt + STATE_TTL_MS });
        if (stateCache.size > 5000) {
          for (const [cacheKey, entry] of stateCache) if (entry.expiresAt <= completedAt) stateCache.delete(cacheKey);
        }
      }
      return value;
    })();
    stateInFlight.set(key, pending);
    try {
      return await pending;
    } finally {
      if (stateInFlight.get(key) === pending) stateInFlight.delete(key);
    }
  }

  async function safePublicId(publicId) {
    const id = String(publicId || "").trim();
    if (!/^[A-Za-z0-9_-]{16,80}$/.test(id)) return false;
    const rows = await db.prepare("SELECT kind,meta FROM catalog_cache WHERE public_id=?").all(id);
    return rows.length > 0 && rows.every((row) => rowIsSafe(row, normalizeAgeRating));
  }

  async function allowsPublicId(req, publicId) {
    return !req.kidsModeEnabled || await safePublicId(publicId);
  }

  async function filterRows(rows, req, field = "item_key") {
    if (!req.kidsModeEnabled || !Array.isArray(rows) || !rows.length) return rows || [];
    const ids = [...new Set(rows.map((row) => String(row[field] || "")).filter(Boolean))];
    if (!ids.length) return [];
    const placeholders = ids.map(() => "?").join(",");
    const catalogRows = await db.prepare("SELECT public_id,kind,meta FROM catalog_cache WHERE public_id IN (" + placeholders + ")").all(...ids);
    const status = new Map(ids.map((id) => [id, { found: false, safe: true }]));
    for (const row of catalogRows) {
      const entry = status.get(String(row.public_id));
      if (!entry) continue;
      entry.found = true;
      entry.safe = entry.safe && rowIsSafe(row, normalizeAgeRating);
    }
    const safe = new Set([...status].filter(([, entry]) => entry.found && entry.safe).map(([id]) => id));
    return rows.filter((row) => safe.has(String(row[field] || "")));
  }

  function filterItems(items, req) {
    if (!req.kidsModeEnabled) return items || [];
    const status = new Map();
    for (const item of items || []) {
      const id = String(item && item.publicId || "");
      const safe = !!id && isKidsSafeItem(item, normalizeAgeRating);
      status.set(id, status.has(id) ? status.get(id) && safe : safe);
    }
    return (items || []).filter((item) => {
      const id = String(item && item.publicId || "");
      return !!id && status.get(id) === true;
    });
  }

  async function safeTrailer(publicId, trailerId) {
    const id = String(trailerId || "");
    if (!/^[A-Za-z0-9_-]{6,20}$/.test(id)) return false;
    const rows = await db.prepare("SELECT kind,meta FROM catalog_cache WHERE public_id=?").all(String(publicId || ""));
    if (!rows.length || !rows.every((row) => rowIsSafe(row, normalizeAgeRating))) return false;
    return rows.some((row) => {
      let meta = {};
      try { meta = typeof row.meta === "string" ? JSON.parse(row.meta || "{}") : (row.meta || {}); } catch (_) { return false; }
      const match = String(meta.trailerUrl || "").match(/[?&]v=([A-Za-z0-9_-]{6,20})/) ||
        String(meta.trailerUrl || "").match(/youtu[.]be[/]([A-Za-z0-9_-]{6,20})/) ||
        String(meta.trailerUrl || "").match(/youtube[.]com[/]embed[/]([A-Za-z0-9_-]{6,20})/);
      return !!match && match[1] === id;
    });
  }

  function addKidsImageKey(value) {
    if (typeof value === "string") {
      return value.replace(/\/api\/image\?[^"'\s]+/g, (url) => url.includes("kids=1") ? url : url + "&kids=1");
    }
    if (Array.isArray(value)) return value.map(addKidsImageKey);
    if (value && typeof value === "object") {
      const out = {};
      for (const [key, child] of Object.entries(value)) out[key] = addKidsImageKey(child);
      return out;
    }
    return value;
  }

  async function middleware(req, res, next) {
    try {
      req.kidsModeEnabled = await enabled(req);
      const safeImageRequest = req.path === "/api/image" && String(req.query && req.query.kids || "") === "1";
      if (req.kidsModeEnabled || safeImageRequest) {
        const originalSetHeader = res.setHeader.bind(res);
        originalSetHeader("Cache-Control", "private, no-store");
        originalSetHeader("Vary", "Cookie");
        res.setHeader = (name, value) => {
          const key = String(name).toLowerCase();
          if (key === "cache-control") value = "private, no-store";
          if (key === "vary") {
            const existing = String(res.getHeader("Vary") || "");
            const values = new Set((existing + "," + String(value || "")).split(",").map((part) => part.trim()).filter(Boolean));
            values.add("Cookie");
            value = [...values].join(", ");
          }
          return originalSetHeader(name, value);
        };
        if (req.kidsModeEnabled) {
          const originalJson = res.json.bind(res);
          res.json = (body) => originalJson(addKidsImageKey(body));
        }
      }
      next();
    } catch (error) {
      next(error);
    }
  }

  return { enabled, safePublicId, allowsPublicId, filterRows, filterItems, safeTrailer, middleware, invalidate, invalidateAll };
}

module.exports = { ALLOWED_RATINGS, isKidsSafeItem, rowIsSafe, createKidsMode };
