<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<template>
  <div class="search-page">
    <div class="search-inner">
      <h1>{{ query ? t("resultsFor", { query }) : t("searchBtn") }}</h1>

      <div class="search-tools">
        <form class="search-big" @submit.prevent="submit">
          <input v-model="draft" type="search" :placeholder="t('searchPh')" aria-label="Search catalogue" />
          <button type="submit">{{ t("searchBtn") }}</button>
        </form>
        <div class="kind-chips" role="group" aria-label="Filter by kind">
          <button type="button" :class="{ active: kindFilter === 'all' }" @click="kindFilter = 'all'">{{ t("allWord") }}</button>
          <button type="button" :class="{ active: kindFilter === 'movie' }" @click="kindFilter = 'movie'">{{ t("navMovies") }}</button>
          <button type="button" :class="{ active: kindFilter === 'tv' }" @click="kindFilter = 'tv'">{{ t("navTv") }}</button>
          <button type="button" :class="{ active: kindFilter === 'anime' }" @click="kindFilter = 'anime'">{{ t("navAnime") }}</button>
        </div>
        <label class="sort-label">{{ t("minRating") }}
          <Select v-model.number="minRating" :options="ratingOptions" aria-label="Minimum rating" block />
        </label>
        <label class="sort-label">{{ t("sortLabel") }}
          <Select v-model="sortBy" :options="sortOptions" aria-label="Sort results" block />
        </label>
      </div>

      <div class="center-status" v-if="loading">
        <div class="spinner"></div>
        <p>{{ t("searchingShort") }}</p>
      </div>
      <div class="center-status" v-else-if="error">
        <p class="search-error">{{ error }}</p>
        <button class="btn-ghost" @click="load">Retry</button>
      </div>
      <template v-else-if="query">
        <section v-for="section in visibleSections" :key="section.key" class="search-section">
          <h2>{{ section.label }}</h2>
          <div class="search-grid">
            <div class="card" v-for="item in section.items" :key="item.publicId || item.title">
              <router-link :to="itemPath(item)" class="card-link">
                <div class="card-poster" :style="posterStyle(item)">
                  <img v-if="item.poster && !broken[item.publicId]" loading="lazy" :src="item.poster" :alt="item.title" @error="broken[item.publicId] = true" />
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
                  <div class="card-meta">{{ metaLabel(item) }}</div>
                </div>
              </router-link>
              <button v-if="auth.user && item.publicId" type="button" class="plan-star" :class="{ active: plannedIds.has(item.publicId) }" :aria-label="item.kind === 'anime' ? t('planToWatch') : t('watchLater')" @click.stop.prevent="togglePlan(item)">
                <i :class="(plannedIds.has(item.publicId) ? 'fa-solid ' : 'fa-regular ') + (item.kind === 'anime' ? 'fa-star' : 'fa-bookmark')" aria-hidden="true"></i>
              </button>
            </div>
          </div>
        </section>
        <p v-if="!visibleSections.length" class="search-none">{{ t("noResults", { query }) }}</p>
      </template>
    </div>
  </div>
</template>

<script setup>
import { ref, reactive, computed, onMounted, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { formatRating, formatEpsShort, setPageMeta } from "../utils/meta";
import { t } from "../utils/i18n";
import { useAuth } from "../stores/auth";
import Select from "../components/Select.vue";

const auth = useAuth();
const plannedIds = ref(new Set());
function isSpecialItem(item) {
  return item && item.kind === "anime" && (item.format === "SPECIAL" || item.format === "OVA");
}
async function loadPlanned() {
  if (!auth.user) return;
  try {
    const r = await fetch("/api/watchlist", { credentials: "include", cache: "no-store" });
    if (!r.ok) return;
    plannedIds.value = new Set(((await r.json()).items || []).map((x) => x.item_key));
  } catch (_) {}
}
async function togglePlan(item) {
  const planned = plannedIds.value.has(item.publicId);
  const next = new Set(plannedIds.value);
  try {
    if (planned) {
      await fetch(`/api/watchlist/${encodeURIComponent(item.publicId)}`, { method: "DELETE", credentials: "include" });
      next.delete(item.publicId);
    } else {
      await fetch("/api/watchlist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ itemKey: item.publicId, kind: item.kind, title: item.title, poster: item.poster }),
      });
      next.add(item.publicId);
    }
    plannedIds.value = next;
  } catch (_) {}
}

