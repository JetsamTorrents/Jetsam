<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<template>
  <div class="party-page">
    <div class="party-card">
      <div v-if="loading" class="party-status">
        <div class="spinner"></div>
        <p>Opening watch party…</p>
      </div>
      <div v-else-if="error" class="party-status">
        <p class="party-err">{{ error }}</p>
        <router-link to="/" class="party-btn">Back to Jetsam</router-link>
      </div>
      <template v-else-if="party">
        <div class="party-head">
          <img v-if="party.poster" :src="party.poster" :alt="party.title" class="party-poster" />
          <div class="party-head-text">
            <span class="party-kicker"><i class="fa-solid fa-users"></i> Watch party</span>
            <h1>{{ party.title }}</h1>
            <p class="party-code-line">Code <strong>{{ party.code }}</strong></p>
            <p class="party-sub">
              {{ party.participants.length }} {{ party.participants.length === 1 ? "person" : "people" }} here ·
              <span :class="party.hostOnline ? 'dot-live' : 'dot-off'">{{ party.hostOnline ? "host online" : "host away" }}</span>
            </p>
          </div>
        </div>

        <ul class="party-people">
          <li v-for="p in party.participants" :key="p.pid">
            <span class="dot" :class="p.online ? 'dot-live' : 'dot-off'"></span>
            {{ p.name }}
            <em v-if="p.pid === party.hostPid">host</em>
          </li>
        </ul>

        <label class="party-name-label">
          Your name
          <input v-model="name" class="party-name" maxlength="40" placeholder="Guest" />
        </label>

        <button class="party-btn party-go" :disabled="joining" @click="join">
          <span v-if="joining" class="s-spin" aria-hidden="true"></span>
          {{ joining ? "Joining…" : "Join and watch" }}
        </button>
        <p class="party-hint">No account needed. You can watch and chat as a guest.</p>

        <button class="party-share" @click="copyLink"><i class="fa-solid fa-link"></i> Copy party link</button>
      </template>
    </div>
  </div>
</template>

<script setup>
import { ref, onMounted } from "vue";
import { useRoute, useRouter } from "vue-router";
import { getParty, joinParty, partyUrl } from "../utils/party";

const route = useRoute();
const router = useRouter();
const code = String(route.params.code || "").toUpperCase();
const party = ref(null);
const loading = ref(true);
const error = ref("");
const joining = ref(false);
const name = ref("");
try { name.value = localStorage.getItem("jetsam-party-name") || ""; } catch (_) {}

async function load() {
  loading.value = true; error.value = "";
  try {
    const j = await getParty(code);
    party.value = j.party;
  } catch (e) {
    error.value = e.message || "Party not found";
  } finally {
    loading.value = false;
  }
}

async function join() {
  if (joining.value || !party.value) return;
  joining.value = true;
  try {
    try { localStorage.setItem("jetsam-party-name", name.value.trim()); } catch (_) {}
    await joinParty(code, name.value.trim());
    const pid = party.value.itemKey;
    if (pid) {
      router.push(`/watch/${encodeURIComponent(pid)}/play?party=${encodeURIComponent(code)}`);
    } else {
      error.value = "This party has no playable title.";
    }
  } catch (e) {
    error.value = e.message || "Could not join";
  } finally {
    joining.value = false;
  }
}

async function copyLink() {
  try { await navigator.clipboard.writeText(partyUrl(code)); } catch (_) {}
}

onMounted(load);
</script>

<style scoped>
.party-page { min-height: 70vh; display: flex; align-items: center; justify-content: center; padding: 90px 16px 40px; }
.party-card { width: 100%; max-width: 460px; background: rgba(255,255,255,0.05); border: 1px solid rgba(255,255,255,0.12); border-radius: 18px; padding: 22px; }
.party-status { text-align: center; padding: 30px 0; display: flex; flex-direction: column; align-items: center; gap: 14px; }
.party-err { color: #ff6b83; }
.party-head { display: flex; gap: 16px; align-items: center; margin-bottom: 16px; }
.party-poster { width: 92px; height: 138px; object-fit: cover; border-radius: 10px; flex: 0 0 auto; }
.party-head-text h1 { font-size: 20px; margin: 4px 0 6px; }
.party-kicker { font-size: 12px; text-transform: uppercase; letter-spacing: 1px; color: #ff2a6e; font-weight: 800; }
.party-code-line { font-size: 13px; margin: 0 0 4px; opacity: 0.85; }
.party-code-line strong { letter-spacing: 3px; }
.party-sub { font-size: 12px; opacity: 0.7; margin: 0; }
.dot-live { color: #3ddc84; }
.dot-off { color: #888; }
.party-people { list-style: none; padding: 0; margin: 0 0 16px; display: flex; flex-wrap: wrap; gap: 8px 16px; font-size: 13px; }
.party-people li { display: flex; align-items: center; gap: 6px; }
.party-people .dot { width: 7px; height: 7px; border-radius: 50%; background: #888; display: inline-block; }
.party-people .dot-live { background: #3ddc84; }
.party-people .dot-off { background: #888; }
.party-people em { font-style: normal; font-size: 10px; background: #ff2a6e; color: #fff; padding: 1px 6px; border-radius: 6px; }
.party-name-label { display: block; font-size: 12px; opacity: 0.8; margin-bottom: 6px; }
.party-name { width: 100%; margin-top: 6px; padding: 10px 12px; border-radius: 10px; border: 1px solid rgba(255,255,255,0.2); background: rgba(0,0,0,0.3); color: inherit; font: inherit; box-sizing: border-box; }
.party-btn.party-go { width: 100%; margin-top: 14px; background: #ff2a6e; color: #fff; border: none; border-radius: 10px; padding: 13px; font: inherit; font-weight: 800; cursor: pointer; display: inline-flex; align-items: center; justify-content: center; gap: 8px; text-decoration: none; }
.party-btn.party-go:disabled { opacity: 0.6; cursor: progress; }
.party-btn { text-decoration: none; display: inline-flex; align-items: center; justify-content: center; }
.party-hint { font-size: 12px; opacity: 0.6; text-align: center; margin: 10px 0 0; }
@media (max-width: 520px) {
  .party-page { padding: 24px 12px 32px; align-items: flex-start; }
  .party-card { padding: 18px 16px; }
  .party-poster { width: 64px; height: 96px; }
  .party-head { gap: 12px; }
  .party-name { min-height: 48px; font-size: 16px; }
  .party-btn.party-go { min-height: 50px; }
  .party-share { min-height: 48px; }
}
.party-share { width: 100%; margin-top: 10px; background: transparent; color: inherit; border: 1px solid rgba(255,255,255,0.2); border-radius: 10px; padding: 10px; font: inherit; cursor: pointer; }
</style>
