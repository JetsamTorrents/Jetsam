<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<template>
  <div class="home">
    <!-- loading / error: centered -->
    <div class="center-status" v-if="loading">
      <div class="spinner"></div>
      <p>{{ t("homeLoading") }}</p>
    </div>
    <div class="center-status" v-else-if="loadError" role="alert">
      <p class="home-error">{{ loadError }}</p>
      <button class="btn ghost" @click="retry">{{ t("homeRetry") }}</button>
    </div>
    <div class="center-status" v-else-if="data && data.warming" role="status" aria-live="polite">
      <p>Jetsam is warming the catalogue. Saved titles will appear as the catalogue refresh finishes.</p>
      <button class="btn ghost" @click="retry">Check again</button>
    </div>

    <template v-else>
      <!-- featured hero banner (Netflix-style, pinned left) -->
      <section class="hero featured" v-if="featured" @mouseenter="pauseAuto" @mouseleave="resumeAuto" @touchstart.passive="onHeroTouchStart" @touchend.passive="onHeroTouchEnd" @touchcancel="cancelHeroTouch">
        <!-- All featured backdrops mount once and crossfade by opacity.
             Swapping a single keyed div every rotation aborted the
             previous backdrop's still-pending load (NS_BINDING_ABORTED
             in Firefox) whenever it was slow. -->
        <div v-for="(f, i) in featuredItems" :key="f.publicId" class="hero-banner" :class="{ active: i === featuredIndex }" :style="bannerStyle(f, i)"></div>
        <div class="hero-scrim"></div>
        <div class="hero-content" :key="featured.publicId">
          <span class="hero-badge">{{ t("homeNow") }}</span>
          <h1 class="hero-title-lg">{{ featured.title }}</h1>
          <p class="hero-meta">
            <span class="m-rate">★ {{ formatRating(featured.rating) || "NR" }}</span>
            <span v-if="featured.year" class="m-dot">·</span><span v-if="featured.year">{{ featured.year }}</span>
            <span v-if="featured.ageRating" class="m-dot">·</span><span v-if="featured.ageRating" class="age-badge">{{ featured.ageRating }}</span>
            <span class="m-dot" v-if="featured.genres?.length">·</span>
            <span v-if="featured.genres?.length">{{ featured.genres.slice(0, 3).join(" · ") }}</span>
          </p>
          <p class="hero-overview" v-if="featured.overview">{{ featured.overview }}</p>
          <div class="hero-btns">
            <router-link :to="watchPath(featured)" class="btn-play"><i class="fa-solid fa-play"></i> {{ t("homeWatch") }}</router-link>
            <router-link :to="itemPath(featured, false)" class="btn-info"><i class="fa-solid fa-circle-info"></i> {{ t("homeMore") }}</router-link>
          </div>
        </div>
        <div class="hero-dots" role="tablist" aria-label="Now streaming">
          <button
            v-for="(it, i) in featuredItems"
            :key="it.publicId"
            type="button"
            class="hero-dot"
            :class="{ active: i === featuredIndex }"
            :aria-label="`Show ${it.title}`"
            :title="it.title"
            @click="goSlide(i)"
          ></button>
        </div>
      </section>
      <section class="hero" v-else>
        <div class="hero-glow"></div>
        <div class="hero-content">
          <h1 class="hero-title">JETSAM</h1>
          <p class="hero-sub">Movies · Anime · TV</p>
        </div>
      </section>

      <!-- live sports strip: live games only, links to /sports -->
      <section class="rows sports-strip" v-if="sportsLive.length">
        <div class="row">
          <div class="row-head">
            <h2 class="row-title"><span class="live-dot" aria-hidden="true"></span> {{ t("homeSportsLive") }}</h2>
            <router-link to="/sports" class="row-more">{{ t("viewAll") }} <i class="fa-solid fa-arrow-right" aria-hidden="true"></i></router-link>
          </div>
          <div class="row-track">
            <router-link v-for="ev in sportsLive" :key="ev.key" to="/sports" class="sports-ev">
              <span class="sports-ev-league">{{ ev.leagueLabel || ev.league }}</span>
              <span class="sports-ev-title">{{ ev.title }}</span>
              <span class="sports-ev-meta"><span class="live-dot" aria-hidden="true"></span> LIVE<span v-if="ev.quality" class="sports-ev-q">{{ ev.quality }}</span></span>
            </router-link>
          </div>
        </div>
      </section>

      <!-- rows -->
      <section class="rows" v-if="rows.length">
        <div class="row" v-for="row in rows" :key="row.title" :id="row.anchor || row.title.toLowerCase()">
          <div class="row-head">
            <h2 class="row-title">{{ row.title }}</h2>
            <router-link v-if="row.more" :to="row.more" class="row-more">{{ t("viewAll") }} <i class="fa-solid fa-arrow-right" aria-hidden="true"></i></router-link>
            <div class="row-arrows">
              <button type="button" class="row-arrow" :aria-label="`Scroll ${row.title} left`" @click="scrollRow(row, -1)"><i class="fa-solid fa-chevron-left"></i></button>
              <button type="button" class="row-arrow" :aria-label="`Scroll ${row.title} right`" @click="scrollRow(row, 1)"><i class="fa-solid fa-chevron-right"></i></button>
            </div>
          </div>
          <div class="row-track">
            <div class="card" v-for="item in row.items" :key="`${item.publicId || item.title}:${item._suggestion ? item._suggestion.id : ''}`">
              <router-link :to="item._continue ? `/watch/${encodeURIComponent(item._resumeId)}/play` : itemPath(item, false)" class="card-link">
                <div class="card-poster" :style="posterStyle(item)">
                  <img
                    v-if="item.poster && !broken[item.publicId]"
                    loading="lazy" :src="item.poster"
                    :alt="item.title"
                   
                    @error="broken[item.publicId] = true"
                  />
                  <div class="card-fallback" v-else>{{ item.title }}</div>
                  <div class="card-scrim"></div>
                  <div class="card-badges">
                    <span class="card-genre">{{ item.kind.toUpperCase() }}</span>
                    <span v-if="isSpecialItem(item)" class="card-special">SPECIAL</span>
                    <span v-if="item.ageRating || item.kind === 'movie'" class="badge-sep" aria-hidden="true"> · </span>
                    <span v-if="item.ageRating || item.kind === 'movie'" class="card-age">{{ item.ageRating || "NR" }}</span>
                  </div>
                </div>
                <div class="card-info">
                  <div class="card-name">{{ item.title }}</div>
                  <div class="card-meta" v-if="item._suggestion">from {{ item._suggestion.fromUsername }}<span v-if="item._suggestion.note"> · “{{ item._suggestion.note }}”</span></div>
                  <div class="card-meta" v-else-if="item._continue">{{ item._epLabel || item.title }}<span v-if="item._progressPct != null"> · {{ item._progressPct }}%</span></div>
                  <div class="card-meta" v-else-if="metaLabel(item)">{{ metaLabel(item) }}</div>
                  <div v-if="item._progressPct != null" class="card-progress"><span :style="{ width: item._progressPct + '%' }"></span></div>
                  <div v-if="item._suggestion && !item._sugAccepted" class="card-sug-btns">
                    <button type="button" class="mini-btn" @click.prevent.stop="respondSuggestion(item, 'accept')">{{ t("acceptWord") }}</button>
                    <button type="button" class="mini-btn ghost" @click.prevent.stop="respondSuggestion(item, 'decline')">{{ t("declineWord") }}</button>
                  </div>
                </div>
              </router-link>
              <button v-if="showStar(item)" type="button" class="plan-star" :class="{ active: isPlanned(item) }" :aria-label="item.kind === 'anime' ? t('planToWatch') : t('watchLater')" @click.stop.prevent="togglePlan(item)">
                <i :class="isPlanned(item) ? 'fa-solid ' + saveIcon(item) : 'fa-regular ' + saveIcon(item)" aria-hidden="true"></i>
              </button>
              <button v-if="item._continue" type="button" class="card-remove" aria-label="Remove from Continue watching" @click.stop.prevent="removeHistory(item)">
                <i class="fa-solid fa-xmark" aria-hidden="true"></i>
              </button>
            </div>
            <router-link v-if="row.more" :to="row.more" class="more-card" :aria-label="`${t('viewAll')} ${row.title}`">
              <span class="more-card-circle"><i class="fa-solid fa-chevron-right" aria-hidden="true"></i></span>
              <span class="more-card-label">{{ t("viewAll") }}</span>
              <span class="more-card-sub">{{ row.title }}</span>
            </router-link>
          </div>
        </div>
      </section>
      <div class="center-status" v-else>
        <p>{{ t("homeNothing") }}</p>
      </div>
    </template>
  </div>
