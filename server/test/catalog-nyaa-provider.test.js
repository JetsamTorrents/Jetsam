/* SPDX-License-Identifier: GPL-3.0-or-later */
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createNyaaProvider } = require("../src/services/catalog/providers/nyaa");

test("Nyaa RSS provider builds magnets from info hashes", async () => {
  const calls = [];
  const provider = createNyaaProvider({
    fetchText: async (url) => {
      calls.push(url);
      return `<rss><channel><item>
        <title>One Piece &amp; Friends</title>
        <link>https://nyaa.si/download/1.torrent</link>
        <nyaa:infoHash>0123456789abcdef0123456789abcdef01234567</nyaa:infoHash>
        <nyaa:seeders>12</nyaa:seeders><nyaa:leechers>3</nyaa:leechers><nyaa:size>1.2 GiB</nyaa:size>
      </item></channel></rss>`;
    },
    decodeEntities: (value) => String(value).replace(/&amp;/g, "&"),
    magnetFromHash: (hash, title) => `magnet:?xt=urn:btih:${hash}&dn=${encodeURIComponent(title)}`,
    hashFromMagnet: (magnet) => (String(magnet).match(/btih:([a-z0-9]+)/i) || [])[1] || "",
    cleanNyaaQuery: (value) => String(value).trim(),
  });

  const [release] = await provider.nyaaSearch("One Piece");
  assert.equal(release.title, "One Piece & Friends");
  assert.equal(release.seeds, 12);
  assert.equal(release.peers, 3);
  assert.match(release.magnet, /^magnet:/);
  assert.equal(calls.length, 1);
});

test("Nyaa paged search parses HTML and deduplicates releases", async () => {
  const provider = createNyaaProvider({
    fetchText: async () => `<table><tr><td><a href="/view/1" title="Show - 01 [1080p]">Show</a></td>
      <td><a href="magnet:?xt=urn:btih:abcdef0123456789abcdef0123456789abcdef01">magnet</a></td>
      <td class="text-center">1.2 GiB</td><td class="text-center">date</td>
      <td class="text-center">9</td><td class="text-center">2</td></tr></table>`,
    decodeEntities: (value) => String(value),
    magnetFromHash: (hash) => `magnet:?xt=urn:btih:${hash}`,
    hashFromMagnet: (magnet) => (String(magnet).match(/btih:([a-z0-9]+)/i) || [])[1] || "",
    cleanNyaaQuery: (value) => String(value).trim(),
  });

  const results = await provider.nyaaSearchPaged("Show", 1);
  assert.equal(results.length, 1);
  assert.equal(results[0].title, "Show - 01 [1080p]");
  assert.equal(results[0].seeds, 9);
  assert.equal(results[0].peers, 2);
});
