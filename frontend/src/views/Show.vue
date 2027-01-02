<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<template>
  <div class="show">
    <div class="s-banner" v-if="item">
      <div class="s-banner-bg" v-if="item.backdrop || item.banner || item.poster" :style="{ backgroundImage: `url(${item.backdrop || item.banner || item.poster})` }"></div>
      <div class="s-banner-scrim"></div>
    </div>

    <div class="s-body" v-if="item">
      <div class="s-head">
        <img class="s-poster" v-if="item.poster" loading="lazy" :src="item.poster" :alt="item.title" />
        <div class="s-head-text">
          <h1 class="s-title"><img v-if="item.logo" class="s-title-logo" :src="item.logo" :alt="item.title" /><span v-else>{{ item.title }}</span></h1>
          <div class="s-meta">
            <span class="s-rate">★ {{ formatRating(item.rating) || "NR" }}</span>
            <span v-if="item.rtCriticsScore != null" class="rt-score"><svg viewBox="0 0 20 20" class="rt-icon" aria-hidden="true"><circle cx="10" cy="12" r="6.4" fill="#fa320a"/><path d="M4.2 7.1c-1.6-.6-2.7-2-2.4-3.4.1-.5.6-.8 1.1-.6l3.3 1.3c-.9.7-1.6 1.6-2 2.7z" fill="#3b8f1f"/><path d="M15.8 7.1c1.6-.6 2.7-2 2.4-3.4-.1-.5-.6-.8-1.1-.6l-3.3 1.3c.9.7 1.6 1.6 2 2.7z" fill="#3b8f1f"/><path d="M10 4.2c-3.5 0-6.4 2.7-6.4 6 0 3.4 2.9 6.2 6.4 6.2s6.4-2.8 6.4-6.2c0-3.3-2.9-6-6.4-6z" fill="#e0240a"/><path d="M6.8 8.1c.3-1.2 1.5-2 2.8-1.9" stroke="rgba(255,255,255,.55)" stroke-width="1.1" stroke-linecap="round" fill="none"/></svg> {{ item.rtCriticsScore }}% RT</span>
            <span v-if="item.rtAudienceScore != null" class="rt-audience">Audience {{ item.rtAudienceScore }}%</span>
            <span v-if="item.year" class="m-dot">·</span><span v-if="item.year">{{ item.year }}</span>
            <span v-if="item.ageRating" class="m-dot">·</span><span v-if="item.ageRating" class="age-badge">{{ item.ageRating }}</span>
            <span v-if="item.episodes" class="m-dot">·</span><span v-if="item.episodes">{{ formatEpisodeCount(item.episodes) }}</span>
            <span v-if="item.genres?.length" class="m-dot">·</span><span v-if="item.genres?.length">{{ item.genres.slice(0, 3).join(" · ") }}</span>
          </div>
          <div class="s-actions">
            <router-link v-if="firstEpisode" :to="episodePlayPath(firstEpisode)" class="btn-play">▶ {{ watchLabel }}</router-link>
            <button v-if="trailerHref" type="button" class="btn-ghost" @click="trailerOpen = true"><i class="fa-solid fa-circle-play" aria-hidden="true"></i> {{ trailerLabel }}</button>
            <ItemActions :item="item" />
          </div>
        </div>
      </div>

      <section class="s-desc" v-if="item.overview">
        <h2>{{ t("desc") }}</h2>
        <p :class="{ blurred: !spoilerRevealed }">{{ item.overview }}</p>
        <button v-if="!spoilerRevealed" type="button" class="s-spoiler" @click="spoilerRevealed = true"><i class="fa-solid fa-eye-slash" aria-hidden="true"></i> {{ t("spoilerTap") }}</button>
      </section>

      <section class="s-eps" v-if="seasons.length || specialEpisodes.length">
        <div class="season-tabs" v-if="seasons.length > 1">
          <button type="button" :class="{ active: selectedSeason === 'all' }" @click="selectedSeason = 'all'">{{ t("allSeasons") }}</button>
          <button v-for="group in seasons" :key="group.key" type="button" :class="{ active: selectedSeason === group.key }" @click="selectedSeason = group.key">{{ group.label }}</button>
        </div>
        <p v-if="missingSeasons.length" class="s-missing">{{ t("missingSeasons", { list: missingSeasons.join(", ") }) }}</p>
        <div v-for="group in visibleSeasons" :key="group.key" class="s-season">
          <h2 class="s-season-title">{{ group.label }}</h2>
          <div class="ep-list">
            <div class="ep-row" v-for="ep in visibleEps(group)" :key="`${ep.publicId}:${ep.episode}`">
              <img v-if="ep.poster" class="ep-thumb" loading="lazy" :src="ep.poster" :alt="ep.title" />
              <div v-else class="ep-thumb ep-fallback" aria-hidden="true">{{ ep.label }}</div>
              <div class="ep-main">
                <div class="ep-code">{{ ep.label }}</div>
                <div class="ep-title">{{ ep.title }}</div>
              </div>
              <div class="ep-btns">
                <router-link :to="episodePlayPath(ep)" class="ep-play"><i class="fa-solid fa-play"></i> {{ t("btnPlay") }}</router-link>
                <router-link :to="episodePath(ep)" class="ep-info">{{ t("btnDetails") }}</router-link>
              </div>
            </div>
          </div>
          <button v-if="group.episodes.length > EP_WINDOW && !epExpanded[group.key]" type="button" class="ep-more" @click="epExpanded[group.key] = true">{{ t("viewAll") }} ({{ group.episodes.length }})</button>
        </div>
        <div v-if="specialEpisodes.length" class="s-season">
          <h2 class="s-season-title">{{ t("specialsWord") }}</h2>
          <div class="ep-list">
            <div class="ep-row" v-for="ep in visibleSpecials" :key="`${ep.publicId}:${ep.episode}:${ep.code}`">
              <img v-if="ep.poster" class="ep-thumb" loading="lazy" :src="ep.poster" :alt="ep.title" />
              <div v-else class="ep-thumb ep-fallback" aria-hidden="true">SPECIAL</div>
              <div class="ep-main">
                <div class="ep-code">{{ ep.label }} <span class="ep-tag-special">SPECIAL</span></div>
                <div class="ep-title">{{ ep.title }}</div>
              </div>
              <div class="ep-btns">
                <router-link :to="episodePlayPath(ep)" class="ep-play"><i class="fa-solid fa-play"></i> {{ t("btnPlay") }}</router-link>
                <router-link :to="episodePath(ep)" class="ep-info">{{ t("btnDetails") }}</router-link>
              </div>
            </div>
          </div>
          <button v-if="specialEpisodes.length > EP_WINDOW && !specialsExpanded" type="button" class="ep-more" @click="specialsExpanded = true">{{ t("viewAll") }} ({{ specialEpisodes.length }})</button>
        </div>
      </section>
      <p class="s-none" v-else>{{ t("noEpisodes") }}</p>
    </div>

    <div class="center-status" v-if="loading">
      <div class="spinner"></div>
      <p>Loading…</p>
    </div>
    <div class="center-status" v-else-if="error">
      <p class="s-error">{{ error }}</p>
      <button class="btn-ghost" @click="loadShow">Retry</button>
    </div>
    <TrailerModal v-model:open="trailerOpen" :trailer-url="item?.trailerUrl" :title="item?.title" :public-id="item?.publicId" />
  </div>
