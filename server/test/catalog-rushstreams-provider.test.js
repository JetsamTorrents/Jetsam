/* SPDX-License-Identifier: GPL-3.0-or-later */

import test from "node:test";
import assert from "node:assert/strict";
import { createRushstreamsProvider } from "../src/services/catalog/providers/rushstreams.js";

const HOME = `<html><body><div class="grid">
  <a class="card" href="/event/34366"><img class="card-thumb" src="https://static.ppvservices.st/assets/thumb/cagliari-thumbnail.jpg" alt="Cagliari vs Genoa live stream" loading="lazy"><div class="card-body"><div class="card-title">Cagliari vs Genoa</div><div class="card-meta"><span class="card-tag">Serie A</span><span class="card-time local-time" data-timestamp="1798889400"></span></div></div></a>
  <a class="card" href="/event/27493"><img class="card-thumb" src="https://static.ppvservices.st/assets/thumb/willow-thumbnail.jpg" alt="Willow live stream"><div class="card-body"><div class="card-title">Willow 24/7 channel</div><div class="card-meta"><span class="card-tag">Cricket</span><span class="card-time local-time" data-timestamp="-3600"></span></div></div></a>
  <a class="card" href="/event/99999"><div class="card-body"><div class="card-title">No Timestamp</div></div></a>
</div></body></html>`;

const EVENT_PAGE = `<html><body><div class="stream-picker" id="streamPicker">
  <button class="sp-btn active" data-iframe="https://weembedsports.online/router.php?embed=https://streamer.st/embed/247-willow" onclick="switchStream(this)"> HD | Willow </button>
  <button class="sp-btn" data-iframe="https://weembedsports.online/router.php?embed=https://streamer.st/embed/247-willow_540p" onclick="switchStream(this)"> SD | Willow </button>
  <button class="sp-btn" data-iframe="https://weembedsports.online/router.php?embed=https://streamer.st/embed/247-willow-2" onclick="switchStream(this)"> HD | Willow 2 </button>
</div></body></html>`;

const NOW = 1798760000000; // fixed clock for deterministic assertions

test("RushStreams parses cards with league tag and timestamps", async () => {
  const provider = createRushstreamsProvider({
    fetchText: async (url) => {
      if (url === "https://rushstreams.me/") return HOME;
      throw new Error(`unexpected url ${url}`);
    },
    now: () => NOW,
  });
  const events = await provider.listEvents();
  assert.equal(events.length, 2);

  const future = events[0];
  assert.equal(future.title, "Cagliari vs Genoa");
  assert.equal(future.league, "serie-a");
  assert.equal(future.leagueLabel, "Serie A");
  assert.equal(future.startedAt, 1798889400000);
  assert.equal(future.poster, "https://static.ppvservices.st/assets/thumb/cagliari-thumbnail.jpg");
  assert.equal(future.key, "sports:rushstreams:34366");

  // Negative data-timestamp means minutes since kickoff — the site's live signal.
  const live = events[1];
  assert.equal(live.title, "Willow 24/7 channel");
  assert.equal(live.startedAt, NOW - 3600 * 60 * 1000);
  assert.equal(live.league, "cricket");

  // Cards without a timestamp field are dropped, not guessed.
  assert.ok(!events.some((e) => e.title === "No Timestamp"));
});

test("RushStreams getSources reads the stream picker buttons", async () => {
  const provider = createRushstreamsProvider({
    fetchText: async (url) => {
      if (url === "https://rushstreams.me/event/27493") return EVENT_PAGE;
      throw new Error(`unexpected url ${url}`);
    },
    now: () => NOW,
  });
  const sources = await provider.getSources({ ref: "27493" });
  assert.equal(sources.length, 3);
  assert.equal(sources[0].name, "Willow");
  assert.equal(sources[0].quality, "720p");
  assert.equal(sources[0].streamUrl, "https://weembedsports.online/router.php?embed=https://streamer.st/embed/247-willow");
  assert.equal(sources[0].streamType, "web");
  assert.equal(sources[1].name, "Willow");
  assert.equal(sources[1].quality, "480p");
  assert.equal(sources[2].name, "Willow 2");
});

test("RushStreams listEvents rejects when the site is down", async () => {
  const provider = createRushstreamsProvider({
    fetchText: async () => {
      throw new Error("site down");
    },
    now: () => NOW,
  });
  await assert.rejects(() => provider.listEvents());
});
