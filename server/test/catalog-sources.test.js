/* SPDX-License-Identifier: GPL-3.0-or-later */
const test = require('node:test');
const assert = require('node:assert/strict');
const catalog = require('../src/services/catalog');

const magnetA = 'magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567&dn=first';
const magnetB = 'magnet:?xt=urn:btih:89abcdef0123456789abcdef0123456789abcdef&dn=second';

function cacheRow(magnets) {
  return {
    key: 'movie:yts:123',
    public_id: '0123456789abcdef01234567',
    kind: 'movie',
    source: 'yts',
    source_id: '123',
    title: 'Example movie',
    year: 2024,
    poster: null,
    overview: '',
    rating: null,
    genres: '[]',
    meta: JSON.stringify({ magnets }),
    updated_at: Date.now(),
  };
}

test('source IDs are stable when the source list is reordered', () => {
  const sourceId = catalog.sourceEntry({ magnet: magnetA }).id;
  assert.match(sourceId, /^src-[a-f0-9]{24}$/);
  assert.equal(catalog.magnetForSource({ magnets: [{ magnet: magnetB }, { magnet: magnetA }] }, sourceId), magnetA);
  assert.equal(catalog.magnetForSource({ magnets: [{ magnet: magnetA }, { magnet: magnetB }] }, sourceId), magnetA);
});

test('legacy party source IDs remain readable during rollout', () => {
  assert.equal(catalog.magnetForSource({ magnets: [{ magnet: magnetA }, { magnet: magnetB }] }, 'src1'), magnetB);
});

test('public source entries expose only a name and opaque stable ID', () => {
  const entry = catalog.sourceEntry({ magnet: magnetA, quality: '720p', size: '4 GB', source: 'ExampleProvider' }, 0);
  assert.deepEqual(Object.keys(entry).sort(), ['id', 'name']);
  assert.equal(entry.name, 'Aurora');
  assert.equal(catalog.sourceEntry({ magnet: magnetB }, 1).name, 'Nova');
  assert.equal(catalog.sourceEntry({ magnet: magnetA }, 2).name, 'Eclipse');
  assert.equal(catalog.sourceEntry({ magnet: magnetA }, 3).name, 'Nebula');
  assert.equal(catalog.sourceEntry({ magnet: magnetA }, 7).name, 'Polaris');
  assert.equal(catalog.sourceEntry({ magnet: magnetA }, 8).name, 'Source 9');
});

test('stream resolution reads the cached source snapshot selected by the client', async () => {
  const row = cacheRow([{ magnet: magnetB, hash: '89abcdef0123456789abcdef0123456789abcdef' }, { magnet: magnetA, hash: '0123456789abcdef0123456789abcdef01234567' }]);
  const db = { prepare: (sql) => ({ get: async () => sql.includes('catalog_cache') ? row : null }) };
  const sourceId = catalog.sourceEntry({ magnet: magnetA, hash: '0123456789abcdef0123456789abcdef01234567' }).id;
  const resolved = await catalog.resolveStreamInfo(db, { itemKey: row.public_id, sourceId });
  assert.equal(resolved.magnet, magnetA);
});

test('an unavailable explicit source returns a conflict instead of silently selecting another source', async () => {
  const row = cacheRow([{ magnet: magnetA }]);
  const db = { prepare: () => ({ get: async () => row }) };
  await assert.rejects(
    catalog.resolveStreamInfo(db, { itemKey: row.public_id, sourceId: 'src-deadbeef' }),
    (error) => error.status === 409 && /Refresh the source list/.test(error.message),
  );
});

test('omitting sourceId still selects the best available source', async () => {
  const row = cacheRow([
    { magnet: magnetA, seeds: 3 },
    { magnet: magnetB, seeds: 20 },
  ]);
  const db = { prepare: () => ({ get: async () => row }) };
  const resolved = await catalog.resolveStreamInfo(db, { itemKey: row.public_id });
  assert.equal(resolved.magnet, magnetB);
});