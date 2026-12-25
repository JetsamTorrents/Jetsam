/* SPDX-License-Identifier: GPL-3.0-or-later */
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const catalog = require("../src/services/catalog");

test("catalogue cache writes surface database failures", async () => {
  const db = {
    prepare() {
      return { async get() { throw new Error("database unavailable"); } };
    },
  };
  await assert.rejects(
    catalog.cacheItem(db, {
      key: "movie:yts:1",
      kind: "movie",
      source: "yts",
      sourceId: "1",
      title: "Example",
    }),
    /database unavailable/,
  );
});

test("browse does not convert a cache database failure into an empty catalogue", async () => {
  const db = {
    prepare() {
      return { async all() { throw new Error("catalogue database unavailable"); } };
    },
  };
  const originalFetch = global.fetch;
  global.fetch = async () => { throw new Error("upstream must not mask a database failure"); };
  try {
    await assert.rejects(catalog.browseCatalog(db, "movie", 1, 48), /catalogue database unavailable/);
  } finally {
    global.fetch = originalFetch;
  }
});

test("copyright suppression fails closed when its database is unavailable", async () => {
  const db = {
    prepare(sql) {
      return {
        async all() {
          if (sql.includes("FROM catalog_cache")) {
            return [{
              key: "movie:yts:1",
              public_id: "0123456789abcdef01234567",
              kind: "movie",
              source: "yts",
              source_id: "1",
              title: "Example",
              year: 2024,
              poster: null,
              overview: "",
              rating: 7,
              genres: "[]",
              meta: "{}",
              updated_at: Date.now(),
            }];
          }
          throw new Error("suppression database unavailable");
        },
      };
    },
  };
  await assert.rejects(catalog.browseCatalog(db, "movie", 1, 48), /suppression database unavailable/);
});
