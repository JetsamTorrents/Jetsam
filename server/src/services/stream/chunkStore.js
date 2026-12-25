/* SPDX-License-Identifier: GPL-3.0-or-later */
"use strict";

const DEFAULT_MAX_BYTES = 128 * 1024 * 1024;

class BoundedChunkStore {
  constructor(chunkLength, opts = {}) {
    this.chunkLength = Number(chunkLength);
    this.length = Number(opts.length) || Infinity;
    this.maxBytes = Number(opts.maxBytes) || DEFAULT_MAX_BYTES;
    this.chunks = new Map();
    this.bytes = 0;
    this.closed = false;
    this.getProtected = typeof opts.getProtected === "function" ? opts.getProtected : () => new Set();
    this.onEvict = typeof opts.onEvict === "function" ? opts.onEvict : () => {};
    if (this.length !== Infinity) {
      this.lastChunkLength = (this.length % this.chunkLength) || this.chunkLength;
      this.lastChunkIndex = Math.ceil(this.length / this.chunkLength) - 1;
    }
    if (typeof opts.onStore === "function") {
      try { opts.onStore(this); } catch (_) {}
    }
  }

  put(index, buf, cb = () => {}) {
    if (this.closed) return queueMicrotask(() => cb(new Error("Chunk store closed")));
    const isLast = index === this.lastChunkIndex;
    if (isLast && this.lastChunkLength && buf.length !== this.lastChunkLength) {
      return queueMicrotask(() => cb(new Error("Last chunk length mismatch")));
    }
    if (!isLast && buf.length !== this.chunkLength) {
      return queueMicrotask(() => cb(new Error("Chunk length mismatch")));
    }
    const prev = this.chunks.get(index);
    if (prev) this.bytes -= prev.buf.length;
    this.chunks.set(index, { buf, lastAccess: Date.now() });
    this.bytes += buf.length;
    this._evictToFit(index);
    queueMicrotask(() => cb(null));
  }

  get(index, opts, cb = () => {}) {
    if (typeof opts === "function") return this.get(index, null, opts);
    if (this.closed) return queueMicrotask(() => cb(new Error("Chunk store closed")));
    const entry = this.chunks.get(index);
    if (!entry) {
      const err = new Error("Chunk not found");
      err.notFound = true;
      return queueMicrotask(() => cb(err));
    }
    entry.lastAccess = Date.now();
    let buf = entry.buf;
    const offset = (opts && opts.offset) || 0;
    const len = (opts && opts.length) || (buf.length - offset);
    if (offset !== 0 || len !== buf.length) buf = buf.slice(offset, offset + len);
    queueMicrotask(() => cb(null, buf));
  }

  _evictToFit(exclude) {
    if (this.bytes <= this.maxBytes) return;
    const protectedPieces = new Set(this.getProtected() || []);
    const candidates = [...this.chunks.entries()]
      .filter(([idx]) => idx !== exclude && !protectedPieces.has(idx))
      .sort((a, b) => a[1].lastAccess - b[1].lastAccess);
    for (const [idx, entry] of candidates) {
      if (this.bytes <= this.maxBytes) break;
      this.chunks.delete(idx);
      this.bytes -= entry.buf.length;
      try { this.onEvict(idx); } catch (_) {}
    }
  }

  evictUnprotected(exclude = null) {
    const protectedPieces = new Set(this.getProtected() || []);
    for (const [idx, entry] of [...this.chunks.entries()]) {
      if (idx === exclude || protectedPieces.has(idx)) continue;
      this.chunks.delete(idx);
      this.bytes -= entry.buf.length;
      try { this.onEvict(idx); } catch (_) {}
    }
  }

  close(cb = () => {}) {
    this.closed = true;
    this.chunks.clear();
    this.bytes = 0;
    queueMicrotask(() => cb(null));
  }

  destroy(cb = () => {}) { this.close(cb); }
}

module.exports = { BoundedChunkStore };
