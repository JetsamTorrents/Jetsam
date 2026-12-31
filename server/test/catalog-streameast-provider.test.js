/* SPDX-License-Identifier: GPL-3.0-or-later */

import test from "node:test";
import assert from "node:assert/strict";
import { createStreameastProvider } from "../src/services/catalog/providers/streameast.js";

const HOME = `<html><body><main>
  <section><h2>NBA</h2>
    <a class="g" href="/event/m-los-angeles-lakers-vs-new-orleans-pelicans-0101"><b class="s">NBA</b><span class="t">Los Angeles Lakers VS New Orleans Pelicans</span><time class="pill" datetime="2027-01-01T01:00:00Z" data-ts="1798765200">31 Dec 8:00 PM ET</time></a>
    <a class="g" href="/event/m-san-antonio-spurs-vs-charlotte-hornets-1231"><b class="s">NBA</b><span class="t">San Antonio Spurs VS Charlotte Hornets</span><time class="pill" datetime="2026-12-31T18:00:00Z" data-ts="1798734000">31 Dec 1:00 PM ET</time></a>
  </section>
  <section><h2>NCAAF</h2>
    <a class="g" href="/event/m-florida-gators-vs-nebraska-cornhuskers-1231"><b class="s">NCAAF</b><span class="t">Florida Gators VS Nebraska Cornhuskers</span><time class="pill" datetime="2026-12-31T19:00:00Z" data-ts="1798737600">31 Dec 2:00 PM ET</time></a>
  </section>
</main></body></html>`;

const EVENT_PAGE = `<html><body>
  <a class="watch" href="https://sportsupdates.xyz/event/m-san-antonio-spurs-vs-charlotte-hornets-1231" rel="nofollow">Watch</a>
</body></html>`;

const WATCH_LIVE = `<html><body><div id="streamPicker">
  <button class="sp-btn active" data-iframe="https://weembedsports.online/router.php?embed=https://streamer.st/embed/247-nba-1" onclick="switchStream(this)"> HD | Channel 1 </button>
  <button class="sp-btn" data-iframe="https://weembedsports.online/router.php?embed=https://streamer.st/embed/247-nba-2" onclick="switchStream(this)"> SD | Channel 2 </button>
</div></body></html>`;

const WATCH_PRE = `<html><body><div class="sugate" role="status">
  <div class="sugate-t">No Streams Available</div>
  <div class="sugate-s">Streams will be available closer to match time.</div>
</div></body></html>`;

test("StreamEast parses event cards with league from the b.s field", async () => {
  const provider = createStreameastProvider({
    fetchText: async (url) => {
      if (url === "https://streameast.ninja/") return HOME;
      throw new Error(`unexpected url ${url}`);
    },
    now: () => 1798765200000,
  });
  const events = await provider.listEvents();
  assert.equal(events.length, 3);
  const [game] = events;
  assert.equal(game.title, "Los Angeles Lakers VS New Orleans Pelicans");
  assert.equal(game.league, "nba");
  assert.equal(game.leagueLabel, "NBA");
  assert.equal(game.startedAt, 1798765200000);
  assert.equal(game.source, "streameast");
  assert.equal(events[2].league, "cfb");
});

test("StreamEast getSources follows the watch link and reads picker buttons", async () => {
  const provider = createStreameastProvider({
    fetchText: async (url) => {
      if (url === "https://streameast.ninja/event/m-san-antonio-spurs-vs-charlotte-hornets-1231") return EVENT_PAGE;
      if (url === "https://sportsupdates.xyz/event/m-san-antonio-spurs-vs-charlotte-hornets-1231") return WATCH_LIVE;
      throw new Error(`unexpected url ${url}`);
    },
    now: () => 1798740000000,
  });
  const sources = await provider.getSources({ ref: "/event/m-san-antonio-spurs-vs-charlotte-hornets-1231" });
  assert.equal(sources.length, 2);
  assert.equal(sources[0].name, "Channel 1");
  assert.equal(sources[0].quality, "720p");
  assert.equal(sources[0].streamUrl, "https://weembedsports.online/router.php?embed=https://streamer.st/embed/247-nba-1");
  assert.equal(sources[1].quality, "480p");
});

test("StreamEast falls back to the watch page itself pre-match", async () => {
  const provider = createStreameastProvider({
    fetchText: async (url) => {
      if (url === "https://streameast.ninja/event/m-san-antonio-spurs-vs-charlotte-hornets-1231") return EVENT_PAGE;
      if (url === "https://sportsupdates.xyz/event/m-san-antonio-spurs-vs-charlotte-hornets-1231") return WATCH_PRE;
      throw new Error(`unexpected url ${url}`);
    },
    now: () => 1798740000000,
  });
  const sources = await provider.getSources({ ref: "/event/m-san-antonio-spurs-vs-charlotte-hornets-1231" });
  assert.equal(sources.length, 1);
  assert.equal(sources[0].streamUrl, "https://sportsupdates.xyz/event/m-san-antonio-spurs-vs-charlotte-hornets-1231");
  assert.equal(sources[0].quality, "");
});