const route = useRoute();
const router = useRouter();
const loading = ref(true);
const error = ref("");
const draft = ref("");
const sortBy = ref("popular");
const ratingOptions = computed(() => [
  { value: 0, label: t("ratingAny") },
  { value: 6, label: "6+" },
  { value: 7, label: "7+" },
  { value: 8, label: "8+" },
]);
const sortOptions = computed(() => [
  { value: "popular", label: t("sortPopular") },
  { value: "rating", label: t("sortRating") },
  { value: "year-desc", label: t("sortNewest") },
  { value: "year-asc", label: t("sortOldest") },
  { value: "az", label: t("sortAz") },
  { value: "za", label: t("sortZa") },
]);
const kindFilter = ref("all");
const minRating = ref(0);
const broken = reactive({});
const data = ref(null);

const query = computed(() => String(route.query.q || "").trim());
const sections = computed(() => [
  { key: "movie", label: t("navMovies"), items: data.value?.movie || [] },
  { key: "tv", label: t("navTv"), items: data.value?.tv || [] },
  { key: "anime", label: t("navAnime"), items: data.value?.anime || [] },
]);
function ratingValue(i) {
  const n = Number(i.rating);
  if (!Number.isFinite(n) || n <= 0) return -1;
  return n <= 1 ? n * 10 : n;
}
const visibleSections = computed(() =>
  sections.value
    .filter((s) => kindFilter.value === "all" || s.key === kindFilter.value)
    .map((s) => ({ ...s, items: sortItems(s.items).filter((i) => minRating.value <= 0 || ratingValue(i) >= minRating.value) }))
    .filter((s) => s.items.length)
);
function sortItems(items) {
  const arr = [...items];
  const ratingOf = (i) => {
    const n = Number(i.rating);
    return Number.isFinite(n) ? (n <= 1 ? n * 10 : n) : -1;
  };
  switch (sortBy.value) {
    case "rating": return arr.sort((a, b) => ratingOf(b) - ratingOf(a));
    case "year-desc": return arr.sort((a, b) => (Number(b.year) || 0) - (Number(a.year) || 0));
    case "year-asc": return arr.sort((a, b) => (Number(a.year) || 0) - (Number(b.year) || 0));
    case "az": return arr.sort((a, b) => String(a.title || "").localeCompare(String(b.title || "")));
    case "za": return arr.sort((a, b) => String(b.title || "").localeCompare(String(a.title || "")));
    default: return arr;
  }
}

function itemPath(item) {
  const id = item?.publicId || "";
  if (!id) return "#";
  if (item.episodeList && item.episodeList.length) return `/show/${encodeURIComponent(id)}`;
  return `/watch/${encodeURIComponent(id)}`;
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
  ["#0f0c29", "#302b63"], ["#141e30", "#243b63"], ["#000428", "#004e92"],
  ["#232526", "#414345"], ["#0f2027", "#2c5364"], ["#41295a", "#2f0743"],
];
function paletteFor(key) {
  let h = 0;
  const s = key || "";
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return PALETTES[h % PALETTES.length];
}
function posterStyle(item) {
  if (item.poster && !broken[item.publicId]) return {};
  const [a, b] = paletteFor(item.publicId || item.title || "");
  return { background: `linear-gradient(135deg, ${a}, ${b})` };
}
function submit() {
  const q = draft.value.trim();
  if (q) router.push({ path: "/search", query: { q } });
}

