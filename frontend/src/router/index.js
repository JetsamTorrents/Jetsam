/* SPDX-License-Identifier: GPL-3.0-or-later */
import { createRouter, createWebHistory } from "vue-router";

const Home = () => import("../views/Home.vue");
const Watch = () => import("../views/Watch.vue");
const Show = () => import("../views/Show.vue");
const Legal = () => import("../views/Legal.vue");
const Search = () => import("../views/Search.vue");
const Auth = () => import("../views/Auth.vue");
const Party = () => import("../views/Party.vue");
const Browse = () => import("../views/Browse.vue");
const Friends = () => import("../views/Friends.vue");
const Leaderboard = () => import("../views/Leaderboard.vue");
const Account = () => import("../views/Account.vue");
const Admin = () => import("../views/Admin.vue");
const Discord = () => import("../views/Discord.vue");
const Sports = () => import("../views/Sports.vue");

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
    { path: "/discord", name: "discord", component: Discord },
    { path: "/sports", name: "sports", component: Sports },
    { path: "/browse/:kind", name: "browse", component: Browse },
    { path: "/:pathMatch(.*)*", name: "notfound", component: Home },
  ],
  scrollBehavior(to, from, savedPosition) {
    if (savedPosition) return savedPosition;
    if (to.hash) return { el: to.hash, top: 76, behavior: "smooth" };
    return { top: 0 };
  },
});

router.afterEach((to) => {
  const titles = {
    home: "Jetsam: Movies, TV and Anime Index",
    search: "Search · Jetsam",
    auth: "Sign in · Jetsam",
    account: "Account · Jetsam",
    friends: "Friends · Jetsam",
    leaderboard: "Leaderboard · Jetsam",
    admin: "Admin · Jetsam",
    discord: "Discord · Jetsam",
    sports: "Sports · Jetsam",
    party: "Watch party · Jetsam",
    customplay: "Custom torrent · Jetsam",
    legal: "Legal · Jetsam",
  };
  let title = titles[to.name];
  if (!title && to.name === "browse") {
    const kind = String(to.params.kind || "");
    title = kind ? kind.charAt(0).toUpperCase() + kind.slice(1) + " · Jetsam" : "Jetsam";
  }
  document.title = title || "Jetsam";
});

export default router;