</template>
<script setup>
import { ref, reactive, computed, onMounted, onUnmounted, nextTick } from "vue";
import { formatRating, formatEpsShort, setPageMeta } from "../utils/meta";
import { t } from "../utils/i18n";
import { useAuth } from "../stores/auth";

const auth = useAuth();

const data = ref(null);
const loading = ref(true);
const loadError = ref("");
const broken = reactive({});
const featuredIndex = ref(0);
let heroTimer = null;
let warmRefreshTimer = null;
let heroTouchStart = null;

// Live sports rail (public endpoint; hidden when no live games).
const sportsLive = ref([]);

// Personal rails (signed-in only): plan-to-watch, continue watching,
// friend suggestions and recommendations.
const plannedIds = ref(new Set());
const watchlistItems = ref([]);
const historyItems = ref([]);
const suggestItems = ref([]);
const recoItems = ref([]);
function isSpecialItem(item) {
  return item && item.kind === "anime" && (item.format === "SPECIAL" || item.format === "OVA");
}
function showStar(item) {
  return !!(auth.user && item && item.publicId);
}
function saveIcon(item) {
  return item && item.kind === "anime" ? "fa-star" : "fa-bookmark";
}
function isPlanned(item) {
  return !!(item && plannedIds.value.has(item.publicId));
}
async function fetchJson(url, opts = {}) {
  const r = await fetch(url, { credentials: "include", cache: "no-store", ...opts });
  if (!r.ok) throw new Error("request failed");
  return r.json();
}
async function loadPersonal() {
  if (!auth.user) return;
  const [hist, watch, sugg, reco] = await Promise.allSettled([
    fetchJson("/api/history"),
    fetchJson("/api/watchlist"),
    fetchJson("/api/suggestions?box=inbox"),
    fetchJson("/api/recommendations"),
  ]);
  if (hist.status === "fulfilled") historyItems.value = hist.value.history || [];
  if (watch.status === "fulfilled") {
    watchlistItems.value = watch.value.items || [];
    plannedIds.value = new Set(watchlistItems.value.map((x) => x.item_key));
  }
  if (sugg.status === "fulfilled") suggestItems.value = (sugg.value.suggestions || []).filter((s) => s.status === "pending");
  if (reco.status === "fulfilled" && reco.value.personalised) recoItems.value = reco.value.items || [];
}
async function togglePlan(item) {
  if (!auth.user || !item?.publicId) return;
  const planned = plannedIds.value.has(item.publicId);
  try {
    if (planned) {
      await fetchJson(`/api/watchlist/${encodeURIComponent(item.publicId)}`, { method: "DELETE" });
      const next = new Set(plannedIds.value); next.delete(item.publicId); plannedIds.value = next;
      watchlistItems.value = watchlistItems.value.filter((x) => x.item_key !== item.publicId);
    } else {
      await fetchJson("/api/watchlist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ itemKey: item.publicId, kind: item.kind, title: item.title, poster: item.poster }),
      });
      const next = new Set(plannedIds.value); next.add(item.publicId); plannedIds.value = next;
      watchlistItems.value = [{ item_key: item.publicId, kind: item.kind, title: item.title, poster: item.poster }, ...watchlistItems.value];
    }
  } catch (_) {}
}
async function removeHistory(item) {
  const key = item._histKey || item.publicId;
  historyItems.value = historyItems.value.filter((h) => h.item_key !== key);
  try { await fetchJson(`/api/history/${encodeURIComponent(key)}`, { method: "DELETE" }); } catch (_) {}
}
async function respondSuggestion(item, action) {
  const id = item._suggestion && item._suggestion.id;
  if (!id) return;
  try {
    await fetchJson(`/api/suggestions/${id}/respond`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action }),
    });
  } catch (_) {}
  if (action === "decline") suggestItems.value = suggestItems.value.filter((s) => s.id !== id);
  else item._sugAccepted = true;
}
// "Now streaming" carousel: 5 popular picks per rail. Movies follow the
// upstream download-count order, anime follows AniList trending, and TV
// picks prefer higher-rated / deeper grouped shows. All artwork is proxied.
const featuredItems = computed(() => {
  if (!data.value) return [];
  const pick = (arr, n = 5) => (arr || []).filter((i) => i.publicId).slice(0, n);
  const tvSorted = [...(data.value.tv || [])].sort(
    (a, b) => ((Number(b.rating) || 0) - (Number(a.rating) || 0)) || ((Number(b.episodes) || 0) - (Number(a.episodes) || 0))
  );
  return [...pick(data.value.movies), ...pick(tvSorted), ...pick(data.value.anime)];
});
const featured = computed(() => featuredItems.value[featuredIndex.value] || featuredItems.value[0] || null);

