/* SPDX-License-Identifier: GPL-3.0-or-later */
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { isKidsSafeItem, createKidsMode } = require("../src/services/kidsMode");

function normalizeAgeRating(age, kind) {
  let rating = String(age || "").trim();
  if (!rating || /^(not rated|unrated|n\/a|none)$/i.test(rating)) return null;
  if (kind === "movie" && /^tv-/i.test(rating)) {
    const map = { "TV-Y": "G", "TV-Y7": "PG", "TV-PG": "PG", "TV-14": "PG-13", "TV-MA": "R" };
    rating = map[rating.toUpperCase()] || rating;
  }
  return rating;
}

function makeDb() {
  const preferences = new Map();
  const catalogue = new Map([
    ["safe-public-id-00001", { public_id: "safe-public-id-00001", kind: "movie", meta: JSON.stringify({ ageRating: "PG" }) }],
    ["unsafe-public-id-0001", { public_id: "unsafe-public-id-0001", kind: "movie", meta: JSON.stringify({ ageRating: "R" }) }],
    ["unknown-public-id-001", { public_id: "unknown-public-id-001", kind: "movie", meta: "{}" }],
  ]);
  return {
    preferences,
    prepare(sql) {
      return {
        async get(...args) {
          if (sql.includes("FROM user_preferences")) return preferences.get(Number(args[0])) || undefined;
          if (sql.includes("FROM catalog_cache") && sql.includes("public_id=?")) return catalogue.get(String(args[0])) || undefined;
          return undefined;
        },
        async run(...args) {
          if (sql.includes("INSERT INTO user_preferences")) {
            const [userId, kidsMode] = args;
            if (sql.includes("DO NOTHING")) {
              if (!preferences.has(Number(userId))) preferences.set(Number(userId), { kids_mode: Number(kidsMode) });
            } else {
              preferences.set(Number(userId), { kids_mode: Number(kidsMode) });
            }
            return { changes: 1 };
          }
          return { changes: 0 };
        },
        async all(...args) {
          if (sql.includes("FROM catalog_cache") && sql.includes("public_id=?")) {
            const row = catalogue.get(String(args[0]));
            return row ? [row] : [];
          }
          if (sql.includes("FROM catalog_cache") && sql.includes(" IN (")) {
            return args.map((id) => catalogue.get(String(id))).filter(Boolean);
          }
          return [];
        },
      };
    },
  };
}

test("Kids Mode allowlist admits only explicit family ratings", () => {
  for (const rating of ["G", "PG", "TV-G", "TV-Y", "TV-Y7", "TV-Y7-FV", "TV-PG"]) {
    assert.equal(isKidsSafeItem({ kind: "tv", ageRating: rating }, normalizeAgeRating), true, rating);
  }
  for (const rating of ["PG-13", "R", "NC-17", "TV-14", "TV-MA", "NR", "Unrated", "", null]) {
    assert.equal(isKidsSafeItem({ kind: "tv", ageRating: rating }, normalizeAgeRating), false, String(rating));
  }
  assert.equal(isKidsSafeItem({ kind: "movie", ageRating: "TV-Y" }, normalizeAgeRating), true);
  assert.equal(isKidsSafeItem({ kind: "movie", ageRating: "TV-14" }, normalizeAgeRating), false);
});

test("guest cookie enables Kids Mode and unknown catalogue ratings fail closed", async () => {
  const db = makeDb();
  const kids = createKidsMode({
    db,
    getSetting: async (_key, fallback) => fallback,
    currentUser: async () => null,
    parseCookies: (req) => req.cookies || {},
    normalizeAgeRating,
  });
  assert.equal(await kids.enabled({ cookies: { jetsam_kids_mode: "1" } }), true);
  assert.equal(await kids.enabled({ cookies: {} }), false);
  assert.equal(await kids.safePublicId("safe-public-id-00001"), true);
  assert.equal(await kids.safePublicId("unsafe-public-id-0001"), false);
  assert.equal(await kids.safePublicId("unknown-public-id-001"), false);
});

test("concurrent requests share one Kids Mode state lookup", async () => {
  const db = makeDb();
  let settingReads = 0;
  let userReads = 0;
  const kids = createKidsMode({
    db,
    getSetting: async (_key, fallback) => {
      settingReads += 1;
      await new Promise((resolve) => setTimeout(resolve, 20));
      return fallback;
    },
    currentUser: async () => {
      userReads += 1;
      await new Promise((resolve) => setTimeout(resolve, 20));
      return null;
    },
    parseCookies: (req) => req.cookies || {},
    normalizeAgeRating,
  });
  const req = { cookies: {} };
  const results = await Promise.all(Array.from({ length: 32 }, () => kids.enabled(req)));
  assert.deepEqual(results, Array(32).fill(false));
  assert.equal(settingReads, 1);
  assert.equal(userReads, 1);

  await kids.enabled(req);
  assert.equal(settingReads, 1);
  assert.equal(userReads, 1);

  kids.invalidate(req);
  await kids.enabled(req);
  assert.equal(settingReads, 2);
  assert.equal(userReads, 2);
});

