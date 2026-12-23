/* SPDX-License-Identifier: GPL-3.0-or-later */
const test = require('node:test');
const assert = require('node:assert/strict');
const catalog = require('../src/services/catalog');

function cachedMovie(index) {
  return {
    key: `movie:yts:${index}`,
    public_id: `public-movie-id-${String(index).padStart(8, '0')}`,
    kind: 'movie',
    source: 'yts',
    source_id: String(index),
    title: `Movie ${String(index).padStart(3, '0')}`,
    year: 2020,
    poster: null,
    overview: '',
    rating: 7,
    genres: '[]',
    meta: '{}',
    updated_at: Date.now(),
  };
}

test('browse serves cached movie pages without waiting on upstream providers', async () => {
  const rows = Array.from({ length: 60 }, (_, index) => cachedMovie(index + 1));
  const db = {
    prepare(sql) {
      return {
        async all(...args) {
          if (sql.includes('FROM dmca_suppressions')) return [];
          if (sql.includes('FROM catalog_cache') && sql.includes('WHERE kind=?')) {
            const [kind, limit, offset] = args;
            assert.equal(kind, 'movie');
            return rows.slice(offset, offset + limit);
          }
          throw new Error('Unexpected query: ' + sql);
        },
      };
    },
  };

  const originalFetch = global.fetch;
  global.fetch = async () => { throw new Error('upstream fetch must not block cached browsing'); };
  try {
    const first = await catalog.browseCatalog(db, 'movie', 1, 48);
    assert.equal(first.items.length, 48);
    assert.equal(first.hasMore, true);

    const second = await catalog.browseCatalog(db, 'movie', 2, 48);
    assert.equal(second.items.length, 12);
    assert.equal(second.hasMore, false);
    assert.notEqual(first.items[0].publicId, second.items[0].publicId);
  } finally {
    global.fetch = originalFetch;
  }
});

test('an uncached page retains the upstream fallback on a fresh or partial cache', async () => {
  let fetchCalls = 0;
  const db = {
    prepare() {
      return { all: async () => [] };
    },
  };
  const originalFetch = global.fetch;
  global.fetch = async () => {
    fetchCalls += 1;
    throw new Error('provider unavailable in this test');
  };
  try {
    const result = await catalog.browseCatalog(db, 'movie', 2, 48);
    assert.equal(result.items.length, 0);
    assert.ok(fetchCalls > 0);
  } finally {
    global.fetch = originalFetch;
  }
});

test('anime season grouping preserves the raw-page hasMore flag', async () => {
  const rows = [];
  for (let series = 1; series <= 24; series += 1) {
    for (let season = 1; season <= 2; season += 1) {
      const id = (series * 10 + season).toString().padStart(8, '0');
      rows.push({
        key: `anime:anilist:${id}`,
        public_id: `public-anime-id-${id}`,
        kind: 'anime',
        source: 'anilist',
        source_id: id,
        title: `Series ${String(series).padStart(2, '0')} Season ${season}`,
        year: 2024,
        poster: null,
        overview: '',
        rating: 7,
        genres: '[]',
        meta: '{}',
        updated_at: Date.now(),
      });
    }
  }
  const db = {
    prepare(sql) {
      return {
        async all(...args) {
          if (sql.includes('FROM dmca_suppressions')) return [];
          if (sql.includes("FROM catalog_cache") && sql.includes("source='anilist'")) {
            const [kind, limit, offset] = args;
            assert.equal(kind, 'anime');
            return rows.slice(offset, offset + limit);
          }
          throw new Error('Unexpected query: ' + sql);
        },
      };
    },
  };
  const originalFetch = global.fetch;
  global.fetch = async () => { throw new Error('upstream fetch must not block cached browsing'); };
  try {
    const result = await catalog.browseCatalog(db, 'anime', 1, 48);
    assert.equal(result.items.length, 24);
    assert.equal(result.hasMore, true);
    assert.equal(result.items[0].seasonsCount, 2);
  } finally {
    global.fetch = originalFetch;
  }
});