function stopAuto() {
  if (heroTimer) { clearInterval(heroTimer); heroTimer = null; }
}
function startAuto() {
  stopAuto();
  heroTimer = setInterval(() => {
    if (document.hidden) return;
    if (featuredItems.value.length > 1) {
      featuredIndex.value = (featuredIndex.value + 1) % featuredItems.value.length;
    }
  }, 6000);
}
function goSlide(i) {
  featuredIndex.value = i;
  startAuto();
}
function onHeroTouchStart(event) {
  if (event.touches.length !== 1 || event.target.closest("a, button")) {
    heroTouchStart = null;
    return;
  }
  const touch = event.touches[0];
  heroTouchStart = { x: touch.clientX, y: touch.clientY };
}
function onHeroTouchEnd(event) {
  if (!heroTouchStart || !event.changedTouches.length) return;
  const start = heroTouchStart;
  heroTouchStart = null;
  const touch = event.changedTouches[0];
  const dx = touch.clientX - start.x;
  const dy = touch.clientY - start.y;
  if (Math.abs(dx) < 48 || Math.abs(dx) <= Math.abs(dy) * 1.2) return;
  const count = featuredItems.value.length;
  if (count < 2) return;
  goSlide((featuredIndex.value + (dx < 0 ? 1 : -1) + count) % count);
}
function cancelHeroTouch() { heroTouchStart = null; }
function pauseAuto() { stopAuto(); }
function resumeAuto() { startAuto(); }

