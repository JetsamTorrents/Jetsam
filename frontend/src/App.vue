<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<template>
  <div class="app">
    <div v-if="isHttp" class="http-banner" role="alert">
      <i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i>
      <span><strong>{{ t("httpWarn") }}</strong> {{ t("httpWarnSub") }}</span>
    </div>
    <div v-if="siteMaintenance && !(auth.user && auth.user.isAdmin)" class="site-maint" role="alert">{{ t("adminMaintenanceDesc") }}</div>
    <div v-if="siteAnnouncement && !announceDismissed" class="site-announce" role="status">
      <span>{{ siteAnnouncement }}</span>
      <button type="button" @click="dismissAnnouncement" aria-label="Dismiss">×</button>
    </div>
    <Navbar v-if="!isPopout" />
    <router-view />
    <footer v-if="!isPopout" class="site-footer">
      <span>Jetsam</span>
      <router-link to="/discord">Discord</router-link>
      <span class="foot-disclaimer">Torrent metadata index. Media is assembled from public peers on demand and is not permanently hosted. Jetsam is free: no subscriptions, no payments, no ads, and we will never ask for payment details or your password by email or message. Beware impostor sites using the Jetsam name; the official domain is jetsam.of.to.</span>
      <router-link to="/terms">{{ t("footTerms") }}</router-link>
      <router-link to="/privacy">{{ t("footPrivacy") }}</router-link>
      <router-link to="/dmca">{{ t("footDmca") }}</router-link>
      <router-link to="/legal">{{ t("footLegal") }}</router-link>
      <a href="mailto:legal@jetsam.of.to">{{ t("footContact") }}</a>
    </footer>
    <div v-if="!isPopout && invites.length" class="invite-stack">
      <div v-for="inv in invites" :key="inv.id" class="invite-card">
        <div class="invite-text">
          <strong>{{ inv.fromUsername }}</strong> invited you to watch <strong>{{ inv.title }}</strong>
        </div>
        <div class="invite-btns">
          <button type="button" class="invite-join" @click="joinInvite(inv)">Join</button>
          <button type="button" class="invite-dismiss" @click="dismissInvite(inv)">Dismiss</button>
        </div>
      </div>
    </div>
  </div>
</template>
<script setup>
import { ref, computed, watch, onMounted, onUnmounted } from "vue";
import { useRoute, useRouter } from "vue-router";
import Navbar from "./components/Navbar.vue";
import { t } from "./utils/i18n";
import { useAuth } from "./stores/auth";

const route = useRoute();
const router = useRouter();
const auth = useAuth();
const isHttp = ref(window.location.protocol === "http:");
// Popout windows (Picture-in-Picture fallback) load the player with ?popup=1.
// Hide the app shell so the detached window is just the player.
const isPopout = computed(() => ["1", "true"].includes(String(route.query.popup || "")));

// Admin-controlled site settings (announcement banner, maintenance notice).
const siteAnnouncement = ref("");
const siteMaintenance = ref(false);
const announceDismissed = ref(false);
function dismissAnnouncement() {
  announceDismissed.value = true;
  try { localStorage.setItem("jetsam-announce-dismissed", siteAnnouncement.value); } catch (_) {}
}
onMounted(async () => {
  try {
    const r = await fetch("/api/site-settings", { cache: "no-store" });
    if (!r.ok) return;
    const s = await r.json();
    siteAnnouncement.value = String(s.announcement || "");
    siteMaintenance.value = !!s.maintenance;
    try { announceDismissed.value = !!siteAnnouncement.value && localStorage.getItem("jetsam-announce-dismissed") === siteAnnouncement.value; } catch (_) {}
  } catch (_) {}
});

