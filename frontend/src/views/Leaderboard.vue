<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<template>
  <div class="lb-page">
    <div class="lb-inner">
      <h1>{{ t("watchLeaderboard") }}</h1>
      <p class="lb-sub">{{ t("lbSubtitle") }}</p>

      <div class="center-status" v-if="loading">
        <div class="spinner"></div>
        <p>{{ t("homeLoading") }}</p>
      </div>
      <div class="center-status" v-else-if="error">
        <p class="lb-error">{{ error }}</p>
        <button class="btn-ghost" @click="load">{{ t("homeRetry") }}</button>
      </div>
      <template v-else>
        <div v-if="auth.user && data && data.you" class="lb-you-card">
          <div class="lb-you-rank">#{{ data.you.rank }}</div>
          <div class="lb-you-text">
            <div class="lb-you-name">{{ t("lbYouWatched", { time: fmtWatch(data.you.seconds) }) }}</div>
            <div class="lb-you-sub" v-if="data.you.behindSeconds > 0">{{ t("lbBehind", { time: fmtWatch(data.you.behindSeconds), name: data.you.behindUsername }) }}</div>
            <div class="lb-you-sub" v-else>{{ t("lbTop") }}</div>
            <div v-if="data.you.behindSeconds > 0" class="lb-bar">
              <span :style="{ width: Math.round((data.you.seconds / (data.you.seconds + data.you.behindSeconds || 1)) * 100) + '%' }"></span>
            </div>
          </div>
        </div>
        <div v-else class="lb-signin">
          <router-link to="/auth" class="lb-btn">{{ t("lbSignIn") }}</router-link>
        </div>

        <ol class="lb-list">
          <li v-for="r in data?.leaders || []" :key="r.userId" :class="{ me: auth.user && r.userId === auth.user.id }">
            <span class="lb-rank">#{{ r.rank }}</span>
            <span class="lb-name">{{ r.username }}<em v-if="auth.user && r.userId === auth.user.id" class="lb-youprofile">{{ t("lbYou") }}</em></span>
            <span class="lb-time">{{ fmtWatch(r.seconds) }}</span>
            <span class="lb-bar"><span :style="{ width: Math.round((r.seconds / (data.leaders[0]?.seconds || 1)) * 100) + '%' }"></span></span>
          </li>
        </ol>
        <p v-if="!(data?.leaders || []).length" class="lb-empty">{{ t("lbEmpty") }}</p>
      </template>
    </div>
  </div>
</template>

<script setup>
import { ref, onMounted } from "vue";
import { useAuth } from "../stores/auth";
import { t } from "../utils/i18n";

const auth = useAuth();
const data = ref(null);
const loading = ref(true);
const error = ref("");

function fmtWatch(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}
async function load() {
  loading.value = true;
  error.value = "";
  try {
    try { await auth.fetchMe(); } catch (_) {}
    const r = await fetch("/api/leaderboard", { credentials: "include", cache: "no-store" });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error || "failed to load");
    data.value = j;
  } catch (e) { error.value = e.message || "Failed to load"; }
  finally { loading.value = false; }
}
onMounted(load);
</script>

<style scoped>
.lb-page { min-height: 80vh; background: #000; padding: 40px 0 80px; }
.lb-inner { max-width: 760px; margin: 0 auto; padding: 0 24px; }
.lb-inner h1 { font-size: clamp(26px, 4vw, 38px); font-weight: 900; margin: 0 0 8px; }
.lb-sub { color: rgba(255,255,255,0.6); margin: 0 0 26px; font-size: 14px; }
.lb-you-card { display: flex; align-items: center; gap: 18px; background: linear-gradient(135deg, rgba(255,42,110,0.16), rgba(5,217,232,0.1)); border: 1px solid rgba(255,42,110,0.4); border-radius: 18px; padding: 20px; margin-bottom: 22px; }
.lb-you-rank { font-size: 34px; font-weight: 900; color: #ffd24a; min-width: 76px; text-align: center; }
.lb-you-text { flex: 1; min-width: 0; }
.lb-you-name { font-size: 18px; font-weight: 800; }
.lb-you-sub { color: rgba(255,255,255,0.7); font-size: 14px; margin-top: 3px; }
.lb-bar { display: block; height: 6px; border-radius: 999px; background: rgba(255,255,255,0.12); overflow: hidden; margin-top: 10px; }
.lb-bar span { display: block; height: 100%; border-radius: 999px; background: linear-gradient(90deg, #ff2a6e, #05d9e8); transition: width .5s ease; }
.lb-signin { margin-bottom: 22px; }
.lb-btn { display: inline-block; background: #ff2a6e; color: #fff; border-radius: 999px; padding: 11px 22px; font-weight: 800; text-decoration: none; font-size: 14px; }
.lb-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
.lb-list li { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; padding: 12px 16px; border: 1px solid rgba(255,255,255,0.09); border-radius: 14px; background: rgba(255,255,255,0.04); }
.lb-list li.me { border-color: rgba(5,217,232,0.55); background: rgba(5,217,232,0.1); }
.lb-rank { font-weight: 800; color: #ffd24a; width: 38px; height: 38px; border-radius: 50%; display: inline-flex; align-items: center; justify-content: center; font-size: 13px; background: rgba(255,255,255,0.08); flex: 0 0 auto; }
.lb-list li:nth-child(1) .lb-rank { background: linear-gradient(135deg, #ffd24a, #d99a16); color: #241a00; box-shadow: 0 4px 14px rgba(255,210,74,0.35); }
.lb-list li:nth-child(2) .lb-rank { background: linear-gradient(135deg, #e5e7eb, #9ca3af); color: #1f2430; }
.lb-list li:nth-child(3) .lb-rank { background: linear-gradient(135deg, #f0a35e, #b45309); color: #2a1400; }
.lb-name { flex: 1; font-weight: 700; min-width: 120px; }
.lb-youprofile { font-style: normal; font-size: 11px; font-weight: 800; color: #05d9e8; margin-left: 8px; text-transform: uppercase; letter-spacing: 0.6px; }
.lb-time { color: rgba(255,255,255,0.75); font-weight: 800; }
.lb-list .lb-bar { flex-basis: 100%; margin-top: 0; }
.lb-empty { color: rgba(255,255,255,0.6); }
.lb-error { color: #ff5a7a; }
.btn-ghost { background: rgba(255,255,255,0.08); border: 1px solid rgba(255,255,255,0.2); color: #fff; font: inherit; font-weight: 700; font-size: 14px; padding: 12px 20px; border-radius: 999px; cursor: pointer; }
</style>
