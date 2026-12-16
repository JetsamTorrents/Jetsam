<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<template>
  <div class="friends-page">
    <div class="friends-inner">
      <h1>{{ t("friendsTitle") }}</h1>

      <div v-if="!auth.user" class="friends-empty">
        <p>{{ t("friendsSignInPrompt") }}</p>
        <router-link to="/auth" class="friends-btn">{{ t("signIn") }}</router-link>
      </div>

      <template v-else>
        <section class="f-section">
          <h2>{{ t("findPeople") }}</h2>
          <form class="f-search" @submit.prevent="searchUsers">
            <input v-model="userQuery" maxlength="40" :placeholder="t('usernamePh')" />
            <button type="submit" class="friends-btn" :disabled="userQuery.trim().length < 2 || searching">{{ t("searchBtn") }}</button>
          </form>
          <p v-if="searchError" class="f-error">{{ searchError }}</p>
          <ul class="f-list" v-if="userResults.length">
            <li v-for="u in userResults" :key="u.id">
              <span class="f-name">{{ u.username }}</span>
              <button v-if="outgoingIds.has(u.id)" type="button" class="friends-btn ghost" disabled>{{ t("requestedWord") }}</button>
              <button v-else-if="friendIds.has(u.id)" type="button" class="friends-btn ghost" disabled>{{ t("friendsTitle") }}</button>
              <button v-else type="button" class="friends-btn" @click="sendRequest(u)">{{ t("addFriend") }}</button>
            </li>
          </ul>
        </section>

        <section class="f-section" v-if="incoming.length">
          <h2>{{ t("friendRequests") }}</h2>
          <ul class="f-list">
            <li v-for="u in incoming" :key="u.id">
              <span class="f-name">{{ u.username }}</span>
              <button type="button" class="friends-btn" @click="respond(u, 'accept')">{{ t("acceptWord") }}</button>
              <button type="button" class="friends-btn ghost" @click="respond(u, 'decline')">{{ t("declineWord") }}</button>
            </li>
          </ul>
        </section>

        <section class="f-section" v-if="outgoing.length">
          <h2>{{ t("sentRequests") }}</h2>
          <ul class="f-list">
            <li v-for="u in outgoing" :key="u.id">
              <span class="f-name">{{ u.username }}</span>
              <span class="f-status">{{ t("pendingWord") }}</span>
              <button type="button" class="friends-btn ghost" @click="removeFriend(u)">{{ t("cancelWord") }}</button>
            </li>
          </ul>
        </section>

        <section class="f-section">
          <h2>{{ t("yourFriends") }}</h2>
          <p v-if="!friends.length" class="f-hint">{{ t("noFriendsYet") }}</p>
          <ul class="f-list">
            <li v-for="f in friends" :key="f.id" class="f-friend">
              <span class="dot" :class="f.online ? 'dot-live' : 'dot-off'"></span>
              <span class="f-avatar" :style="{ background: avatarBg(f.username) }" aria-hidden="true">{{ (f.username || "?").slice(0, 1).toUpperCase() }}</span>
              <span class="f-name">{{ f.username }}<em v-if="f.watching" class="f-watching">{{ t("watchingNow", { title: f.watching }) }}</em></span>
              <button type="button" class="friends-btn" @click="togglePicker(f, 'party')">{{ t("btnWatchParty") }}</button>
              <button type="button" class="friends-btn ghost" @click="togglePicker(f, 'suggest')">{{ t("suggestToFriend") }}</button>
              <button type="button" class="friends-btn ghost" @click="removeFriend(f)">{{ t("removeWord") }}</button>
              <div v-if="pickerFor === f.id" class="f-picker">
                <form class="f-search" @submit.prevent="searchTitles(f)">
                  <input v-model="pickerQuery" maxlength="80" :placeholder="t('searchPh')" />
                  <button type="submit" class="friends-btn" :disabled="!pickerQuery.trim() || pickerBusy">{{ t("searchBtn") }}</button>
                </form>
                <input v-if="pickerMode === 'suggest'" v-model="pickerNote" class="f-note" maxlength="300" :placeholder="t('suggestionNotePh')" />
                <ul class="f-list" v-if="pickerResults.length">
                  <li v-for="it in pickerResults" :key="it.publicId">
                    <img v-if="it.poster" loading="lazy" :src="it.poster" alt="" class="f-poster" />
                    <span class="f-name">{{ it.title }}</span>
                    <button type="button" class="friends-btn" @click="pickTitle(f, it)">
                      {{ pickerMode === 'party' ? t("startPartyInvite") : t("sendSuggestion") }}
                    </button>
                  </li>
                </ul>
                <p v-if="pickerError" class="f-error">{{ pickerError }}</p>
              </div>
            </li>
          </ul>
        </section>

        <section class="f-section" v-if="inbox.length">
          <h2>{{ t("suggestionsForYou") }}</h2>
          <ul class="f-list">
            <li v-for="s in inbox" :key="s.id">
              <img v-if="s.poster" loading="lazy" :src="s.poster" alt="" class="f-poster" />
              <span class="f-name">{{ s.title }}<em class="f-watching">{{ t("sugFrom", { name: s.fromUsername }) }}<span v-if="s.note"> · “{{ s.note }}”</span></em></span>
              <button type="button" class="friends-btn" @click="watchSuggestion(s)">{{ t("homeWatch") }}</button>
              <button type="button" class="friends-btn ghost" @click="respondSuggestion(s, 'accept')">{{ t("acceptWord") }}</button>
              <button type="button" class="friends-btn ghost" @click="respondSuggestion(s, 'decline')">{{ t("declineWord") }}</button>
            </li>
          </ul>
        </section>

        <section class="f-section" v-if="outbox.length">
          <h2>{{ t("sentSuggestions") }}</h2>
          <ul class="f-list">
            <li v-for="s in outbox" :key="s.id">
              <img v-if="s.poster" loading="lazy" :src="s.poster" alt="" class="f-poster" />
              <span class="f-name">{{ s.title }}<em class="f-watching">{{ t("sugTo", { name: s.toUsername }) }}</em></span>
              <span class="f-status">{{ s.status }}</span>
              <button v-if="s.status === 'pending'" type="button" class="friends-btn ghost" @click="respondSuggestion(s, 'withdraw')">{{ t("withdrawWord") }}</button>
            </li>
          </ul>
        </section>
      </template>
    </div>
  </div>
