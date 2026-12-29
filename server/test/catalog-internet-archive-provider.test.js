/* SPDX-License-Identifier: GPL-3.0-or-later */

import test from "node:test";
import assert from "node:assert/strict";
import { createInternetArchiveProvider, acceptedLicense } from "../src/services/catalog/providers/internetArchive.js";

const torrentFixture = Buffer.from(
  "d4:infod6:lengthi1e4:name4:test12:piece lengthi16384e6:pieces20:12345678901234567890ee",
  "utf8",
);

test("Internet Archive provider returns magnets only for explicitly reusable works", async () => {
  const calls = [];
  const provider = createInternetArchiveProvider({
    fetchJson: async (url) => {
      calls.push(url);
      if (url.includes("advancedsearch.php")) {
        return { response: { docs: [{ identifier: "public-film", title: "Public Film", year: "1930" }] } };
      }
      return {
        metadata: {
          title: "Public Film",
          year: "1930",
          description: "A public-domain short film.",
          licenseurl: "https://creativecommons.org/publicdomain/zero/1.0/",
          subject: ["Short films", "Documentary"],
        },
        files: [{ name: "public-film_archive.torrent", size: "128" }],
      };
    },
    fetchTorrent: async (url) => {
      assert.match(url, /public-film_archive\.torrent$/);
      return torrentFixture;
    },
    magnetFromHash: (hash, title) => `magnet:?xt=urn:btih:${hash}&dn=${encodeURIComponent(title)}`,
    decodeEntities: (value) => String(value),
  });

  const [item] = await provider.archiveSearch("Public Film");
  assert.equal(item.title, "Public Film");
  assert.equal(item.year, 1930);
  assert.equal(item.magnets.length, 1);
  assert.match(item.magnets[0].magnet, /^magnet:\?xt=urn:btih:[a-f0-9]{40}/);
  assert.equal(item.magnets[0].label, "Internet Archive · CC0");
  assert.equal(item.magnets[0].licenseUrl, "https://creativecommons.org/publicdomain/zero/1.0/");
  assert.equal(calls.length, 2);
});

test("Internet Archive provider rejects unlicensed items before fetching torrent files", async () => {
  let torrentFetches = 0;
  const provider = createInternetArchiveProvider({
    fetchJson: async (url) => url.includes("advancedsearch.php")
      ? { response: { docs: [{ identifier: "restricted-film", title: "Restricted Film" }] } }
      : {
        metadata: { title: "Restricted Film", rights: "All Rights Reserved" },
        files: [{ name: "restricted-film_archive.torrent", size: "128" }],
      },
    fetchTorrent: async () => {
      torrentFetches += 1;
      return torrentFixture;
    },
    magnetFromHash: (hash) => `magnet:?xt=urn:btih:${hash}`,
  });

  assert.deepEqual(await provider.archiveSearch("Restricted Film"), []);
  assert.equal(torrentFetches, 0);
});

test("Internet Archive license allowlist accepts only public-domain and attribution licenses", () => {
  assert.equal(acceptedLicense({ licenseurl: "https://creativecommons.org/publicdomain/zero/1.0/" }).label, "CC0");
  assert.equal(acceptedLicense({ licenseurl: "https://creativecommons.org/licenses/by/4.0/" }).label, "CC BY");
  assert.equal(acceptedLicense({ licenseurl: "https://example.com/all-rights-reserved" }), null);
});