const rows = computed(() => {
  if (!data.value) return [];
  const out = [];
  // Personal rails first (signed-in only): Plan to watch sits above
  // Continue watching, then suggestions and recommendations.
  if (auth.user && watchlistItems.value.length) {
    const plannedAnime = watchlistItems.value.filter((w) => w.kind === "anime");
    const watchLater = watchlistItems.value.filter((w) => w.kind !== "anime");
    if (plannedAnime.length) {
      out.push({
        title: t("planToWatch"), anchor: "plan",
        items: plannedAnime.map((w) => ({ publicId: w.item_key, kind: w.kind || "anime", title: w.title, poster: w.poster })),
      });
    }
    if (watchLater.length) {
      out.push({
        title: t("watchLater"), anchor: "watchlater",
        items: watchLater.map((w) => ({ publicId: w.item_key, kind: w.kind || "movie", title: w.title, poster: w.poster })),
      });
    }
  }
  if (auth.user && historyItems.value.length) {
    // Group episode rows under their show: one card per show (most recent
    // episode wins), card opens the show but playback resumes that episode.
    const byShow = new Map();
    for (const h of historyItems.value) {
      if (!(Number(h.progress) > 5 && (!Number(h.duration) || Number(h.progress) < Number(h.duration) - 20))) continue;
      const showId = h.showId || h.item_key;
      if (byShow.has(showId)) continue;
      byShow.set(showId, {
        publicId: showId,
        kind: h.kind || "movie",
        title: h.showTitle || h.title,
        poster: h.showPoster || h.poster,
        _continue: true,
        _histKey: h.item_key,
        _resumeId: h.item_key,
        _epLabel: h.epLabel || null,
        _progressPct: Number(h.duration) > 0 ? Math.min(100, Math.round((Number(h.progress) / Number(h.duration)) * 100)) : null,
      });
    }
    const cont = [...byShow.values()];
    if (cont.length) out.push({ title: t("continueWatching"), anchor: "continue", items: cont });
  }
  if (auth.user && suggestItems.value.length) {
    out.push({
      title: t("suggestionsForYou"), anchor: "suggestions",
      items: suggestItems.value.map((s) => ({ publicId: s.itemKey, kind: s.kind || "movie", title: s.title, poster: s.poster, _suggestion: s, _sugAccepted: false })),
    });
  }
  if (auth.user && recoItems.value.length) {
    out.push({ title: t("recommendedForYou"), anchor: "recommended", items: recoItems.value });
  }
  const movies = data.value.movies || [];
  if (movies.length) {
    out.push({ title: t("homeTrending"), anchor: "movies", more: "/browse/movie", items: movies.slice(0, 16) });
  }
  if (data.value.tv?.length) out.push({ title: t("navTv"), anchor: "tv", more: "/browse/tv", items: data.value.tv });
  if (data.value.anime?.length) out.push({ title: t("navAnime"), anchor: "anime", more: "/browse/anime", items: data.value.anime });
  // Discovery rails are assigned unique titles by the API; a movie appears
  // in Trending, Top Rated, Recently Added, or one genre shelf, never several.
  const seenGenreRails = new Set();
  for (const rail of Array.isArray(data.value.genreRows) ? data.value.genreRows : []) {
    const seenItems = new Set();
    const items = (rail.items || []).filter((item) => {
      if (!item?.publicId || seenItems.has(item.publicId)) return false;
      seenItems.add(item.publicId);
      return true;
    });
    const title = rail.title || rail.genre;
    const signature = items.map((item) => item.publicId).join("|");
    if (!title || items.length < 4 || !signature || seenGenreRails.has(signature)) continue;
    seenGenreRails.add(signature);
    const anchor = String(title).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    out.push({
      title,
      anchor,
      more: rail.more || (rail.genre ? `/browse/movie?genre=${encodeURIComponent(rail.genre)}` : "/browse/movie"),
      items,
    });
  }
  return out;
});

