/* SPDX-License-Identifier: GPL-3.0-or-later */

import test from "node:test";
import assert from "node:assert/strict";
import { createSportsAggregator } from "../src/services/catalog/sportsAggregation.js";

const NOW = 1798760000000;

function fakeProvider(id, events, sources = []) {
  return {
    id,
    async listEvents() {
      if (events instanceof Error) throw events;
      return events;
    },
    async getSources() {
      if (sources instanceof Error) throw sources;
      return sources;
    },
  };
}

function event(overrides = {}) {
  return {
    key: `sports:x:${overrides.title || "game"}`,
    kind: "sports",
    source: "x",
    ref: "1",
    title: "game",
    league: "nba",
    leagueLabel: "NBA",
    poster: null,
    startedAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

test("aggregator sorts live first, then newest kickoff first", async () => {
  const live = event({ title: "Live game", source: "a", startedAt: NOW - 30 * 60 * 1000 });
  const upcoming = event({ title: "Upcoming", source: "a", startedAt: NOW + 60 * 60 * 1000 });
  const finished = event({ title: "Finished", source: "b", startedAt: NOW - 5 * 60 * 60 * 1000 });
  const stale = event({ title: "Stale", source: "b", startedAt: NOW - 25 * 60 * 60 * 1000 });
  const agg = createSportsAggregator({
    providers: [fakeProvider("a", [live, upcoming]), fakeProvider("b", [finished, stale])],
    now: () => NOW,
  });
  const rows = await agg.listLiveAndRecent();
  assert.equal(rows.length, 3);
  assert.equal(rows[0].title, "Live game");
  assert.ok(rows[0].live);
  assert.equal(rows[1].title, "Upcoming");
  assert.ok(!rows[1].live);
  // A game finished 5h ago stays listed as recent, but not live.
  assert.equal(rows[2].title, "Finished");
  assert.ok(!rows[2].live);
  // Games older than the recent window age out entirely.
  assert.ok(!rows.some((r) => r.title === "Stale"));
});

test("aggregator deduplicates the same game across sites and keeps the live copy", async () => {
  const live = event({ title: "Ravens vs Bengals", source: "rushstreams", startedAt: NOW - 10 * 60 * 1000 });
  const stale = event({ title: "ravens vs bengals", source: "streameast", startedAt: NOW - 2 * 60 * 60 * 1000 });
  const agg = createSportsAggregator({
    providers: [fakeProvider("streameast", [stale]), fakeProvider("rushstreams", [live])],
    now: () => NOW,
  });
  const rows = await agg.listLiveAndRecent();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].source, "rushstreams");
});

test("aggregator survives one site being down without fabricating rows", async () => {
  const live = event({ title: "Live game", source: "a", startedAt: NOW - 30 * 60 * 1000 });
  const agg = createSportsAggregator({
    providers: [fakeProvider("a", [live]), fakeProvider("b", new Error("site down"))],
    now: () => NOW,
  });
  const rows = await agg.listLiveAndRecent();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].title, "Live game");
});

test("aggregator returns empty when every site is down — no stub entries", async () => {
  const agg = createSportsAggregator({
    providers: [fakeProvider("a", new Error("down")), fakeProvider("b", new Error("down"))],
    now: () => NOW,
  });
  const rows = await agg.listLiveAndRecent();
  assert.deepEqual(rows, []);
});

test("aggregator dispatches getSourcesForEvent to the owning provider by key", async () => {
  const src = [{ name: "Main 1", quality: "720p" }];
  const live = event({ title: "Live game", source: "rushstreams", startedAt: NOW - 30 * 60 * 1000 });
  const agg = createSportsAggregator({
    providers: [fakeProvider("rushstreams", [live], src), fakeProvider("streameast", [])],
    now: () => NOW,
  });
  const found = await agg.getSourcesForEvent(live.key);
  assert.ok(found);
  assert.equal(found.event.title, "Live game");
  assert.deepEqual(found.sources, src);

  const missing = await agg.getSourcesForEvent("sports:nope:1");
  assert.equal(missing, null);
});

test("aggregator getSourcesForEvent degrades to empty sources when the site fails", async () => {
  const live = event({ title: "Live game", source: "rushstreams", startedAt: NOW - 30 * 60 * 1000 });
  const agg = createSportsAggregator({
    providers: [fakeProvider("rushstreams", [live], new Error("site down"))],
    now: () => NOW,
  });
  const found = await agg.getSourcesForEvent(live.key);
  assert.ok(found);
  assert.deepEqual(found.sources, []);
});

test("aggregator enforces the limit", async () => {
  const many = Array.from({ length: 50 }, (_, i) =>
    event({ title: `game ${i}`, startedAt: NOW - i * 60 * 1000 }));
  const agg = createSportsAggregator({ providers: [fakeProvider("a", many)], now: () => NOW });
  const rows = await agg.listLiveAndRecent({ limit: 10 });
  assert.equal(rows.length, 10);
});