</template>

<script setup>
import { ref, computed, onMounted } from "vue";
import { useRouter } from "vue-router";
import { useAuth } from "../stores/auth";
import { createParty as apiCreateParty } from "../utils/party";
import { t } from "../utils/i18n";

const auth = useAuth();
const router = useRouter();
const friends = ref([]);
const incoming = ref([]);
const outgoing = ref([]);
const inbox = ref([]);
const outbox = ref([]);
const userQuery = ref("");
const userResults = ref([]);
const searching = ref(false);
const searchError = ref("");
const pickerFor = ref(0);
const pickerMode = ref("party");
const pickerQuery = ref("");
const pickerNote = ref("");
const pickerResults = ref([]);
const pickerError = ref("");
const pickerBusy = ref(false);

const friendIds = computed(() => new Set(friends.value.map((f) => f.id)));
const outgoingIds = computed(() => new Set(outgoing.value.map((u) => u.id)));
function avatarBg(name) {
  const hues = [[330, 350], [190, 205], [270, 290], [140, 160], [20, 40]];
  let h = 0;
  for (const c of String(name || "")) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const [a, b] = hues[h % hues.length];
  return `linear-gradient(135deg, hsl(${a} 85% 55%), hsl(${b} 85% 45%))`;
}

async function api(url, opts = {}) {
  const r = await fetch(url, { credentials: "include", cache: "no-store", ...opts });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || "request failed");
  return j;
}
function jsonBody(obj) {
  return { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(obj) };
}
async function loadAll() {
  try {
    const [f, ib, ob] = await Promise.all([
      api("/api/friends"),
      api("/api/suggestions?box=inbox"),
      api("/api/suggestions?box=outbox"),
    ]);
    friends.value = f.friends || [];
    incoming.value = f.incoming || [];
    outgoing.value = f.outgoing || [];
    inbox.value = ib.suggestions || [];
    outbox.value = ob.suggestions || [];
  } catch (_) {}
}
async function searchUsers() {
  searchError.value = "";
  searching.value = true;
  try {
    const j = await api(`/api/users?q=${encodeURIComponent(userQuery.value.trim())}`);
    userResults.value = j.users || [];
    if (!userResults.value.length) searchError.value = t("noOneFound");
  } catch (e) { searchError.value = e.message; }
  finally { searching.value = false; }
}
async function sendRequest(u) {
  try {
    await api("/api/friends/request", jsonBody({ userId: u.id }));
    await loadAll();
  } catch (e) { searchError.value = e.message; }
}
async function respond(u, action) {
  try {
    await api("/api/friends/respond", jsonBody({ userId: u.id, action }));
    await loadAll();
  } catch (_) {}
}
async function removeFriend(u) {
  try {
    await api(`/api/friends/${encodeURIComponent(u.id)}`, { method: "DELETE" });
    await loadAll();
  } catch (_) {}
}
function togglePicker(f, mode) {
  if (pickerFor.value === f.id && pickerMode.value === mode) { pickerFor.value = 0; return; }
  pickerFor.value = f.id;
  pickerMode.value = mode;
  pickerResults.value = [];
  pickerError.value = "";
  pickerQuery.value = "";
  pickerNote.value = "";
}
async function searchTitles(f) {
  pickerError.value = "";
  pickerBusy.value = true;
  try {
    const j = await api(`/api/search?q=${encodeURIComponent(pickerQuery.value.trim())}&kind=all`);
    const all = [...(j.movie || []), ...(j.tv || []), ...(j.anime || [])].filter((x) => x.publicId);
    pickerResults.value = all.slice(0, 12);
    if (!all.length) pickerError.value = "Nothing found for that search.";
  } catch (e) { pickerError.value = e.message; }
  finally { pickerBusy.value = false; }
}
function pickTarget(item) {
  // Grouped shows play their first episode; direct items play themselves.
  if (item.episodeList && item.episodeList.length) {
    const num = (e) => (e.episode == null ? 9999 : Number(e.episode) || 0);
    const first = [...item.episodeList].sort((a, b) => (Number(a.season) || 0) - (Number(b.season) || 0) || num(a) - num(b))[0];
    if (first?.publicId) return { id: first.publicId, title: first.title || item.title, ep: first.fileEpisode || 0 };
  }
  return { id: item.publicId, title: item.title, ep: item.fileEpisode || 0 };
}
async function pickTitle(f, item) {
  pickerError.value = "";
  pickerBusy.value = true;
  try {
    if (pickerMode.value === "suggest") {
      await api("/api/suggestions", jsonBody({ toUserId: f.id, itemKey: item.publicId, kind: item.kind || null, note: pickerNote.value.trim() }));
      pickerFor.value = 0;
      await loadAll();
      return;
    }
    const target = pickTarget(item);
    const j = await apiCreateParty({
      itemKey: target.id,
      kind: item.kind || null,
      title: target.title || item.title,
      poster: item.poster || null,
    });
    const code = j.party && j.party.code;
    if (!code) throw new Error("party failed");
    try { await api(`/api/party/${encodeURIComponent(code)}/invite`, jsonBody({ toUserId: f.id })); } catch (_) {}
    const suffix = target.ep ? `?ep=${target.ep}&party=${encodeURIComponent(code)}` : `?party=${encodeURIComponent(code)}`;
    router.push(`/watch/${encodeURIComponent(target.id)}/play${suffix}`);
  } catch (e) { pickerError.value = e.message || "failed"; }
  finally { pickerBusy.value = false; }
}
async function respondSuggestion(s, action) {
  try {
    await api(`/api/suggestions/${encodeURIComponent(s.id)}/respond`, jsonBody({ action }));
    await loadAll();
  } catch (_) {}
}
async function watchSuggestion(s) {
  try { await api(`/api/suggestions/${encodeURIComponent(s.id)}/respond`, jsonBody({ action: "watched" })); } catch (_) {}
  router.push(`/watch/${encodeURIComponent(s.itemKey)}/play`);
}
onMounted(async () => {
  try { await auth.fetchMe(); } catch (_) {}
  if (auth.user) loadAll();
});
</script>