// Party invites from friends, polled while signed in.
const invites = ref([]);
let inviteTimer = null;
async function pollInvites() {
  if (!auth.user) { invites.value = []; return; }
  try {
    const r = await fetch("/api/party/invites", { credentials: "include", cache: "no-store" });
    if (!r.ok) return;
    invites.value = (await r.json()).invites || [];
  } catch (_) {}
}
async function respondInvite(inv, action) {
  try {
    await fetch(`/api/party/invites/${encodeURIComponent(inv.id)}/respond`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ action }),
    });
  } catch (_) {}
  invites.value = invites.value.filter((x) => x.id !== inv.id);
}
async function joinInvite(inv) {
  await respondInvite(inv, "accept");
  if (inv.itemKey) router.push(`/watch/${encodeURIComponent(inv.itemKey)}/play?party=${encodeURIComponent(inv.code)}`);
  else if (inv.customId) router.push(`/custom/${encodeURIComponent(inv.customId)}?party=${encodeURIComponent(inv.code)}`);
  else router.push(`/party/${encodeURIComponent(inv.code)}`);
}
async function dismissInvite(inv) { await respondInvite(inv, "decline"); }
watch(() => auth.user, (u) => {
  if (inviteTimer) { clearInterval(inviteTimer); inviteTimer = null; }
  if (u) {
    pollInvites();
    inviteTimer = setInterval(pollInvites, 20000);
  } else {
    invites.value = [];
  }
}, { immediate: true });
onUnmounted(() => { if (inviteTimer) clearInterval(inviteTimer); });
</script>
<style>
@import "./main.css";
.site-footer { display: flex; flex-wrap: wrap; gap: 10px 20px; align-items: center; justify-content: center; padding: 22px 16px 30px; border-top: 1px solid rgba(255,255,255,0.08); color: rgba(255,255,255,0.55); font-size: 13px; }
.site-footer span { font-weight: 900; letter-spacing: 3px; color: rgba(255,255,255,0.75); }
.site-footer .foot-disclaimer { font-weight: 400; letter-spacing: 0; font-size: 12px; color: rgba(255,255,255,0.45); flex-basis: 100%; text-align: center; }
.site-footer a { color: rgba(255,255,255,0.55); }
.site-footer a:hover { color: #05d9e8; }
.http-banner { background: #b91c1c; color: #fff; display: flex; gap: 12px; align-items: flex-start; justify-content: center; padding: 12px 18px; font-size: 14px; line-height: 1.45; }
.http-banner i { margin-top: 2px; font-size: 18px; flex: 0 0 auto; }
.http-banner strong { font-weight: 900; }
.site-maint { background: #92400e; color: #fff; padding: 10px 16px; font-size: 13.5px; font-weight: 700; text-align: center; }
.site-announce { display: flex; align-items: center; justify-content: center; gap: 14px; background: linear-gradient(90deg, #ff2a6e, #b5179e); color: #fff; padding: 10px 16px; font-size: 14px; font-weight: 700; text-align: center; }
.site-announce button { background: rgba(255,255,255,0.18); border: 1px solid rgba(255,255,255,0.4); color: #fff; width: 32px; height: 32px; border-radius: 999px; font-size: 17px; line-height: 1; cursor: pointer; flex: 0 0 auto; }
.invite-stack { position: fixed; left: 16px; bottom: 16px; z-index: 300; display: flex; flex-direction: column; gap: 10px; max-width: min(360px, calc(100vw - 32px)); }
.invite-card { background: #171922; border: 1px solid rgba(255,42,110,0.45); border-left: 4px solid #ff2a6e; border-radius: 14px; padding: 14px 16px; box-shadow: 0 18px 50px rgba(0,0,0,0.6); animation: inviteIn .35s ease both; }
@keyframes inviteIn { from { opacity: 0; transform: translateY(14px); } to { opacity: 1; transform: none; } }
.invite-text { font-size: 14px; line-height: 1.45; margin-bottom: 10px; }
.invite-btns { display: flex; gap: 8px; }
.invite-join { background: #ff2a6e; color: #fff; border: none; border-radius: 999px; padding: 8px 18px; font: inherit; font-size: 13px; font-weight: 800; cursor: pointer; }
.invite-dismiss { background: rgba(255,255,255,0.08); border: 1px solid rgba(255,255,255,0.22); color: #fff; border-radius: 999px; padding: 8px 16px; font: inherit; font-size: 13px; font-weight: 700; cursor: pointer; }
</style>
