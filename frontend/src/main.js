import { createApp } from "vue";
import { createRouter, createWebHistory } from "vue-router";
import { createPinia } from "pinia";
import App from "./App.vue";
import Home from "./views/Home.vue";
import Watch from "./views/Watch.vue";
import Show from "./views/Show.vue";
import Legal from "./views/Legal.vue";
import Search from "./views/Search.vue";
import Auth from "./views/Auth.vue";
import Party from "./views/Party.vue";
import Browse from "./views/Browse.vue";
import Friends from "./views/Friends.vue";
import Leaderboard from "./views/Leaderboard.vue";
import Account from "./views/Account.vue";
import Admin from "./views/Admin.vue";

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: "/", name: "home", component: Home },
    { path: "/show/:id", name: "show", component: Show },
    { path: "/watch/:id/play", name: "play", component: Watch },
    { path: "/watch/:id", name: "watch", component: Watch },
    { path: "/search", name: "search", component: Search },
    { path: "/legal", name: "legal", component: Legal },
    { path: "/privacy", name: "privacy", component: Legal },
    { path: "/terms", name: "terms", component: Legal },
    { path: "/dmca", name: "dmca", component: Legal },
    { path: "/auth", name: "auth", component: Auth },
    { path: "/party/:code", name: "party", component: Party },
    { path: "/custom/:id", name: "customplay", component: Watch },
    { path: "/friends", name: "friends", component: Friends },
    { path: "/leaderboard", name: "leaderboard", component: Leaderboard },
    { path: "/account", name: "account", component: Account },
    { path: "/admin", name: "admin", component: Admin },
    { path: "/browse/:kind", name: "browse", component: Browse },
    { path: "/:pathMatch(.*)*", name: "notfound", component: Home },
  ],
  scrollBehavior(to, from, savedPosition) {
    if (savedPosition) return savedPosition;
    if (to.hash) return { el: to.hash, top: 76, behavior: "smooth" };
    return { top: 0 };
  },
});

// Reset the tab title on every navigation. Detail pages (show/watch/play,
// browse, search, legal) overwrite this with the real title via setPageMeta
// once their data loads; pages that set nothing of their own (home, friends,
// account...) get their proper title here, so a movie title can never linger
// after navigating back home. Never use the raw route id as a title: it is a
// catalogue slug, not a name.
router.afterEach((to) => {
  const titles = {
    home: "Jetsam: Movies, TV and Anime Index",
    search: "Search · Jetsam",
    auth: "Sign in · Jetsam",
    account: "Account · Jetsam",
    friends: "Friends · Jetsam",
    leaderboard: "Leaderboard · Jetsam",
    admin: "Admin · Jetsam",
    party: "Watch party · Jetsam",
    customplay: "Custom torrent · Jetsam",
    legal: "Legal · Jetsam",
  };
  let title = titles[to.name];
  if (!title && to.name === "browse") {
    const kind = String(to.params.kind || "");
    title = kind ? `${kind.charAt(0).toUpperCase()}${kind.slice(1)} · Jetsam` : "Jetsam";
  }
  document.title = title || "Jetsam";
});

function initTheme() {
  let saved = null;
  try { saved = localStorage.getItem("jetsam-theme"); } catch (_) {}
  const light = saved ? saved === "light" : window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches;
  document.documentElement.classList.toggle("light", !!light);
  document.documentElement.style.colorScheme = light ? "light" : "dark";
}
initTheme();
import { applyDeviceClass } from "./utils/device.js";
applyDeviceClass();

const app = createApp(App);
app.use(createPinia());
app.use(router);
app.mount("#app");
window.__jetsamBooted = true;
if (window.__jetsamLegacyTimer) clearTimeout(window.__jetsamLegacyTimer);
const legacyFallback = document.getElementById("legacy-fallback");
if (legacyFallback) legacyFallback.style.display = "none";
