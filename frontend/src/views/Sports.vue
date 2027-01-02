<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<template>
  <div class="sports-page">
    <div class="sports-inner">
      <div class="sports-head">
        <h1><i class="fa-solid fa-tower-broadcast" aria-hidden="true"></i> {{ t("sportsTitle") }}</h1>
        <p class="sports-sub">{{ t("sportsSub") }}</p>
      </div>

      <div class="center-status" v-if="loading">
        <div class="spinner"></div>
        <p>{{ t("homeLoading") }}</p>
      </div>
      <div class="center-status" v-else-if="loadError">
        <p class="home-error">{{ loadError }}</p>
        <button class="btn ghost" @click="load">{{ t("homeRetry") }}</button>
      </div>
      <div class="center-status" v-else-if="!liveItems.length && !otherItems.length">
        <p>{{ t("sportsEmpty") }}</p>
      </div>

      <template v-else>
        <!-- Player: opened when an event + source is picked -->
        <section v-if="playing" class="sports-player" ref="playerBox">
          <div class="sp-top">
            <button type="button" class="btn ghost sp-back" @click="closePlayer"><i class="fa-solid fa-arrow-left" aria-hidden="true"></i> {{ t("sportsBack") }}</button>
            <div class="sp-title">
              <strong>{{ playing.event.title }}</strong>
              <span v-if="playing.source.quality" class="sp-q">{{ playing.source.quality }}</span>
              <span class="sp-provider">{{ playing.source.name }}</span>
            </div>
            <a v-if="playing.source.streamType !== 'hls'" class="sp-open" :href="playing.source.streamUrl" target="_blank" rel="noopener noreferrer">{{ t("sportsOpenExternal") }} <i class="fa-solid fa-arrow-up-right-from-square" aria-hidden="true"></i></a>
          </div>
          <div class="sp-video">
            <video v-if="playing.source.streamType === 'hls'" ref="video" controls playsinline autoplay class="sp-el"></video>
            <iframe
              v-else
              :src="playing.source.streamUrl"
              class="sp-frame"
              referrerpolicy="no-referrer"
              sandbox="allow-scripts allow-same-origin allow-presentation"
              allowfullscreen
            ></iframe>
          </div>
          <p v-if="frameHint" class="sp-hint">{{ t("sportsFrameHint") }}</p>
        </section>

        <section v-if="choosing" class="sports-sources">
          <div class="ss-head">
            <h2>{{ choosing.title }}</h2>
            <button type="button" class="btn ghost ss-close" @click="choosing = null" aria-label="Close">×</button>
          </div>
          <p class="ss-league">{{ choosing.leagueLabel || choosing.league || "" }}</p>
          <div class="center-status" v-if="sourcesLoading"><div class="spinner"></div><p>{{ t("homeLoading") }}</p></div>
          <p class="ss-none" v-else-if="!sources.length">{{ t("sportsNoSources") }}</p>
          <div class="ss-list" v-else>
            <button
              v-for="(s, i) in sources" :key="i" type="button" class="ss-row"
              :class="{ hls: s.streamType === 'hls' }"
              @click="pickSource(s, choosing)"
            >
              <span class="ss-name">{{ s.name || s.providerId }}</span>
              <span class="ss-meta">
                <span v-if="s.quality" class="ss-q">{{ s.quality }}</span>
                <span class="ss-type">{{ s.streamType === "hls" ? "HLS" : "WEB" }}</span>
                <span v-if="s.hasAds === false" class="ss-ads ok"><i class="fa-solid fa-shield-halved" aria-hidden="true"></i> {{ t("sportsAdFree") }}</span>
                <span v-else class="ss-ads">{{ t("sportsHasAds") }}</span>
              </span>
            </button>
          </div>
        </section>

        <section v-if="liveItems.length">
          <h2 class="sec-title"><span class="live-dot" aria-hidden="true"></span> {{ t("sportsLive") }}</h2>
          <div class="ev-grid">
            <button v-for="ev in liveItems" :key="ev.key" type="button" class="ev-card live" @click="openEvent(ev)">
              <div class="ev-top">
                <span class="ev-league">{{ ev.leagueLabel || ev.league }}</span>
                <span class="ev-badge"><span class="live-dot" aria-hidden="true"></span> LIVE</span>
              </div>
              <div class="ev-title">{{ ev.title }}</div>
              <div class="ev-meta">
                <span v-if="ev.quality" class="ev-q">{{ ev.quality }}</span>
                <span class="ev-kick">{{ kickoffLabel(ev) }}</span>
              </div>
            </button>
          </div>
        </section>

        <section v-if="otherItems.length">
          <h2 class="sec-title">{{ t("sportsUpcoming") }}</h2>
          <div class="ev-grid">
            <button v-for="ev in otherItems" :key="ev.key" type="button" class="ev-card" @click="openEvent(ev)">
              <div class="ev-top">
                <span class="ev-league">{{ ev.leagueLabel || ev.league }}</span>
                <span v-if="!ev.live && !isUpcoming(ev)" class="ev-badge ended">{{ t("sportsEnded") }}</span>
                <span v-else class="ev-badge soon">{{ t("sportsSoon") }}</span>
              </div>
              <div class="ev-title">{{ ev.title }}</div>
              <div class="ev-meta"><span class="ev-kick">{{ kickoffLabel(ev) }}</span></div>
            </button>
          </div>
        </section>
      </template>
    </div>
  </div>
