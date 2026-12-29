/* SPDX-License-Identifier: GPL-3.0-or-later */

import test from "node:test";
import assert from "node:assert/strict";
import { createInternetArchiveProvider, acceptedLicense } from "../src/services/catalog/providers/internetArchive.js";

const torrentFixture = Buffer.from(
  "d4:infod6:lengthi1e4:name4:test12:piece lengthi16384e6:pieces20:12345678901234567890ee",
  "utf8",
);

function metadataFor(identifier, overrides = {}) {
  return {
    identifier,
    mediatype: "movies",
    title: "Public Film",
    year: "1930",
    description: "A public-domain short film.",
    licenseurl: "https://creativecommons.org/publicdomain/zero/1.0/",
    subject: ["Short films", "Documentary"],
    ...overrides,
  };
}

function searchResponse(docs) {
  return { response: { numFound: docs.length, docs } };
}

test("Internet Archive provider returns only exact-title licensed movie items", async () => {
  const calls = [];
  const torrentUrls = [];
  const provider = createInternetArchiveProvider({
    fetchJson: async (url) => {
      calls.push(url);
      if (url.includes("advancedsearch.php")) {
        return searchResponse([
          { identifier: "wrong-film", title: "The Public Film Archive", year: "1930", mediatype: "movies" },
          { identifier: "public-film", title: "Public Film", year: "1930", mediatype: "movies" },
        ]);
      }
      return {
        metadata: metadataFor("public-film", {
          "external-identifier": ["urn:imdb:tt1234567"],
        }),
        files: [
          { name: "unrelated.torrent", size: "999", source: "original" },
          { name: "public-film_archive.torrent", size: "128", source: "metadata" },
        ],
      };
    },
    fetchTorrent: async (url) => {
      torrentUrls.push(url);
      return torrentFixture;
    },
    magnetFromHash: (hash, title) => "magnet:?xt=urn:btih:" + hash + "&dn=" + encodeURIComponent(title),
    decodeEntities: (value) => String(value),
  });

  const [item] = await provider.archiveSearch("Public Film");
  assert.equal(item.title, "Public Film");
  assert.equal(item.year, 1930);
  assert.equal(item.imdbId, "tt1234567");
  assert.equal(item.magnets.length, 1);
  assert.match(item.magnets[0].magnet, /^magnet:\?xt=urn:btih:[a-f0-9]{40}/);
  assert.equal(item.magnets[0].label, "Internet Archive · CC0");
  assert.equal(item.magnets[0].licenseUrl, "https://creativecommons.org/publicdomain/zero/1.0/");
  assert.equal(item.magnets[0].size, 1, "size is the torrent payload size, not the .torrent file size");
  assert.equal(item.magnets[0].seeds, null);
  assert.equal(item.magnets[0].peers, null);
  assert.deepEqual(torrentUrls, ["https://archive.org/download/public-film/public-film_archive.torrent"]);
  assert.equal(calls.length, 2);

  const searchUrl = new URL(calls[0]);
  assert.equal(searchUrl.searchParams.get("q"), 'mediatype:movies AND title:"Public Film"');
  assert.equal(searchUrl.searchParams.get("rows"), "100");
  assert.deepEqual(searchUrl.searchParams.getAll("sort[]"), ["title asc", "identifier asc"]);
});

test("Internet Archive provider accepts exact title with a separately indexed year", async () => {
  const provider = createInternetArchiveProvider({
    fetchJson: async (url) => url.includes("advancedsearch.php")
      ? searchResponse([
        { identifier: "wrong-year", title: "A Trip To The Moon", year: "1959", mediatype: "movies" },
        { identifier: "right-year", title: "A Trip To The Moon", year: "1902", mediatype: "movies" },
      ])
      : {
        metadata: metadataFor("right-year", {
          title: "A Trip To The Moon (1902)",
          year: "1902",
        }),
        files: [{ name: "right-year_archive.torrent", size: "128", source: "metadata" }],
      },
    fetchTorrent: async () => torrentFixture,
    magnetFromHash: (hash) => "magnet:?xt=urn:btih:" + hash,
  });

  const items = await provider.archiveSearch("A Trip to the Moon (1902)");
  assert.equal(items.length, 1);
  assert.equal(items[0].sourceId, "right-year");
  assert.equal(items[0].year, 1902);
});