<style scoped>
.friends-page { min-height: 80vh; background: #000; padding: 40px 0 80px; }
.friends-inner { max-width: 760px; margin: 0 auto; padding: 0 24px; }
.friends-inner h1 { font-size: clamp(26px, 4vw, 38px); font-weight: 900; margin: 0 0 24px; }
.f-section { margin-bottom: 34px; }
.f-section h2 { font-size: 18px; font-weight: 800; margin: 0 0 14px; border-left: 4px solid #ff2a6e; padding-left: 12px; }
.f-search { display: flex; gap: 8px; margin-bottom: 12px; }
.f-search input, .f-note { flex: 1; min-width: 0; background: rgba(255,255,255,0.08); border: 1px solid rgba(255,255,255,0.2); border-radius: 10px; padding: 11px 14px; color: #fff; font: inherit; font-size: 14px; }
.f-note { width: 100%; box-sizing: border-box; margin-bottom: 12px; }
.friends-btn { background: #ff2a6e; color: #fff; border: none; border-radius: 999px; padding: 9px 18px; font: inherit; font-size: 13px; font-weight: 800; cursor: pointer; text-decoration: none; white-space: nowrap; }
.friends-btn.ghost { background: rgba(255,255,255,0.08); border: 1px solid rgba(255,255,255,0.22); color: #fff; }
.friends-btn:disabled { opacity: 0.5; cursor: not-allowed; }
.f-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
.f-list > li { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; background: rgba(255,255,255,0.04); border: 1px solid rgba(255,255,255,0.09); border-radius: 12px; padding: 10px 14px; }
.f-name { flex: 1; min-width: 140px; font-weight: 700; }
.f-avatar { width: 36px; height: 36px; border-radius: 50%; display: inline-flex; align-items: center; justify-content: center; font-size: 15px; font-weight: 900; color: #fff; flex: 0 0 auto; box-shadow: 0 4px 14px rgba(0,0,0,0.45); }
.f-watching { display: block; font-style: normal; font-size: 12px; color: rgba(255,255,255,0.55); font-weight: 500; }
.f-status { font-size: 12px; color: rgba(255,255,255,0.6); }
.f-poster { width: 34px; height: 51px; object-fit: cover; border-radius: 6px; flex: 0 0 auto; }
.dot { width: 8px; height: 8px; border-radius: 50%; flex: 0 0 auto; }
.dot-live { background: #3ddc84; }
.dot-off { background: #666; }
.f-picker { width: 100%; margin-top: 6px; }
.f-hint, .f-error { color: rgba(255,255,255,0.6); font-size: 14px; }
.f-error { color: #ff5a7a; }
.friends-empty { display: flex; flex-direction: column; align-items: flex-start; gap: 14px; color: rgba(255,255,255,0.75); }
</style>