function itemPath(item, play = false) {
  const id = item?.publicId || "";
  if (!id) return "#";
  // Grouped TV shows go to the season/episode index, never straight to a
  // raw release. Movies/anime/episodes go to detail or the /play player.
  if (item.episodeList && item.episodeList.length) return `/show/${encodeURIComponent(id)}`;
  return `/watch/${encodeURIComponent(id)}${play ? "/play" : ""}`;
}
function watchPath(item) {
  return itemPath(item, true);
}
function scrollRow(row, dir) {
  const id = row.anchor || row.title.toLowerCase();
  const track = document.querySelector(`#${CSS.escape(id)} .row-track`);
  if (track) track.scrollBy({ left: dir * track.clientWidth * 0.85, behavior: "smooth" });
}

function metaLabel(item) {
  const bits = [];
  if (item.year) bits.push(item.year);
  bits.push("★ " + (formatRating(item.rating) || "NR"));
  if (item.seasonsCount > 1) bits.push(`${item.seasonsCount} ${t("seasonsWord")}`);
  if (item.episodes) bits.push(formatEpsShort(item.episodes));
  else if (item.format) bits.push(item.format);
  return bits.join(" · ");
}

// deterministic dark gradient so a missing/broken poster still looks intentional
const PALETTES = [
  ["#0f0c29", "#302b63"], ["#141e30", "#243b55"], ["#000428", "#004e92"],
  ["#232526", "#414345"], ["#0f2027", "#2c5364"], ["#41295a", "#2f0743"],
  ["#1a2a6c", "#b21f1f"], ["#355c7d", "#6c5b7b"],
];
function paletteFor(key) {
  let h = 0;
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0;
  return PALETTES[h % PALETTES.length];
}
// Only the active backdrop and its neighbours get a background URL, so
// at most three images are ever in flight and a rotating slide is already
// loaded by the time it fades in (no aborted loads on rotation).
function bannerStyle(f, i) {
  const n = featuredItems.value.length;
  const near = n && (i === featuredIndex.value || i === (featuredIndex.value + 1) % n || i === (featuredIndex.value - 1 + n) % n);
  const url = f.backdrop || f.banner || f.poster;
  return near && url ? { backgroundImage: `url(${url})` } : {};
}
function posterStyle(item) {
  if (item.poster && !broken[item.publicId]) return {};
  const [a, b] = paletteFor(item.publicId || item.title || "");
  return { background: `linear-gradient(135deg, ${a}, ${b})` };
}