</template>

<script setup>
import { ref, reactive, computed, onMounted, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { setPageMeta, itemJsonLd, absoluteUrl, formatRating, formatEpisodeCount } from "../utils/meta";
import { t } from "../utils/i18n";
import ItemActions from "../components/ItemActions.vue";
import TrailerModal from "../components/TrailerModal.vue";

const route = useRoute();
const router = useRouter();
const item = ref(null);
const loading = ref(true);
const error = ref("");
const selectedSeason = ref("all");
const spoilerRevealed = ref(false);

function pad2(n) { return String(Number(n) || 0).padStart(2, "0"); }
function episodeCode(ep) {
  if (!ep) return "";
  // Specials have no episode number (legacy rows used 9999 as a sort key);
  // never render that as an episode code.
  if (ep.episode == null || Number(ep.episode) >= 9999) return ep.label || "Special";
  if (ep.code && String(ep.code).startsWith("d")) return ep.label || String(ep.code).slice(1);
  const e = `E${String(Math.floor(Number(ep.episode) || 0)).padStart(2, "0")}`;
  return ep.season ? `S${String(Math.floor(Number(ep.season) || 0)).padStart(2, "0")}${e}` : e;
}
const firstEpisode = computed(() => {
  const eps = item.value?.episodeList || [];
  if (!eps.length) return null;
  const num = (ep) => (ep.episode == null || Number(ep.episode) >= 9999 ? 9999 : Number(ep.episode) || 0);
  return [...eps].sort((a, b) => (Number(a.season) || 0) - (Number(b.season) || 0) || num(a) - num(b) || String(a.code || "").localeCompare(String(b.code || "")))[0];
});
const watchLabel = computed(() => {
  const ep = firstEpisode.value;
  if (!ep) return "Watch";
  return t("startFrom", { code: episodeCode(ep) });
});
// Real trailer link only (resolved server-side for TV/anime too).
const trailerHref = computed(() => item.value?.trailerUrl || "");
const trailerOpen = ref(false);
const trailerLabel = computed(() => t("btnTrailer"));
// Specials are their own anime category section, not numbered season eps.
const specialEpisodes = computed(() => (item.value?.episodeList || []).filter((e) => e.special || e.episode == null));
const seasons = computed(() => {
  const eps = (item.value?.episodeList || []).filter((e) => !(e.special || e.episode == null));
  if (item.value?.kind === "anime" && !(Number(item.value?.seasonsCount) > 1)) {
    // Anime plays as one continuous run: all seasons are grouped together
    // into a single episode list instead of separate season groups/tabs.
    // Each row still carries its own S/E label.
    const num = (v) => Number(v) || 0;
    const sorted = [...eps].sort((a, b) =>
      num(a.season) - num(b.season) ||
      num(a.episode) - num(b.episode) ||
      String(a.code || "").localeCompare(String(b.code || ""))
    );
    return sorted.length ? [{ key: "all", label: t("episodesWord"), episodes: sorted }] : [];
  }
  const map = new Map();
  for (const ep of eps) {
    const season = ep.season || 0;
    const key = String(season);
    if (!map.has(key)) {
      map.set(key, {
        key,
        label: season ? `${t("seasonWord")} ${season}` : "Episodes",
        episodes: [],
      });
    }
    map.get(key).episodes.push(ep);
  }
  return [...map.values()].sort((a, b) => Number(a.key) - Number(b.key));
});
const visibleSeasons = computed(() =>
  selectedSeason.value === "all" ? seasons.value : seasons.value.filter((g) => g.key === selectedSeason.value)
);
// Render only the first window of episodes per group until expanded. A
// 1,000+ episode show otherwise mounts over a thousand lazy thumbnails,
// and every still-pending one is aborted (and logged by Firefox as
// NS_BINDING_ABORTED) the moment the user clicks through or goes back.
const EP_WINDOW = 30;
const epExpanded = reactive({});
function visibleEps(group) {
  return epExpanded[group.key] ? group.episodes : group.episodes.slice(0, EP_WINDOW);
}
const specialsExpanded = ref(false);
const visibleSpecials = computed(() =>
  specialsExpanded.value ? specialEpisodes.value : specialEpisodes.value.slice(0, EP_WINDOW)
);
const missingSeasons = computed(() => {
  const present = seasons.value.map((g) => Number(g.key)).filter((n) => n > 0);
  if (!present.length) return [];
  const min = Math.min(...present);
  const max = Math.max(...present);
  const missing = [];
  for (let s = 1; s <= max; s++) {
    if (s < min || !present.includes(s)) missing.push(s);
  }
  return missing;
});

function episodePath(ep) {
  return ep?.publicId ? `/watch/${encodeURIComponent(ep.publicId)}` : "#";
}
function episodePlayPath(ep) {
  if (!ep?.publicId) return "#";
  // Virtual pack episodes share the pack row's id; ?ep= selects the file.
  return `/watch/${encodeURIComponent(ep.publicId)}/play${ep.fileEpisode ? `?ep=${encodeURIComponent(ep.fileEpisode)}` : ""}`;
}

async function loadShow() {
  loading.value = true;
  error.value = "";
  spoilerRevealed.value = false;
  let publicId = String(route.params.id || "").trim();
  if (!publicId) {
    error.value = "Invalid show";
    loading.value = false;
    return;
  }
  if (publicId.includes(":")) {
    try {
      const rr = await fetch("/api/item/resolve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        cache: "no-store",
        body: JSON.stringify({ key: publicId }),
      });
      const rj = await rr.json().catch(() => ({}));
      if (!rr.ok || !rj.publicId) throw new Error("show not found");
      await router.replace(`/watch/${encodeURIComponent(rj.publicId)}`);
      return;
    } catch (e) {
      error.value = e.message || "show not found";
      loading.value = false;
      return;
    }
  }
  if (!/^[A-Za-z0-9_-]{16,80}$/.test(publicId)) {
    error.value = "Invalid show";
    loading.value = false;
    return;
  }
  try {
    const r = await fetch(`/api/item/${encodeURIComponent(publicId)}`, { credentials: "include", cache: "no-store" });
    const j = await r.json();
    if (!r.ok || !j.item) throw new Error(j.error || "show not found");
    item.value = j.item;
    const canonical = `${window.location.origin}/show/${encodeURIComponent(publicId)}`;
    setPageMeta({
      title: item.value.title,
      description: item.value.overview,
      image: absoluteUrl(item.value.poster),
      url: canonical,
      type: "website",
      jsonLd: itemJsonLd(item.value, canonical),
    });
  } catch (e) {
    error.value = e.message;
  } finally {
    loading.value = false;
  }
}

