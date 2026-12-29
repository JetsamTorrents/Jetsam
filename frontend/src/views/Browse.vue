<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<template>
  <div class="browse-page">
    <div class="browse-inner">
      <div class="browse-head">
        <h1>{{ title }}</h1>
        <router-link to="/" class="browse-back"><i class="fa-solid fa-arrow-left" aria-hidden="true"></i> Jetsam</router-link>
      </div>

      <div class="browse-filters" aria-label="Catalogue filters">
        <label>
          <span>Genre</span>
          <select v-model="genre" @change="reset">
            <option value="">All genres</option>
            <option v-for="value in genres" :key="value" :value="value">{{ value }}</option>
          </select>
        </label>
        <label>
          <span>Decade</span>
          <select v-model="decade" @change="reset">
            <option value="">Any decade</option>
            <option value="2020">2020s</option>
            <option value="2010">2010s</option>
            <option value="2000">2000s</option>
            <option value="1990">1990s</option>
            <option value="1980">1980s</option>
            <option value="1970">1970s</option>
            <option value="1960">1960s</option>
            <option value="1950">1950s</option>
            <option value="1940">1940s</option>
            <option value="1930">1930s</option>
            <option value="1920">1920s</option>
          </select>
        </label>
        <label>
          <span>Minimum rating</span>
          <select v-model="minRating" @change="reset">
            <option value="0">Any rating</option>
            <option value="6">6.0+</option>
            <option value="7">7.0+</option>
            <option value="8">8.0+</option>
          </select>
        </label>
        <label>
          <span>Sort</span>
          <select v-model="sort" @change="reset">
            <option value="updated">Recently updated</option>
            <option value="year">Release year</option>
            <option value="rating">Top rated</option>
            <option value="title">A-Z</option>
          </select>
        </label>
      </div>

      <div class="center-status" v-if="loading && !items.length">
        <div class="spinner"></div>
        <p>{{ t("homeLoading") }}</p>
      </div>
      <div class="center-status" v-else-if="error && !items.length">
        <p class="browse-error">{{ error }}</p>
        <button class="btn-ghost" @click="loadMore(true)">{{ t("homeRetry") }}</button>
      </div>
      <template v-else>
        <div class="browse-grid">
          <div class="card" v-for="item in items" :key="item.publicId || item.title">
            <router-link :to="itemPath(item)" class="card-link">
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
                  <span class="card-genre">{{ (item.kind || kind).toUpperCase() }}</span>
                  <span v-if="isSpecialItem(item)" class="card-special">SPECIAL</span>
                </div>
              </div>
              <div class="card-info">
                <div class="card-name">{{ item.title }}</div>
                <div class="card-meta" v-if="metaLabel(item)">{{ metaLabel(item) }}</div>
              </div>
            </router-link>
          </div>
        </div>

        <div ref="sentinel" class="browse-sentinel" aria-hidden="true"></div>
        <div class="browse-status">
          <div class="spinner" v-if="loading"></div>
          <p v-else-if="error" class="browse-error">{{ error }}</p>
          <button v-if="error" class="btn-ghost" @click="loadMore(true)">{{ t("browseRetry") }}</button>
          <p v-else-if="!hasMore && items.length" class="browse-end">{{ t("browseEnd") }}</p>
        </div>
      </template>
    </div>
  </div>
</template>

<script setup>
import { ref, reactive, computed, onMounted, onUnmounted, watch } from "vue";
import { useRoute } from "vue-router";
import { formatRating, formatEpsShort, setPageMeta } from "../utils/meta";
import { t } from "../utils/i18n";

const route = useRoute();
const items = ref([]);
const loading = ref(true);
const error = ref("");
const hasMore = ref(true);
const page = ref(0);
const broken = reactive({});
const sentinel = ref(null);
let observer = null;
let requestGeneration = 0;
let activeController = null;

const kind = computed(() => {
  const k = String(route.params.kind || "movie").toLowerCase();
  return k === "movies" ? "movie" : k === "tv" || k === "anime" ? k : "movie";
});
const title = computed(() =>
  kind.value === "tv" ? t("navTv") : kind.value === "anime" ? t("navAnime") : t("navMovies")
);
const genres = ["Action", "Adventure", "Animation", "Comedy", "Crime", "Documentary", "Drama", "Family", "Fantasy", "Horror", "Mystery", "Romance", "Sci-Fi", "Thriller", "War", "Western"];
const genre = ref(String(route.query.genre || ""));
const decade = ref(String(route.query.decade || ""));
const allowedSorts = ["updated", "year", "rating", "title"];
const sort = ref(allowedSorts.includes(String(route.query.sort || "")) ? String(route.query.sort) : "updated");
const allowedRatings = ["0", "6", "7", "8"];
const minRating = ref(allowedRatings.includes(String(route.query.rating || "")) ? String(route.query.rating) : "0");

