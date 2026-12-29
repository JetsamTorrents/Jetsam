/* SPDX-License-Identifier: GPL-3.0-or-later */
import { createServer } from 'node:http';

function parseByteRange(header, size) {
  if (!header) return { start: 0, end: Math.max(0, size - 1), partial: false };
  if (!Number.isSafeInteger(size) || size < 0 || !/^bytes=/i.test(header)) return null;

  const value = header.slice(header.indexOf('=') + 1).trim();
  if (!value || value.includes(',')) return null;
  const match = /^(\d*)-(\d*)$/.exec(value);
  if (!match || (!match[1] && !match[2])) return null;

  let start;
  let end;
  if (!match[1]) {
    const suffixLength = Number(match[2]);
    if (!Number.isSafeInteger(suffixLength) || suffixLength <= 0 || size === 0) return null;
    start = Math.max(0, size - suffixLength);
    end = size - 1;
  } else {
    start = Number(match[1]);
    end = match[2] ? Number(match[2]) : size - 1;
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start || start >= size) return null;
    end = Math.min(end, size - 1);
  }

  return { start, end, partial: true };
}

function createTorrentFileServer(file) {
  if (!file || !Number.isSafeInteger(Number(file.length)) || Number(file.length) < 0 || typeof file.createReadStream !== 'function') {
    throw new TypeError('A readable WebTorrent file is required');
  }

  const size = Number(file.length);
  const contentType = String(file.type || 'application/octet-stream');

  return createServer((req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD', 'Cache-Control': 'no-store' });
      res.end();
      return;
    }

    const range = parseByteRange(req.headers.range, size);
    if (!range) {
      res.writeHead(416, {
        'Accept-Ranges': 'bytes',
        'Content-Range': `bytes */${size}`,
        'Cache-Control': 'no-store',
      });
      res.end();
      return;
    }

    const length = size === 0 ? 0 : range.end - range.start + 1;
    const headers = {
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-store',
      'Content-Length': String(length),
      'Content-Type': contentType,
      'X-Content-Type-Options': 'nosniff',
    };
    if (range.partial) headers['Content-Range'] = `bytes ${range.start}-${range.end}/${size}`;

    res.writeHead(range.partial ? 206 : 200, headers);
    if (req.method === 'HEAD' || length === 0) {
      res.end();
      return;
    }

    let source;
    try {
      source = file.createReadStream({ start: range.start, end: range.end });
    } catch {
      res.destroy();
      return;
    }

    source.once('error', () => {
      if (!res.headersSent) {
        res.writeHead(502, { 'Cache-Control': 'no-store' });
        res.end();
      } else {
        res.destroy();
      }
    });
    res.once('close', () => {
      if (!res.writableEnded) source.destroy();
    });
    source.pipe(res);
  });
}

export { createTorrentFileServer, parseByteRange };
