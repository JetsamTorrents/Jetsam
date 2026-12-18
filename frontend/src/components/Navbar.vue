<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<template>
  <header class="nav" :class="{ 'nav-open': menuOpen }">
    <router-link to="/" class="logo">JETSAM</router-link>
    <nav class="links">
      <a href="/#movies" @click.prevent="goCategory('movies')">{{ t("navMovies") }}</a>
      <a href="/#tv" @click.prevent="goCategory('tv')">{{ t("navTv") }}</a>
      <a href="/#anime" @click.prevent="goCategory('anime')">{{ t("navAnime") }}</a>
      <router-link v-if="auth.user" to="/friends">{{ t("friendsTitle") }}</router-link>
      <router-link to="/leaderboard">{{ t("watchLeaderboard") }}</router-link>
      <router-link v-if="auth.user && auth.user.isAdmin" to="/admin" class="admin-link">{{ t("adminTitle") }}</router-link>
    </nav>
    <form class="nav-search" @submit.prevent="submitSearch" role="search">
      <input v-model="q" type="search" :placeholder="t('searchPh')" aria-label="Search catalogue" />
      <button type="submit">{{ t("searchBtn") }}</button>
    </form>
    <Select v-model="siteLang" class="lang-select" :options="langOptions" aria-label="Language" align-right />
    <button type="button" class="theme-btn" @click="toggleTheme" :aria-label="isLight ? 'Switch to dark mode' : 'Switch to light mode'" :title="isLight ? 'Dark mode' : 'Light mode'">
      <i :class="isLight ? 'fa-solid fa-sun' : 'fa-solid fa-moon'"></i>
    </button>
    <button type="button" class="kids-mode-btn" :class="{ active: kidsMode.enabled }" :aria-pressed="kidsMode.enabled" :disabled="kidsMode.busy || kidsMode.enforced" @click="kidsMode.setEnabled(!kidsMode.enabled)" :title="kidsMode.enforced ? t('kidsModeForced') : t('kidsModeDesc')">
      <i class="fa-solid fa-child" aria-hidden="true"></i><span>{{ kidsMode.enabled ? t("kidsModeOn") : t("kidsMode") }}</span><i v-if="kidsMode.enforced" class="fa-solid fa-lock" aria-hidden="true"></i>
    </button>
    <div class="auth">
      <template v-if="auth.user">
        <router-link v-if="auth.user" to="/account" class="who who-link">{{ auth.user.username }}</router-link>
        <button class="auth-link" @click="signOut">{{ t("signOut") }}</button>
      </template>
      <template v-else-if="isHttp">
        <button type="button" class="auth-link" disabled :title="t('httpWarn')">{{ t("createAccount") }}</button>
        <button type="button" class="auth-link" disabled :title="t('httpWarn')">{{ t("signIn") }}</button>
      </template>
      <template v-else>
        <router-link to="/auth" class="auth-link">{{ t("createAccount") }}</router-link>
        <router-link to="/auth" class="auth-link">{{ t("signIn") }}</router-link>
      </template>
    </div>
    <button v-if="route.name === 'home'" type="button" class="nav-custom" @click="customOpen = true" :aria-label="t('customTorrent')" :title="t('customTorrent')">
      <i class="fa-solid fa-magnet" aria-hidden="true"></i><span class="nav-custom-label">{{ t("customTorrent") }}</span>
    </button>
    <button type="button" class="nav-menu-btn" @click="menuOpen = !menuOpen" :aria-expanded="menuOpen" aria-label="Menu">
      <i :class="menuOpen ? 'fa-solid fa-xmark' : 'fa-solid fa-bars'" aria-hidden="true"></i>
    </button>
    <CustomTorrentModal v-model:open="customOpen" />
  </header>
</template>
<script setup>
import { onMounted, onBeforeUnmount, ref, computed, watch } from "vue";
import { useRouter, useRoute } from "vue-router";
import { useAuth } from "../stores/auth";
import { useKidsMode } from "../stores/kidsMode";
import { locale, setLocale, t, UI_LANGS } from "../utils/i18n";
import CustomTorrentModal from "./CustomTorrentModal.vue";
import Select from "./Select.vue";
import { flagSvg, LANG_NATIVE } from "../utils/flags";

