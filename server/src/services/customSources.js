/* SPDX-License-Identifier: GPL-3.0-or-later */
import { Buffer } from "node:buffer";
import crypto from "node:crypto";

const customSources = new Map();

const MAX_CUSTOM_SOURCE_COUNT = 500;
const MAX_CUSTOM_SOURCE_BYTES = 12 * 1024 * 1024;
const MAX_CUSTOM_SOURCES_BYTES = 128 * 1024 * 1024;

function sourceBytes(source) {
  if (Number.isSafeInteger(source.storageBytes) && source.storageBytes >= 0) return source.storageBytes;
  const torrentBytes = Number(source.torrentBuffer?.byteLength || 0);
  const textBytes = [source.magnet, source.title, ...(source.webSeeds || [])]
    .reduce((total, value) => total + Buffer.byteLength(String(value || "")), 0);
  return torrentBytes + textBytes;
}

export function putCustomSource(source) {
  const record = {
    ...source,
    id: crypto.randomBytes(12).toString("hex"),
  };
  delete record.storageBytes;
  record.storageBytes = sourceBytes(record);
  if (record.storageBytes > MAX_CUSTOM_SOURCE_BYTES) {
    throw Object.assign(new Error("Custom torrent data is too large"), { status: 413 });
  }

  let totalBytes = 0;
  for (const entry of customSources.values()) totalBytes += sourceBytes(entry);
  while (customSources.size >= MAX_CUSTOM_SOURCE_COUNT || totalBytes + record.storageBytes > MAX_CUSTOM_SOURCES_BYTES) {
    let oldestId = null;
    let oldestSource = null;
    for (const [id, entry] of customSources) {
      if (!oldestSource || (entry.lastUsed || entry.createdAt) < (oldestSource.lastUsed || oldestSource.createdAt)) {
        oldestId = id;
        oldestSource = entry;
      }
    }
    if (!oldestSource) break;
    totalBytes -= sourceBytes(oldestSource);
    customSources.delete(oldestId);
  }
  if (totalBytes + record.storageBytes > MAX_CUSTOM_SOURCES_BYTES) {
    throw Object.assign(new Error("Custom torrent storage is full"), { status: 503 });
  }

  customSources.set(record.id, record);
  return record;
}

export default customSources;