function itemPath(item) {
  const id = item?.publicId || "";
  if (!id) return "#";
  if (item.episodeList && item.episodeList.length) return `/show/${encodeURIComponent(id)}`;
  return `/watch/${encodeURIComponent(id)}`;
}
function isSpecialItem(item) {
  return item && item.kind === "anime" && (item.format === "SPECIAL" || item.format === "OVA");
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
const PALETTES = [
  ["#0f0c29", "#302b63"], ["#141e30", "#243b55"], ["#000428", "#004e92"],
  ["#232526", "#414345"], ["#0f2027", "#2c5364"], ["#41295a", "#2f0743"],
  ["#1a2a6c", "#b21f1f"], ["#355c7d", "#6c5b7b"],
];
function paletteFor(key) {
  let h = 0;
  for (let i = 0; i < (key || "").length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0;
  return PALETTES[h % PALETTES.length];
}
function posterStyle(item) {
  if (item.poster && !broken[item.publicId]) return {};
  const [a, b] = paletteFor(item.publicId || item.title || "");
  return { background: `linear-gradient(135deg, ${a}, ${b})` };
}

async function loadMore(force = false) {
  if (loading.value && !force) return;
  if (!hasMore.value) return;
  loading.value = true;
  error.value = "";
  const next = page.value + 1;
  const generation = requestGeneration;
  const controller = new AbortController();
  activeController = controller;
  const timeout = setTimeout(() => controller.abort(), 20000);
  try {
    const params = new URLSearchParams({
      kind: kind.value,
      page: String(next),
      limit: "48",
      sort: sort.value,
    });
    if (genre.value) params.set("genre", genre.value);
    if (decade.value) params.set("decade", decade.value);
    if (minRating.value !== "0") params.set("rating", minRating.value);
    const r = await fetch(`/api/catalog/browse?${params.toString()}`, {
      credentials: "include",
      cache: "no-store",
      signal: controller.signal,
    });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error || "catalog error");
    if (generation !== requestGeneration) return;
    const seen = new Set(items.value.map((i) => i.publicId));
    for (const it of j.items || []) {
      if (it.publicId && !seen.has(it.publicId)) { seen.add(it.publicId); items.value.push(it); }
    }
    page.value = next;
    // Trust the server's raw-page flag. Kids Mode and suppression can remove
    // entries, so a visible page may contain fewer than 48 while more pages
    // still exist.
    hasMore.value = !!j.hasMore;
  } catch (e) {
    if (generation === requestGeneration) {
      error.value = e.name === "AbortError"
        ? "The catalogue request timed out. Please retry."
        : (e.message || "Failed to load");
    }
  } finally {
    clearTimeout(timeout);
    if (generation === requestGeneration) {
      if (activeController === controller) activeController = null;
      loading.value = false;
    }
  }
}

function observeSentinel() {
  if (!("IntersectionObserver" in window)) return;
  if (observer) observer.disconnect();
  observer = new IntersectionObserver((entries) => {
    if (entries.some((e) => e.isIntersecting)) loadMore();
  }, { rootMargin: "600px 0px" });
  if (sentinel.value) observer.observe(sentinel.value);
}

function reset() {
  requestGeneration += 1;
  if (activeController) activeController.abort();
  activeController = null;
  items.value = [];
  page.value = 0;
  hasMore.value = true;
  error.value = "";
  loading.value = true;
  const selected = [genre.value, decade.value ? `${decade.value}s` : "", minRating.value !== "0" ? `${minRating.value}.0+` : ""].filter(Boolean);
  setPageMeta({
    title: selected.length ? `${selected.join(" ")} ${title.value}` : title.value,
    description: `Browse ${selected.join(" ") || "all"} ${title.value.toLowerCase()} on Jetsam, sorted by ${sort.value}.`,
    url: window.location.href,
    robots: "noindex,follow",
  });
  const generation = requestGeneration;
  loadMore(true).then(() => { if (generation === requestGeneration) observeSentinel(); });
}

watch(
  () => [route.params.kind, route.query.genre, route.query.decade, route.query.sort, route.query.rating],
  ([, nextGenre, nextDecade, nextSort, nextRating], previous) => {
    if (!previous) return;
    genre.value = String(nextGenre || "");
    decade.value = String(nextDecade || "");
    sort.value = allowedSorts.includes(String(nextSort || "")) ? String(nextSort) : "updated";
    minRating.value = allowedRatings.includes(String(nextRating || "")) ? String(nextRating) : "0";
    reset();
  }
);
onMounted(reset);
onUnmounted(() => { if (observer) observer.disconnect(); });
</script>

<style scoped>
.browse-page { min-height: 100vh; background: #000; padding: 40px 0 80px; }
.browse-inner { max-width: 1180px; margin: 0 auto; padding: 0 24px; }
.browse-head { display: flex; align-items: center; justify-content: space-between; gap: 16px; margin-bottom: 28px; }
.browse-head h1 { font-size: clamp(26px, 4vw, 40px); font-weight: 900; margin: 0; }
.browse-back { color: rgba(255,255,255,0.7); text-decoration: none; font-weight: 700; font-size: 14px; white-space: nowrap; }
.browse-back:hover { color: #05d9e8; }
.browse-filters { display: flex; flex-wrap: wrap; gap: 12px; margin: -8px 0 24px; }
.browse-filters label { display: grid; gap: 6px; color: rgba(255,255,255,0.62); font-size: 12px; font-weight: 700; }
.browse-filters select { min-width: 145px; border: 1px solid rgba(255,255,255,0.18); border-radius: 8px; padding: 10px 12px; background: #15151b; color: #fff; font: inherit; font-size: 14px; }
.browse-filters select:focus-visible { outline: 2px solid #8b5cf6; outline-offset: 2px; }
.browse-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(155px, 1fr)); gap: 18px; }
.browse-grid .card { min-width: 0; }
.browse-sentinel { height: 1px; }
.browse-status { display: flex; flex-direction: column; align-items: center; gap: 12px; padding: 30px 0 6px; min-height: 40px; }
.browse-end { color: rgba(255,255,255,0.5); margin: 0; }
.browse-error { color: #ff5a7a; margin: 0; }
.btn-ghost { background: rgba(255,255,255,0.08); border: 1px solid rgba(255,255,255,0.2); color: #fff; font: inherit; font-weight: 700; font-size: 14px; padding: 12px 20px; border-radius: 8px; cursor: pointer; }
@media (max-width: 520px) {
  .browse-inner { padding: 0 16px; }
  .browse-grid { grid-template-columns: repeat(auto-fill, minmax(118px, 1fr)); gap: 12px; }
}
</style>