const customOpen = ref(false);
const menuOpen = ref(false);

const auth = useAuth();
const kidsMode = useKidsMode();
const router = useRouter();
const route = useRoute();
const q = ref("");
const siteLang = computed({ get: () => locale.value, set: (v) => setLocale(v) });
const langOptions = computed(() => UI_LANGS.map((l) => ({
  value: l.code,
  label: LANG_NATIVE[l.code] || l.name,
  flagHtml: flagSvg(l.code) || l.flag,
})));
const isLight = ref(document.documentElement.classList.contains("light"));
const isHttp = window.location.protocol === "http:";
function toggleTheme() {
  isLight.value = !isLight.value;
  document.documentElement.classList.toggle("light", isLight.value);
  document.documentElement.style.colorScheme = isLight.value ? "light" : "dark";
  try { localStorage.setItem("jetsam-theme", isLight.value ? "light" : "dark"); } catch (_) {}
}
async function goCategory(id) {
  const scrollNow = () => {
    const el = document.getElementById(id);
    if (el) {
      history.replaceState(null, "", `/#${id}`);
      el.scrollIntoView({ behavior: "smooth", block: "start" });
      return true;
    }
    return false;
  };
  if (route.path !== "/" || scrollNow()) {
    if (route.path !== "/") {
      await router.push("/");
      setTimeout(scrollNow, 350);
    }
  }
}
watch(() => route.fullPath, () => { menuOpen.value = false; });
function submitSearch() {
  const query = q.value.trim();
  if (query) router.push({ path: "/search", query: { q: query } });
}
let kidsModePoll = null;
onMounted(() => {
  auth.fetchMe();
  kidsMode.fetchState();
  kidsModePoll = setInterval(() => kidsMode.fetchState(), 30000);
});
onBeforeUnmount(() => { if (kidsModePoll) clearInterval(kidsModePoll); });
function signOut() { auth.logout(); }
</script>
<style scoped>
.nav-search { display: flex; gap: 8px; flex: 1 1 200px; max-width: 320px; min-width: 0; }
.nav-search input { flex: 1; min-width: 0; background: rgba(255,255,255,0.08); border: 1px solid rgba(255,255,255,0.18); color: #fff; border-radius: 999px; padding: 9px 16px; font: inherit; font-size: 14px; outline: none; }
.nav-search input:focus { border-color: #05d9e8; }
.nav-search button { background: rgba(255,255,255,0.1); border: 1px solid rgba(255,255,255,0.18); color: #fff; border-radius: 999px; padding: 9px 16px; font: inherit; font-size: 13px; font-weight: 700; cursor: pointer; white-space: nowrap; }
.nav-search button:hover { border-color: #05d9e8; color: #05d9e8; }
.nav-menu-btn { display: none; }
.auth { display: inline-flex; align-items: center; gap: 8px; flex: 0 0 auto; }
/* Mobile nav (<=900px): one 52px row (logo, icon-only torrent, sign in,
   account, hamburger). Search sits on a second line; links, custom,
   language and theme live in the collapsible panel below it. */
@media (max-width: 900px) {
  .nav { flex-wrap: wrap; gap: 6px; padding: 8px 12px; padding-top: calc(8px + env(safe-area-inset-top, 0px)); }
  .logo { order: 1; margin-right: auto; font-size: 18px; letter-spacing: 3px; }
  .auth { order: 2; }
  .auth .auth-link:first-child { display: none; }
  .who-link { max-width: 84px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .auth-link { display: inline-flex; align-items: center; min-height: 40px; padding: 7px 13px; font-size: 12px; font-weight: 700; white-space: nowrap; }
  .nav-menu-btn { order: 4; display: inline-flex; align-items: center; justify-content: center; width: 40px; height: 40px; flex: 0 0 auto; border-radius: 999px; border: 1px solid rgba(255,255,255,0.35); background: rgba(255,255,255,0.12); color: #fff; font-size: 17px; cursor: pointer; }
  .nav-custom { order: 3; padding: 10px; width: 40px; height: 40px; font-size: 15px; gap: 0; }
  .nav-custom-label { display: none; }
  .nav.nav-open .nav-custom-label { display: inline-flex; justify-content: center; min-width: 0; font-size: 14px; padding: 0 8px; color: #fff; }
  .nav-search { order: 6; flex-basis: 100%; max-width: none; }
  .nav-search input { min-height: 42px; font-size: 16px; }
  .nav-search button { min-height: 42px; padding: 9px 18px; }
  .links, .lang-select, .theme-btn, .kids-mode-btn { display: none; }
  .nav.nav-open .links { order: 7; display: flex; flex-basis: 100%; flex-direction: column; gap: 6px; flex: none; }
  .nav.nav-open .links a { display: flex; align-items: center; min-height: 48px; padding: 10px 14px; border-radius: 12px; background: rgba(255,255,255,0.06); border: 1px solid rgba(255,255,255,0.08); font-size: 15px; font-weight: 700; color: #fff; }
  .nav.nav-open .lang-select { order: 8; display: block; flex-basis: 100%; max-width: none; }
  .nav.nav-open .lang-select :deep(.sel-btn) { width: 100%; min-height: 48px; font-size: 16px; }
  .nav.nav-open .theme-btn { order: 9; display: inline-flex; flex-basis: 100%; width: auto; height: 48px; }
  .nav.nav-open .kids-mode-btn { order: 10; display: inline-flex; flex-basis: 100%; justify-content: center; min-height: 48px; }
}
.kids-mode-btn { display: inline-flex; align-items: center; justify-content: center; gap: 8px; min-height: 40px; padding: 8px 13px; border-radius: 999px; border: 1px solid rgba(255,255,255,0.2); background: rgba(255,255,255,0.08); color: #fff; font: inherit; font-size: 12px; font-weight: 800; cursor: pointer; white-space: nowrap; }
.kids-mode-btn.active { border-color: #4ade80; color: #86efac; background: rgba(74,222,128,0.12); }
.kids-mode-btn:disabled { opacity: 0.8; cursor: default; }
.theme-btn { width: 40px; height: 40px; border-radius: 999px; border: 1px solid rgba(255,255,255,0.2); background: rgba(255,255,255,0.08); color: #fff; cursor: pointer; display: inline-flex; align-items: center; justify-content: center; flex: 0 0 auto; transition: all .2s; }
.theme-btn:hover { border-color: #ffd24a; color: #ffd24a; transform: rotate(18deg) scale(1.06); }
.nav-custom {
  display: inline-flex; align-items: center; gap: 7px; white-space: nowrap;
  background: linear-gradient(135deg, #ff2a6e, #b5179e); color: #fff; border: 1px solid rgba(255,255,255,0.25);
  border-radius: 999px; padding: 9px 16px; font: inherit; font-size: 13px; font-weight: 800; cursor: pointer;
  box-shadow: 0 6px 20px rgba(255,42,110,0.35); transition: transform .15s, box-shadow .15s, filter .15s;
}
.nav-custom:hover { transform: translateY(-1px); filter: brightness(1.12); box-shadow: 0 10px 26px rgba(255,42,110,0.45); }
.nav-custom:active { transform: scale(.97); }
.lang-select { flex: 0 0 auto; }
.lang-select :deep(.sel-btn) { border-radius: 999px; min-height: 40px; font-size: 13px; padding: 8px 12px; }
.who { font-size: 13px; color: rgba(255,255,255,0.7); margin-right: 10px; }
.links a.admin-link { color: #ffd24a; font-weight: 900; }
.who-link { text-decoration: none; font-weight: 700; }
.who-link:hover { color: #05d9e8; }
.auth-link { border: 1px solid rgba(255,255,255,0.3); padding: 6px 14px; border-radius: 999px; background: transparent; color: inherit; transition: all .2s; }
.auth-link:hover { border-color: #ff2a6e; color: #ff2a6e; }
button.auth-link { cursor: pointer; font-family: inherit; font-size: 13px; }
button.auth-link:disabled { opacity: 0.45; cursor: not-allowed; }
</style>