</template>

<script setup>
import { ref, computed, onMounted, onUnmounted, nextTick } from "vue";
import { t } from "../utils/i18n";
import { setPageMeta } from "../utils/meta";
import Hls from "hls.js";

const loading = ref(true);
const loadError = ref("");
const items = ref([]);
const choosing = ref(null);
const sources = ref([]);
const sourcesLoading = ref(false);
const playing = ref(null);
const frameHint = ref(false);
const video = ref(null);
const playerBox = ref(null);
let hls = null;
let refreshTimer = null;

const liveItems = computed(() => items.value.filter((x) => x.live));
const otherItems = computed(() => items.value.filter((x) => !x.live));

function isUpcoming(ev) {
  return ev.startedAt && ev.startedAt > Date.now();
}

function kickoffLabel(ev) {
  if (!ev.startedAt) return "";
  const d = new Date(ev.startedAt);
  if (ev.live) return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  if (isUpcoming(ev)) return d.toLocaleString([], { weekday: "short", hour: "2-digit", minute: "2-digit" });
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

async function load() {
  loading.value = items.value.length === 0;
  loadError.value = "";
  try {
    const r = await fetch("/api/catalog/sports?limit=60", { credentials: "include" });
    if (!r.ok) throw new Error("request failed");
    const data = await r.json();
    items.value = data.items || [];
  } catch (_) {
    loadError.value = t("sportsLoadError");
  } finally {
    loading.value = false;
  }
}

async function openEvent(ev) {
  choosing.value = ev;
  sources.value = [];
  sourcesLoading.value = true;
  try {
    const r = await fetch(`/api/catalog/sports/${encodeURIComponent(ev.key)}/sources`, { credentials: "include" });
    if (!r.ok) throw new Error("request failed");
    const data = await r.json();
    sources.value = data.sources || [];
  } catch (_) {
    sources.value = [];
  } finally {
    sourcesLoading.value = false;
  }
}

function destroyHls() {
  if (hls) { try { hls.destroy(); } catch (_) {} hls = null; }
}

function pickSource(source, event) {
  choosing.value = null;
  playing.value = { event: event || items.value[0] || {}, source };
  frameHint.value = source.streamType !== "hls";
  if (source.streamType === "hls") {
    nextTick(() => attachHls(source.streamUrl));
  }
  nextTick(() => playerBox.value?.scrollIntoView({ behavior: "smooth", block: "start" }));
}

function attachHls(url) {
  const el = video.value;
  if (!el) return;
  const proxiedUrl = `/api/sports/proxy?url=${encodeURIComponent(url)}`;
  destroyHls();
  if (el.canPlayType("application/vnd.apple.mpegurl")) {
    el.src = proxiedUrl;
    return;
  }
  if (!Hls.isSupported()) return;
  hls = new Hls({ liveDurationInfinity: true, backBufferLength: 30 });
  hls.loadSource(proxiedUrl);
  hls.attachMedia(el);
  hls.on(Hls.Events.ERROR, (_e, data) => {
    if (data && data.fatal) {
      destroyHls();
      el.src = "";
    }
  });
}

function closePlayer() {
  destroyHls();
  const el = video.value;
  if (el) { try { el.pause(); el.removeAttribute("src"); el.load(); } catch (_) {} }
  playing.value = null;
  frameHint.value = false;
}

onMounted(() => {
  setPageMeta({ title: "Sports", description: "Live and recent sports streams" });
  load();
  // Live rail data is cached 60s server-side; refresh at the same cadence.
  refreshTimer = setInterval(() => { if (!document.hidden && !playing.value) load(); }, 60000);
});

onUnmounted(() => {
  closePlayer();
  if (refreshTimer) { clearInterval(refreshTimer); refreshTimer = null; }
});
</script>

<style scoped>
.sports-page { min-height: 100vh; padding: 32px 0 64px; }
.sports-inner { max-width: 1200px; margin: 0 auto; padding: 0 22px; }
.sports-head h1 { font-size: 26px; font-weight: 800; letter-spacing: .4px; }
.sports-head h1 i { color: #ff4d5e; margin-right: 6px; }
.sports-sub { color: rgba(255,255,255,.55); margin: 4px 0 24px; font-size: 14px; }
.sec-title { display: flex; align-items: center; gap: 9px; font-size: 17px; font-weight: 700; margin: 30px 0 14px; }
.live-dot { width: 9px; height: 9px; border-radius: 50%; background: #ff4d5e; display: inline-block; animation: livepulse 1.4s ease-in-out infinite; }
@keyframes livepulse { 0%,100% { opacity: 1; box-shadow: 0 0 0 0 rgba(255,77,94,.5);} 50% { opacity: .6; box-shadow: 0 0 0 6px rgba(255,77,94,0);} }
.ev-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(250px, 1fr)); gap: 14px; }
.ev-card { text-align: left; background: rgba(255,255,255,.05); border: 1px solid rgba(255,255,255,.09); border-radius: 14px; padding: 14px 16px; cursor: pointer; color: #fff; font: inherit; transition: transform .16s, border-color .16s, background .16s; display: flex; flex-direction: column; gap: 8px; }
.ev-card:hover, .ev-card:focus-visible { transform: translateY(-2px); border-color: rgba(5,217,232,.55); background: rgba(5,217,232,.07); outline: none; }
.ev-card.live { border-color: rgba(255,77,94,.4); }
.ev-top { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
.ev-league { font-size: 11px; font-weight: 700; letter-spacing: .8px; text-transform: uppercase; color: rgba(5,217,232,.9); }
.ev-badge { font-size: 10px; font-weight: 800; letter-spacing: .6px; color: #ff4d5e; display: inline-flex; align-items: center; gap: 5px; }
.ev-badge.ended { color: rgba(255,255,255,.4); }
.ev-badge.soon { color: rgba(255,255,255,.65); }
.ev-title { font-size: 15px; font-weight: 700; line-height: 1.35; }
.ev-meta { display: flex; gap: 10px; align-items: center; font-size: 12px; color: rgba(255,255,255,.5); }
.ev-q { border: 1px solid rgba(255,255,255,.18); border-radius: 5px; padding: 1px 6px; font-size: 10px; font-weight: 700; color: rgba(255,255,255,.7); }

.sports-sources { background: rgba(10,16,22,.85); border: 1px solid rgba(255,255,255,.1); border-radius: 16px; padding: 18px 20px; margin: 18px 0; }
.ss-head { display: flex; justify-content: space-between; align-items: center; }
.ss-head h2 { font-size: 17px; }
.ss-close { background: none; border: none; color: rgba(255,255,255,.6); font-size: 22px; cursor: pointer; }
.ss-league { color: rgba(5,217,232,.85); font-size: 12px; text-transform: uppercase; letter-spacing: .8px; margin: 2px 0 12px; }
.ss-none { color: rgba(255,255,255,.5); }
.ss-list { display: flex; flex-direction: column; gap: 8px; }
.ss-row { display: flex; justify-content: space-between; align-items: center; gap: 10px; background: rgba(255,255,255,.05); border: 1px solid rgba(255,255,255,.1); border-radius: 10px; padding: 10px 14px; color: #fff; font: inherit; cursor: pointer; transition: border-color .15s, background .15s; }
.ss-row:hover, .ss-row:focus-visible { border-color: rgba(5,217,232,.55); background: rgba(5,217,232,.07); outline: none; }
.ss-row.hls { border-left: 3px solid rgba(5,217,232,.8); }
.ss-name { font-size: 14px; font-weight: 600; }
.ss-meta { display: flex; gap: 8px; align-items: center; font-size: 11px; color: rgba(255,255,255,.55); }
.ss-q { border: 1px solid rgba(255,255,255,.18); border-radius: 5px; padding: 1px 6px; font-weight: 700; }
.ss-ads.ok { color: #43d17c; }
.ss-ads { color: rgba(255,255,255,.45); }

.sports-player { background: #05080c; border: 1px solid rgba(255,255,255,.12); border-radius: 16px; overflow: hidden; margin: 6px 0 22px; }
.sp-top { display: flex; align-items: center; gap: 14px; padding: 12px 16px; border-bottom: 1px solid rgba(255,255,255,.08); }
.sp-back { font-size: 13px; }
.sp-title { flex: 1; display: flex; align-items: center; gap: 10px; min-width: 0; }
.sp-title strong { font-size: 15px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.sp-q { border: 1px solid rgba(255,255,255,.2); border-radius: 5px; padding: 1px 6px; font-size: 10px; font-weight: 800; }
.sp-provider { color: rgba(255,255,255,.5); font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.sp-open { color: rgba(5,217,232,.9); font-size: 12px; text-decoration: none; white-space: nowrap; }
.sp-video { background: #000; }
.sp-el { display: block; width: 100%; max-height: 70vh; }
.sp-frame { display: block; width: 100%; height: 70vh; border: 0; background: #000; }
.sp-hint { padding: 10px 16px; color: rgba(255,255,255,.55); font-size: 12px; }

@media (max-width: 640px) {
  .ev-grid { grid-template-columns: 1fr; }
  .sp-frame { height: 48vh; }
}
</style>