async function load(background = false) {
  if (warmRefreshTimer) {
    clearTimeout(warmRefreshTimer);
    warmRefreshTimer = null;
  }
  if (!background) loading.value = true;
  loadError.value = "";
  // Auth resolves in parallel; the catalogue (and first paint) never waits on it.
  const meP = auth.fetchMe().catch(() => {});
  const controller = new AbortController();
  const deadline = setTimeout(() => controller.abort(), 25000);
  try {
    const r = await fetch("/api/catalog/home", {
      credentials: "include",
      cache: "no-store",
      signal: controller.signal,
    });
    const contentType = r.headers.get("content-type") || "";
    const body = await r.text();
    let j;
    try {
      j = JSON.parse(body);
    } catch (_) {
      throw new Error("The catalogue endpoint returned an invalid response. Please retry.");
    }
    if (!contentType.toLowerCase().includes("application/json")) {
      throw new Error("The catalogue endpoint did not return JSON. Please retry.");
    }
    if (!r.ok && !j.warming) throw new Error(j.error || "catalog unavailable");

    data.value = j;
    if (j.warming) {
      warmRefreshTimer = setTimeout(() => {
        warmRefreshTimer = null;
        load(true);
      }, 5000);
      return;
    }

    featuredIndex.value = 0;
    startAuto();
    meP.then(() => loadPersonal());
  } catch (e) {
    loadError.value = e.name === "AbortError"
      ? "The catalogue took too long to respond. Please retry."
      : (e.message || "Failed to load catalog");
  } finally {
    clearTimeout(deadline);
    if (!background) loading.value = false;
  }
  await nextTick();
  observeRows();
}
function retry() { load(); }

let rowObserver = null;
function observeRows() {
  if (!("IntersectionObserver" in window)) return;
  document.documentElement.classList.add("reveal-on");
  if (rowObserver) rowObserver.disconnect();
  rowObserver = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (e.isIntersecting) {
        e.target.classList.add("in-view");
        rowObserver.unobserve(e.target);
      }
    }
  }, { threshold: 0.05, rootMargin: "0px 0px -40px 0px" });
  document.querySelectorAll(".row").forEach((r) => rowObserver.observe(r));
  // Failsafe: never leave rows invisible if the observer misses a fast jump.
  setTimeout(() => {
    document.querySelectorAll(".row:not(.in-view)").forEach((r) => r.classList.add("in-view"));
  }, 5000);
}

async function loadSportsLive() {
  try {
    const r = await fetch("/api/catalog/sports?limit=20", { credentials: "include" });
    if (!r.ok) return;
    const d = await r.json();
    sportsLive.value = (d.items || []).filter((x) => x.live).slice(0, 10);
  } catch (_) {}
}