watch(() => route.params.id, () => loadShow());
onMounted(loadShow);
</script>

<style scoped>
.s-banner { position: relative; height: 46vh; min-height: 300px; overflow: hidden; }
.s-banner-bg { position: absolute; inset: 0; background-size: cover; background-position: center top; filter: brightness(0.6); }
.s-banner-scrim { position: absolute; inset: 0; background: linear-gradient(180deg, rgba(0,0,0,0.15) 0%, rgba(0,0,0,0.35) 55%, #000 100%); }
.s-body { position: relative; z-index: 2; max-width: 1080px; margin: -120px auto 0; width: 100%; padding: 0 24px 70px; }
.s-head { display: flex; gap: 26px; align-items: flex-start; }
.s-title-logo { display: block; width: min(100%, 340px); max-height: 110px; object-fit: contain; object-position: left center; margin: 0 0 10px; }
.rt-score { color: #ff786f; font-weight: 800; }
.rt-audience { color: rgba(255,255,255,0.72); font-weight: 700; }
.s-poster { width: 170px; aspect-ratio: 2/3; border-radius: 12px; object-fit: cover; box-shadow: 0 14px 44px rgba(0,0,0,0.6); flex: 0 0 auto; }
.s-head-text { flex: 1; min-width: 0; padding-top: 6px; }
.s-title { font-size: clamp(28px, 4vw, 44px); font-weight: 900; margin: 0 0 10px; letter-spacing: 0.5px; }
.s-meta { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; font-size: 14px; color: rgba(255,255,255,0.7); font-weight: 600; margin-bottom: 14px; }
.s-meta .s-rate { color: #ffd24a; font-weight: 800; }
.s-meta .m-dot { opacity: 0.45; }
.s-overview { font-size: 15px; line-height: 1.6; color: rgba(255,255,255,0.85); margin: 0 0 16px; max-width: 680px; display: -webkit-box; -webkit-line-clamp: 4; -webkit-box-orient: vertical; overflow: hidden; }
.s-actions { display: flex; gap: 12px; flex-wrap: wrap; }
.btn-play { display: inline-flex; align-items: center; gap: 10px; padding: 12px 28px; border-radius: 8px; background: #fff; color: #000; font-weight: 800; font-size: 15px; transition: transform .15s; }
.btn-play:hover { transform: scale(1.04); }
.btn-ghost { display: inline-flex; align-items: center; background: rgba(255,255,255,0.08); border: 1px solid rgba(255,255,255,0.2); color: #fff; font-weight: 700; font-size: 14px; padding: 12px 20px; border-radius: 8px; transition: all .15s; }
.btn-ghost:hover { border-color: #05d9e8; color: #05d9e8; }
.s-desc { margin-top: 30px; max-width: 760px; }
.s-desc h2 { font-size: 18px; margin: 0 0 8px; }
.s-desc p { font-size: 15px; line-height: 1.65; color: rgba(255,255,255,0.82); margin: 0; transition: filter .35s ease; }
.s-desc p.blurred { filter: blur(10px); user-select: none; color: rgba(255,255,255,0.4); }
.s-spoiler { margin-top: 10px; background: rgba(255,255,255,0.07); border: 1px solid rgba(255,255,255,0.18); color: #fff; font: inherit; font-size: 13px; font-weight: 700; padding: 7px 15px; border-radius: 999px; cursor: pointer; transition: all .15s; }
.s-spoiler:hover { border-color: #05d9e8; color: #05d9e8; }
.s-eps { margin-top: 34px; }
.s-season { margin-top: 26px; }
.s-season-title { font-size: 17px; font-weight: 800; margin: 0 0 12px; }
.ep-list { display: flex; flex-direction: column; gap: 8px; }
.ep-row { display: flex; align-items: center; gap: 14px; background: rgba(255,255,255,0.04); border: 1px solid rgba(255,255,255,0.09); border-radius: 12px; padding: 10px 12px; }
.ep-thumb { width: 42px; height: 62px; object-fit: cover; border-radius: 8px; flex: 0 0 auto; background: #15151f; }
.ep-main { flex: 1; min-width: 0; }
.ep-code { font-size: 11px; font-weight: 800; letter-spacing: 1px; color: #05d9e8; }
.ep-tag-special { background: #16a34a; color: #fff; border-radius: 6px; padding: 2px 7px; font-size: 10px; letter-spacing: 0.6px; margin-left: 6px; vertical-align: 1px; }
.ep-title { font-size: 14px; font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.ep-btns { display: flex; gap: 8px; flex: 0 0 auto; }
.ep-play { background: #fff; color: #000; font-weight: 800; font-size: 13px; padding: 9px 14px; border-radius: 8px; }
.ep-info { background: rgba(255,255,255,0.08); border: 1px solid rgba(255,255,255,0.16); color: #fff; font-weight: 700; font-size: 13px; padding: 9px 14px; border-radius: 8px; }
.season-tabs { display: flex; gap: 8px; flex-wrap: wrap; margin-bottom: 6px; }
.season-tabs button { background: rgba(255,255,255,0.06); border: 1px solid rgba(255,255,255,0.14); color: #fff; font: inherit; font-size: 13px; font-weight: 700; padding: 9px 14px; border-radius: 999px; cursor: pointer; min-height: 40px; }
.season-tabs button.active { border-color: #05d9e8; background: rgba(5,217,232,0.12); color: #05d9e8; }
.s-missing { font-size: 13px; color: rgba(255,255,255,0.55); margin: 10px 0 0; }
.ep-fallback { display: flex; align-items: center; justify-content: center; font-size: 10px; font-weight: 800; letter-spacing: 0.5px; color: rgba(255,255,255,0.75); background: linear-gradient(135deg, #141e30, #302b63); text-align: center; padding: 4px; }
.s-none { color: rgba(255,255,255,0.6); margin-top: 24px; }
.ep-more { margin-top: 12px; background: rgba(255,255,255,0.08); border: 1px solid rgba(255,255,255,0.2); color: #fff; font: inherit; font-size: 13px; font-weight: 700; border-radius: 999px; padding: 10px 18px; min-height: 44px; cursor: pointer; }
.ep-more:hover { border-color: #05d9e8; color: #05d9e8; }
.s-error { color: #ff5a7a; }
@media (max-width: 768px) {
  .s-body { margin-top: -80px; padding: 0 16px 50px; }
  .s-head { flex-direction: column; gap: 16px; }
  .s-poster { width: 120px; }
}
@media (max-width: 520px) {
  .s-poster { width: 96px; }
  .s-actions .btn-play, .s-actions .btn-ghost { flex: 1; justify-content: center; }
  .ep-row { align-items: flex-start; }
  .ep-btns { flex-direction: column; }
  .ep-play, .ep-info { text-align: center; }
}

.rt-icon { width: 14px; height: 14px; vertical-align: -2px; margin-right: 2px; }
</style>