test("guest opt-in migrates to a signed-in account without overriding an existing preference", async () => {
  const db = makeDb();
  const kids = createKidsMode({
    db,
    getSetting: async (_key, fallback) => fallback,
    currentUser: async () => ({ id: 42 }),
    parseCookies: (req) => req.cookies || {},
    normalizeAgeRating,
  });
  assert.equal(await kids.enabled({ cookies: { jetsam_kids_mode: "1" } }), true);
  assert.deepEqual(db.preferences.get(42), { kids_mode: 1 });
  db.preferences.set(42, { kids_mode: 0 });
  kids.invalidate({ cookies: { jetsam_kids_mode: "1" } });
  assert.equal(await kids.enabled({ cookies: { jetsam_kids_mode: "1" } }), false);
});

test("administrator enforcement overrides account and guest opt-outs", async () => {
  const db = makeDb();
  const kids = createKidsMode({
    db,
    getSetting: async (key, fallback) => key === "kids_mode_enforced" ? "1" : fallback,
    currentUser: async () => ({ id: 7 }),
    parseCookies: () => ({ jetsam_kids_mode: "0" }),
    normalizeAgeRating,
  });
  assert.equal(await kids.enabled({}), true);
});

test("Kids Mode responses are private and use a separate image cache key", async () => {
  const db = makeDb();
  const kids = createKidsMode({
    db,
    getSetting: async (_key, fallback) => fallback,
    currentUser: async () => null,
    parseCookies: (req) => req.cookies || {},
    normalizeAgeRating,
  });
  const headers = {};
  const res = {
    setHeader(name, value) { headers[name.toLowerCase()] = value; return this; },
    getHeader(name) { return headers[String(name).toLowerCase()]; },
    json(body) { this.body = body; return this; },
  };
  let calledNext = false;
  await kids.middleware({ cookies: { jetsam_kids_mode: "1" } }, res, () => { calledNext = true; });
  assert.equal(calledNext, true);
  res.setHeader("Cache-Control", "public, max-age=300");
  res.setHeader("Vary", "Accept-Encoding");
  res.json({ poster: "/api/image?id=safe-public-id-00001" });
  assert.equal(headers["cache-control"], "private, no-store");
  assert.match(headers.vary, /Cookie/);
  assert.equal(res.body.poster, "/api/image?id=safe-public-id-00001&kids=1");
});

test("catalogue item filtering requires public IDs and blocks conflicting duplicate ratings", () => {
  const db = makeDb();
  const kids = createKidsMode({
    db,
    getSetting: async (_key, fallback) => fallback,
    currentUser: async () => null,
    parseCookies: () => ({}),
    normalizeAgeRating,
  });
  const items = [
    { publicId: "safe-public-id-00001", ageRating: "PG", kind: "movie" },
    { publicId: "duplicate-public-id-001", ageRating: "PG", kind: "movie" },
    { publicId: "duplicate-public-id-001", ageRating: "R", kind: "movie" },
    { key: "missing-public-id-00001", ageRating: "G", kind: "movie" },
  ];
  assert.deepEqual(kids.filterItems(items, { kidsModeEnabled: true }), [items[0]]);
});

test("duplicate source rows fail closed when any rating is unsafe", async () => {
  const db = {
    prepare(sql) {
      return {
        async all() {
          if (sql.includes("FROM catalog_cache")) return [
            { kind: "movie", meta: JSON.stringify({ ageRating: "PG" }) },
            { kind: "movie", meta: JSON.stringify({ ageRating: "R" }) },
          ];
          return [];
        },
      };
    },
  };
  const kids = createKidsMode({
    db,
    getSetting: async (_key, fallback) => fallback,
    currentUser: async () => null,
    parseCookies: () => ({}),
    normalizeAgeRating,
  });
  assert.equal(await kids.safePublicId("safe-public-id-00001"), false);
});

test("saved rows are filtered in one safe batch", async () => {
  const db = makeDb();
  const kids = createKidsMode({
    db,
    getSetting: async (_key, fallback) => fallback,
    currentUser: async () => null,
    parseCookies: () => ({}),
    normalizeAgeRating,
  });
  const rows = [
    { item_key: "safe-public-id-00001" },
    { item_key: "unsafe-public-id-0001" },
    { item_key: "unknown-public-id-001" },
  ];
  const filtered = await kids.filterRows(rows, { kidsModeEnabled: true });
  assert.deepEqual(filtered, [rows[0]]);
});