onMounted(() => {
  loadSportsLive();
  // Returning home must restore the homepage title/meta, not keep the last
  // movie/show page's title and Open Graph tags.
  setPageMeta({
    title: "Jetsam: Movies, TV and Anime Index",
    description: "An index of movies, TV shows and anime from public BitTorrent networks. Metadata, episode guides and peer-assembled playback.",
    url: `${window.location.origin}/`,
  });
  load();
});
onUnmounted(() => {
  if (warmRefreshTimer) clearTimeout(warmRefreshTimer);
  stopAuto();
  if (rowObserver) rowObserver.disconnect();
  document.documentElement.classList.remove("reveal-on");
});
</script>
<style scoped>
.hero.featured { touch-action: pan-y; }
.home-error { color: #ff5a7a; }
.hero-rate { color: #ffd24a; font-weight: 700; }
.row-more { margin-left: auto; display: inline-flex; align-items: center; gap: 7px; font-size: 13px; font-weight: 700; color: rgba(255,255,255,0.7); text-decoration: none; padding: 8px 4px; margin-bottom: 14px; white-space: nowrap; }
.row-more:hover { color: #05d9e8; }
.more-card { min-width: 180px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px; aspect-ratio: 2/3; border-radius: 12px; border: 1px dashed rgba(255,255,255,0.25); background: rgba(255,255,255,0.04); color: #fff; text-decoration: none; transition: border-color .2s, background .2s; }
.more-card:hover { border-color: #05d9e8; background: rgba(5,217,232,0.08); }
.more-card-circle { width: 52px; height: 52px; border-radius: 999px; border: 1px solid rgba(255,255,255,0.35); display: flex; align-items: center; justify-content: center; font-size: 18px; }
.more-card-label { font-weight: 800; font-size: 15px; }
.more-card-sub { font-size: 12px; color: rgba(255,255,255,0.55); }
@media (max-width: 900px) { .more-card { min-width: 128px; } }
@media (max-width: 520px) { .more-card { min-width: 118px; } }
.card { position: relative; }
.plan-star { position: absolute; top: 8px; right: 8px; z-index: 4; width: 34px; height: 34px; border-radius: 999px; border: 1px solid rgba(255,255,255,0.25); background: rgba(0,0,0,0.55); color: #fff; font-size: 15px; cursor: pointer; display: flex; align-items: center; justify-content: center; }
.plan-star:hover { border-color: #ffd24a; color: #ffd24a; }
.plan-star.active { color: #ffd24a; border-color: #ffd24a; background: rgba(255,210,74,0.18); animation: starPop .3s ease both; }
@keyframes starPop { from { transform: scale(1.25); } to { transform: scale(1); } }
.card-remove { position: absolute; top: 8px; left: 8px; z-index: 4; width: 30px; height: 30px; border-radius: 999px; border: 1px solid rgba(255,255,255,0.25); background: rgba(0,0,0,0.55); color: #fff; font-size: 13px; cursor: pointer; display: flex; align-items: center; justify-content: center; }
.card-remove:hover { border-color: #ff5a7a; color: #ff5a7a; }
.card-progress { height: 5px; border-radius: 999px; background: rgba(255,255,255,0.18); overflow: hidden; margin-top: 8px; }
.card-progress span { display: block; height: 100%; background: linear-gradient(90deg, #ff2a6e, #05d9e8); border-radius: 999px; }
.card-sug-btns { display: flex; gap: 8px; margin-top: 8px; }
.mini-btn { background: #fff; color: #000; border: none; border-radius: 999px; padding: 6px 14px; font: inherit; font-size: 12px; font-weight: 800; cursor: pointer; }
.mini-btn.ghost { background: rgba(255,255,255,0.1); color: #fff; border: 1px solid rgba(255,255,255,0.25); }

/* Live sports strip */
.sports-strip { margin-top: 18px; }
.sports-strip .live-dot { width: 8px; height: 8px; border-radius: 50%; background: #ff4d5e; display: inline-block; margin-right: 7px; animation: livepulse 1.4s ease-in-out infinite; }
@keyframes livepulse { 0%,100% { opacity: 1; box-shadow: 0 0 0 0 rgba(255,77,94,.5);} 50% { opacity: .6; box-shadow: 0 0 0 6px rgba(255,77,94,0);} }
.sports-strip .row-title { display: flex; align-items: center; }
.sports-ev { display: flex; flex-direction: column; gap: 6px; justify-content: center; min-width: 220px; max-width: 280px; padding: 14px 16px; border-radius: 12px; border: 1px solid rgba(255,77,94,.35); background: rgba(255,77,94,.06); text-decoration: none; color: #fff; transition: transform .15s, border-color .15s; }
.sports-ev:hover, .sports-ev:focus-visible { transform: translateY(-2px); border-color: rgba(255,77,94,.7); outline: none; }
.sports-ev-league { font-size: 10px; font-weight: 800; letter-spacing: .8px; text-transform: uppercase; color: rgba(5,217,232,.9); }
.sports-ev-title { font-size: 14px; font-weight: 700; line-height: 1.3; }
.sports-ev-meta { display: flex; align-items: center; gap: 8px; font-size: 11px; font-weight: 800; color: #ff4d5e; }
.sports-ev-q { border: 1px solid rgba(255,255,255,.25); border-radius: 4px; padding: 0 5px; font-size: 10px; color: rgba(255,255,255,.75); }

</style>