async function load() {
  draft.value = query.value;
  try { await auth.fetchMe(); } catch (_) {}
  loadPlanned();
  setPageMeta({
    title: query.value ? `Search: ${query.value}` : "Search",
    description: query.value ? `Search results for ${query.value} on Jetsam.` : "Search movies, TV shows and anime on Jetsam.",
    url: window.location.href,
    robots: "noindex,follow",
  });
  if (!query.value) {
    data.value = null;
    loading.value = false;
    return;
  }
  loading.value = true;
  error.value = "";
  try {
    const qs = new URLSearchParams({ q: query.value, kind: "all" });
    const r = await fetch(`/api/search?${qs}`, { credentials: "include", cache: "no-store" });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error || "search failed");
    data.value = j;
  } catch (e) {
    error.value = e.message || "search failed";
  } finally {
    loading.value = false;
  }
}

watch(() => route.query.q, () => load());
onMounted(load);
</script>

<style scoped>
.search-page { min-height: 100vh; background: #000; padding: 40px 0 80px; }
.search-inner { max-width: 1180px; margin: 0 auto; padding: 0 24px; }
.search-inner h1 { font-size: clamp(26px, 4vw, 40px); font-weight: 900; margin: 0 0 18px; }
.search-tools { display: flex; flex-wrap: wrap; align-items: center; gap: 14px; margin-bottom: 34px; }
.search-big { display: flex; gap: 10px; flex: 1 1 320px; max-width: 560px; margin-bottom: 0; }
.sort-label { display: inline-flex; align-items: center; gap: 8px; font-size: 13px; font-weight: 700; color: rgba(255,255,255,0.7); }
.sort-label select { background: rgba(255,255,255,0.08); border: 1px solid rgba(255,255,255,0.18); color: #fff; border-radius: 999px; padding: 10px 14px; font: inherit; font-size: 13px; }
.sort-label select option { color: #000; }
.kind-chips { display: flex; gap: 8px; flex-wrap: wrap; }
.kind-chips button { background: rgba(255,255,255,0.07); border: 1px solid rgba(255,255,255,0.18); color: #fff; border-radius: 999px; padding: 10px 16px; font: inherit; font-size: 13px; font-weight: 700; cursor: pointer; min-height: 40px; }
.kind-chips button.active { background: #fff; color: #000; border-color: #fff; }
.search-big input { flex: 1; min-width: 0; background: rgba(255,255,255,0.07); border: 1px solid rgba(255,255,255,0.18); color: #fff; border-radius: 999px; padding: 13px 20px; font: inherit; font-size: 15px; outline: none; }
.search-big input:focus { border-color: #05d9e8; }
.search-big button { background: #fff; color: #000; border: none; border-radius: 999px; padding: 13px 22px; font: inherit; font-weight: 800; cursor: pointer; }
.search-section { margin-top: 34px; }
.search-section h2 { font-size: 20px; font-weight: 800; margin: 0 0 14px; }
.search-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(155px, 1fr)); gap: 18px; }
.search-grid .card { min-width: 0; position: relative; }
.plan-star { position: absolute; top: 8px; right: 8px; z-index: 4; width: 34px; height: 34px; border-radius: 999px; border: 1px solid rgba(255,255,255,0.25); background: rgba(0,0,0,0.55); color: #fff; font-size: 15px; cursor: pointer; display: flex; align-items: center; justify-content: center; }
.plan-star:hover { border-color: #ffd24a; color: #ffd24a; }
.plan-star.active { color: #ffd24a; border-color: #ffd24a; background: rgba(255,210,74,0.18); }
.search-none { color: rgba(255,255,255,0.6); margin-top: 20px; }
.search-error { color: #ff5a7a; }
.btn-ghost { background: rgba(255,255,255,0.08); border: 1px solid rgba(255,255,255,0.2); color: #fff; font: inherit; font-weight: 700; font-size: 14px; padding: 12px 20px; border-radius: 8px; cursor: pointer; }
@media (max-width: 520px) {
  .search-inner { padding: 0 16px; }
  .search-grid { grid-template-columns: repeat(auto-fill, minmax(118px, 1fr)); gap: 12px; }
  .search-big button { padding: 13px 16px; }
}
</style>
