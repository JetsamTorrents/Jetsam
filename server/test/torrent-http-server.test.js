import assert from 'node:assert/strict';
import { once } from 'node:events';
import { Readable } from 'node:stream';
import test from 'node:test';
import { createTorrentFileServer, parseByteRange } from '../src/services/stream/torrentHttpServer.js';

const contents = Buffer.from('0123456789abcdefghijklmnopqrstuvwxyz');

function fakeFile() {
  return {
    length: contents.length,
    type: 'video/mp4',
    createReadStream({ start = 0, end = contents.length - 1 } = {}) {
      return Readable.from([contents.subarray(start, end + 1)]);
    },
  };
}

async function withServer(handler) {
  const server = createTorrentFileServer(fakeFile());
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    await handler(`http://127.0.0.1:${server.address().port}`);
  } finally {
    server.close();
    await once(server, 'close');
  }
}

test('parses normal, open-ended, and suffix byte ranges', () => {
  assert.deepEqual(parseByteRange('bytes=2-5', 36), { start: 2, end: 5, partial: true });
  assert.deepEqual(parseByteRange('bytes=30-', 36), { start: 30, end: 35, partial: true });
  assert.deepEqual(parseByteRange('bytes=-4', 36), { start: 32, end: 35, partial: true });
  assert.deepEqual(parseByteRange(undefined, 36), { start: 0, end: 35, partial: false });
});

test('serves a byte range from the torrent file stream', async () => {
  await withServer(async (base) => {
    const response = await fetch(base + '/file', { headers: { Range: 'bytes=4-11' } });
    assert.equal(response.status, 206);
    assert.equal(response.headers.get('accept-ranges'), 'bytes');
    assert.equal(response.headers.get('content-range'), 'bytes 4-11/36');
    assert.equal(response.headers.get('content-length'), '8');
    assert.equal(response.headers.get('content-type'), 'video/mp4');
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), contents.subarray(4, 12));
  });
});

test('serves a suffix range and a complete file', async () => {
  await withServer(async (base) => {
    const suffix = await fetch(base + '/file', { headers: { Range: 'bytes=-5' } });
    assert.equal(suffix.status, 206);
    assert.deepEqual(Buffer.from(await suffix.arrayBuffer()), contents.subarray(-5));

    const full = await fetch(base + '/file');
    assert.equal(full.status, 200);
    assert.deepEqual(Buffer.from(await full.arrayBuffer()), contents);
  });
});

test('answers HEAD requests without reading the torrent file', async () => {
  await withServer(async (base) => {
    const response = await fetch(base + '/file', { method: 'HEAD', headers: { Range: 'bytes=0-7' } });
    assert.equal(response.status, 206);
    assert.equal(response.headers.get('content-length'), '8');
    assert.equal((await response.arrayBuffer()).byteLength, 0);
  });
});

test('rejects invalid and multiple byte ranges', async () => {
  await withServer(async (base) => {
    for (const range of ['bytes=99-100', 'bytes=8-2', 'bytes=0-1,4-5', 'items=0-1']) {
      const response = await fetch(base + '/file', { headers: { Range: range } });
      assert.equal(response.status, 416, range);
      assert.equal(response.headers.get('content-range'), 'bytes */36');
    }
  });
});

test('rejects methods other than GET and HEAD', async () => {
  await withServer(async (base) => {
    const response = await fetch(base + '/file', { method: 'POST' });
    assert.equal(response.status, 405);
    assert.equal(response.headers.get('allow'), 'GET, HEAD');
  });
});