test("Internet Archive provider rejects metadata whose title differs from the search candidate", async () => {
  let torrentFetches = 0;
  const provider = createInternetArchiveProvider({
    fetchJson: async (url) => url.includes("advancedsearch.php")
      ? searchResponse([{ identifier: "spoofed-item", title: "Public Film", year: "1930", mediatype: "movies" }])
      : {
        metadata: metadataFor("spoofed-item", { title: "The Public Film Archive" }),
        files: [{ name: "spoofed-item_archive.torrent", size: "128", source: "metadata" }],
      },
    fetchTorrent: async () => {
      torrentFetches += 1;
      return torrentFixture;
    },
    magnetFromHash: (hash) => "magnet:?xt=urn:btih:" + hash,
  });

  assert.deepEqual(await provider.archiveSearch("Public Film"), []);
  assert.equal(torrentFetches, 0);
});

test("Internet Archive provider rejects unlicensed items before fetching torrent files", async () => {
  let torrentFetches = 0;
  const provider = createInternetArchiveProvider({
    fetchJson: async (url) => url.includes("advancedsearch.php")
      ? searchResponse([{ identifier: "restricted-film", title: "Restricted Film", year: "1930", mediatype: "movies" }])
      : {
        metadata: metadataFor("restricted-film", {
          title: "Restricted Film",
          rights: "All Rights Reserved",
          licenseurl: "",
        }),
        files: [{ name: "restricted-film_archive.torrent", size: "128", source: "metadata" }],
      },
    fetchTorrent: async () => {
      torrentFetches += 1;
      return torrentFixture;
    },
    magnetFromHash: (hash) => "magnet:?xt=urn:btih:" + hash,
  });

  assert.deepEqual(await provider.archiveSearch("Restricted Film"), []);
  assert.equal(torrentFetches, 0);
});

test("Internet Archive provider requires the canonical public Archive torrent file", async () => {
  let torrentFetches = 0;
  const provider = createInternetArchiveProvider({
    fetchJson: async (url) => url.includes("advancedsearch.php")
      ? searchResponse([{ identifier: "public-film", title: "Public Film", year: "1930", mediatype: "movies" }])
      : {
        metadata: metadataFor("public-film"),
        files: [
          { name: "public-film-user-upload.torrent", size: "128", source: "original" },
          { name: "public-film_archive.torrent", size: "128", source: "metadata", private: true },
        ],
      },
    fetchTorrent: async () => {
      torrentFetches += 1;
      return torrentFixture;
    },
    magnetFromHash: (hash) => "magnet:?xt=urn:btih:" + hash,
  });

  assert.deepEqual(await provider.archiveSearch("Public Film"), []);
  assert.equal(torrentFetches, 0);
});

test("Internet Archive provider rejects non-movie and obvious adult-labelled items", async () => {
  let metadataFetches = 0;
  const provider = createInternetArchiveProvider({
    fetchJson: async (url) => {
      if (url.includes("advancedsearch.php")) {
        return searchResponse([
          { identifier: "audio-item", title: "Public Film", year: "1930", mediatype: "audio" },
          { identifier: "adult-item", title: "Public Film", year: "1930", mediatype: "movies" },
        ]);
      }
      metadataFetches += 1;
      return {
        metadata: metadataFor("adult-item", { subject: ["Adult"] }),
        files: [{ name: "adult-item_archive.torrent", size: "128", source: "metadata" }],
      };
    },
    fetchTorrent: async () => torrentFixture,
    magnetFromHash: (hash) => "magnet:?xt=urn:btih:" + hash,
  });

  assert.deepEqual(await provider.archiveSearch("Public Film"), []);
  assert.equal(metadataFetches, 1);
});

test("Internet Archive license allowlist validates the Creative Commons host and rights", () => {
  assert.equal(acceptedLicense({ licenseurl: "https://creativecommons.org/publicdomain/zero/1.0/" }).label, "CC0");
  assert.equal(acceptedLicense({ licenseurl: "https://creativecommons.org/licenses/by/4.0/" }).label, "CC BY");
  assert.equal(acceptedLicense({ licenseurl: "http://creativecommons.org/licenses/by-sa/3.0/" }).label, "CC BY-SA");
  assert.equal(acceptedLicense({ rights: "Public Domain" }).label, "Public Domain");
  assert.equal(acceptedLicense({ licenseurl: "https://example.com/creativecommons.org/licenses/by/4.0/" }), null);
  assert.equal(acceptedLicense({
    licenseurl: "https://creativecommons.org/publicdomain/zero/1.0/",
    rights: "All Rights Reserved",
  }), null);
});
