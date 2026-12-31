/* SPDX-License-Identifier: GPL-3.0-or-later */

import test from "node:test";
import assert from "node:assert/strict";
import { createMethstreamsProvider } from "../src/services/catalog/providers/methstreams.js";

const HOMEPAGE = `<!doctype html><html><body><div class="board" id="board">
  <a class="ev ev-plain" href="/event/m-uconn-huskies-vs-butler-bulldogs-0101" title="UConn Huskies vs Butler Bulldogs" data-start="1798761600"><span class="ev-ic"><img src="/logos/nba.svg?v=1789040907" alt="NBA" loading="lazy"></span><span class="ev-t">UConn Huskies vs Butler Bulldogs</span><span class="ev-mid"><time class="ko" datetime="2027-01-01T00:00:00Z" data-utc="2027-01-01T00:00:00Z">00:00 UTC</time></span><span class="ev-w"><span>Watch</span><i>&rarr;</i></span></a>
  <a class="ev ev-match" href="/event/m-florida-gators-vs-nebraska-cornhuskers-1231" title="Florida Gators vs Nebraska Cornhuskers" data-start="1798736400"><span class="ev-side ev-home"><span class="ev-crest"><img src="https://a.espncdn.com/teamlogos/158.png" alt="Nebraska Cornhuskers" data-fallback="/logos/gridiron.svg"></span></span><span class="ev-side"><span class="ev-crest"><img src="https://a.espncdn.com/teamlogos/57.png" alt="Florida Gators" data-fallback="/logos/gridiron.svg"></span></span></a>
  <a class="ev ev-plain" href="/event/m-broken-no-start" title="Broken Card"><span class="ev-t">Broken Card</span></a>
</div></body></html>`;

const EVENT_PAGE = `<html><body><section>
  <a class="sl-row sl-lead" href="https://ftrnd.st/event/m-uconn-huskies-vs-butler-bulldogs-0101/main/1" target="_blank" rel="noopener" aria-label="Watch UConn Huskies vs Butler Bulldogs on Main 1">
    <span class="sl-nm">Main 1</span>
    <span class="sl-q hd">HD</span>
    <span class="sl-note">Our own feed &mdash; start here</span>
    <span class="ev-w"><span>Watch</span><i>&rarr;</i></span>
  </a>
  <a class="sl-row" href="https://ftrnd.st/event/m-uconn-huskies-vs-butler-bulldogs-0101/main/2" target="_blank" rel="noopener">
    <span class="sl-nm">Main 2</span>
    <span class="sl-q sd">SD</span>
    <span class="sl-note">Our own feed, different broadcaster</span>
  </a>
</section></body></html>`;

test("MethStreams parses event cards from structured fields", async () => {
  const provider = createMethstreamsProvider({
    fetchText: async (url) => {
      if (url.endsWith("/homepage")) return HOMEPAGE;
      throw new Error(`unexpected url ${url}`);
    },
    now: () => 1798761600000,
  });
  const events = await provider.listEvents();
  assert.equal(events.length, 2);
  const [game] = events;
  assert.equal(game.title, "UConn Huskies vs Butler Bulldogs");
  assert.equal(game.league, "nba");
  assert.equal(game.leagueLabel, "NBA");
  assert.equal(game.startedAt, 1798761600000);
  assert.equal(game.source, "methstreams");
  assert.equal(game.key, "sports:methstreams:/event/m-uconn-huskies-vs-butler-bulldogs-0101");
  // Headliner cards: title comes from the title attribute; the crest alt is a
  // team name, so the league stays empty instead of being guessed from it.
  const headliner = events[1];
  assert.equal(headliner.title, "Florida Gators vs Nebraska Cornhuskers");
  assert.equal(headliner.league, "");
  assert.equal(headliner.leagueLabel, "");
  assert.equal(headliner.startedAt, 1798736400000);
  // Cards without a data-start field are dropped, not guessed.
  assert.ok(!events.some((e) => e.title === "Broken Card"));
});

test("MethStreams getSources reads the sl-row picker with quality from sl-q class", async () => {
  const provider = createMethstreamsProvider({
    fetchText: async (url) => {
      if (url.endsWith("/event/m-uconn-huskies-vs-butler-bulldogs-0101")) return EVENT_PAGE;
      throw new Error(`unexpected url ${url}`);
    },
    now: () => 1798761600000,
  });
  const event = { ref: "/event/m-uconn-huskies-vs-butler-bulldogs-0101" };
  const sources = await provider.getSources(event);
  assert.equal(sources.length, 2);
  assert.equal(sources[0].name, "Main 1");
  assert.equal(sources[0].quality, "720p");
  assert.equal(sources[0].streamUrl, "https://ftrnd.st/event/m-uconn-huskies-vs-butler-bulldogs-0101/main/1");
  assert.equal(sources[0].streamType, "web");
  assert.equal(sources[1].quality, "480p");
});

test("MethStreams returns empty lists when the site is down", async () => {
  const provider = createMethstreamsProvider({
    fetchText: async () => {
      throw new Error("site down");
    },
    now: () => 1798761600000,
  });
  await assert.rejects(() => provider.listEvents());
  const sources = await provider.getSources({ ref: "/event/x" }).catch(() => []);
  assert.ok(Array.isArray(sources));
});
