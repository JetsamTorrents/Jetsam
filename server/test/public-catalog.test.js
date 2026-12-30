/* SPDX-License-Identifier: GPL-3.0-or-later */

import test from "node:test";
import assert from "node:assert/strict";
import { createPublicCatalogService } from "../src/services/publicCatalog.js";

const service = createPublicCatalogService({ db: {}, catalog: { sourceEntry: () => null } });

function movie(index, genres, rating) {
  return { publicId: `public-${index}`, key: `movie:${index}`, kind: "movie", title: `Movie ${index}`, genres, rating, year: 2020 + (index % 5) };
}

test("home discovery shelves are unique and exclude the trending strip", () => {
  const items = [
    ...Array.from({ length: 8 }, (_, i) => movie(i + 1, ["Action", "Adventure"], 8.2)),
    ...Array.from({ length: 8 }, (_, i) => movie(i + 9, ["Comedy", "Drama"], 6.4)),
    ...Array.from({ length: 8 }, (_, i) => movie(i + 17, ["Horror", "Thriller"], 6.8)),
    ...Array.from({ length: 8 }, (_, i) => movie(i + 25, ["Animation", "Fantasy"], 7.1)),
  ];
  const rows = service.buildHomeGenreRows(items, items.slice(0, 4));
  assert.equal(rows[0].title, "Top Rated");
  assert.equal(rows[1].title, "Recently Added");
  const ids = rows.flatMap((row) => row.items.map((item) => item.publicId));
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(ids.every((id) => !items.slice(0, 4).some((item) => item.publicId === id)));
  assert.ok(rows.some((row) => row.genre));
});

test("public item maps optional artwork and Rotten Tomatoes scores", () => {
  const item = service.publicItem({
    publicId: "public-example",
    kind: "movie",
    title: "Example",
    poster: "https://img.example/poster.jpg",
    backdrop: "https://img.example/backdrop.jpg",
    logo: "https://img.example/logo.png",
    banner: "https://img.example/banner.jpg",
    rtCriticsScore: 91,
    rtCriticsRating: "Certified Fresh",
    rtAudienceScore: 87,
    rtAudienceRating: "Upright",
    wikidataId: "Q123",
    wikidataUrl: "https://www.wikidata.org/wiki/Q123",
    wikipediaUrl: "https://en.wikipedia.org/wiki/Example",
    countries: ["United States"],
    directors: ["Example Director"],
    cast: ["Actor One", "Actor Two"],
  });
  assert.equal(item.logo, "/api/image?id=public-example&type=logo");
  assert.equal(item.banner, "/api/image?id=public-example&type=banner");
  assert.equal(item.rtCriticsScore, 91);
  assert.equal(item.rtAudienceScore, 87);
  assert.equal(item.wikidataId, "Q123");
  assert.equal(item.wikidataUrl, "https://www.wikidata.org/wiki/Q123");
  assert.equal(item.wikipediaUrl, "https://en.wikipedia.org/wiki/Example");
  assert.deepEqual(item.countries, ["United States"]);
  assert.deepEqual(item.directors, ["Example Director"]);
  assert.deepEqual(item.cast, ["Actor One", "Actor Two"]);
});
