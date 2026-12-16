<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<template>
  <span class="ia-root">
    <span class="ia-pill">
      <button type="button" class="ia-btn2" :class="{ 'like-on': myReaction === 1 }" @click="react(1)" :aria-label="t('likeWord')" :title="t('likeWord')">
        <i class="fa-solid fa-thumbs-up" aria-hidden="true"></i><span v-if="totals.likes" class="ia-count">{{ totals.likes }}</span>
      </button>
      <button type="button" class="ia-btn2" :class="{ 'dislike-on': myReaction === -1 }" @click="react(-1)" :aria-label="t('dislikeWord')" :title="t('dislikeWord')">
        <i class="fa-solid fa-thumbs-down" aria-hidden="true"></i><span v-if="totals.dislikes" class="ia-count">{{ totals.dislikes }}</span>
      </button>
      <span class="ia-divider" aria-hidden="true"></span>
      <button v-if="canSave" type="button" class="ia-btn2" :class="{ 'star-on': planned }" @click="togglePlan" :aria-label="saveLabel" :title="saveLabel">
        <i :class="planned ? 'fa-solid ' + saveIcon : 'fa-regular ' + saveIcon" aria-hidden="true"></i>
      </button>
      <button v-if="auth.user && itemKey" type="button" class="ia-btn2" @click="toggleSuggest" :aria-label="t('suggestToFriend')" :title="t('suggestToFriend')">
        <i class="fa-solid fa-paper-plane" aria-hidden="true"></i>
      </button>
    </span>
    <span v-if="iaMsg" class="ia-msg" role="status">{{ iaMsg }}</span>

    <span v-if="suggestOpen" class="ia-suggest">
      <span class="ia-suggest-title">{{ t("suggestToFriend") }}</span>
      <Select v-model="suggestTo" :options="friendOptions" :placeholder="t('friendsTitle')" aria-label="Friend" block />
      <input v-model="suggestNote" maxlength="300" :placeholder="t('suggestionNotePh')" />
      <button type="button" class="ia-send" :disabled="!suggestTo || suggesting" @click="sendSuggest">{{ t("sendSuggestion") }}</button>
      <span v-if="!friends.length" class="ia-msg">{{ t("addFriendsFirst") }}</span>
    </span>
  </span>
</template>

<script setup>
import { ref, computed, onMounted } from "vue";
import { useRouter } from "vue-router";
import { useAuth } from "../stores/auth";
import { t } from "../utils/i18n";
import Select from "./Select.vue";

const props = defineProps({ item: { type: Object, required: true } });
const auth = useAuth();
const router = useRouter();
const itemKey = computed(() => props.item?.publicId || "");
// Anime saves are "Plan to watch" (star); movies/TV saves are "Watch Later"
// (bookmark): same watchlist storage, kind decides the label.
const canSave = computed(() => !!auth.user && !!itemKey.value);
const canPlan = canSave;
const saveIcon = computed(() => (props.item?.kind === "anime" ? "fa-star" : "fa-bookmark"));
const saveLabel = computed(() => (props.item?.kind === "anime"
  ? (planned.value ? t("planned") : t("planAdd"))
  : (planned.value ? t("savedLater") : t("watchLater"))));

const myReaction = ref(0);
const totals = ref({ likes: 0, dislikes: 0 });
const planned = ref(false);
const iaMsg = ref("");
let msgTimer = null;
function showMsg(m) {
  iaMsg.value = m;
  if (msgTimer) clearTimeout(msgTimer);
  msgTimer = setTimeout(() => { iaMsg.value = ""; }, 3000);
}

async function loadReactions() {
  if (!itemKey.value) return;
  try {
    const r = await fetch(`/api/reactions?itemKey=${encodeURIComponent(itemKey.value)}`, { credentials: "include", cache: "no-store" });
    if (!r.ok) return;
    const j = await r.json();
    myReaction.value = Number(j.you) || 0;
    if (j.totals) totals.value = j.totals;
  } catch (_) {}
}
async function react(value) {
  if (!itemKey.value) return;
  if (!auth.user) { showMsg(t("signInToLike")); router.push("/auth"); return; }
  const next = myReaction.value === value ? 0 : value;
  try {
    const r = await fetch("/api/reactions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ itemKey: itemKey.value, kind: props.item.kind || null, value: next }),
    });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error || "failed");
    myReaction.value = next;
    if (j.totals) totals.value = j.totals;
  } catch (e) { showMsg(e.message || "failed"); }
}
async function loadPlanned() {
  if (!canPlan.value) return;
  try {
    const r = await fetch("/api/watchlist", { credentials: "include", cache: "no-store" });
    if (!r.ok) return;
    const j = await r.json();
    planned.value = (j.items || []).some((x) => x.item_key === itemKey.value);
  } catch (_) {}
}
async function togglePlan() {
  if (!canPlan.value) return;
  try {
    if (planned.value) {
      const r = await fetch(`/api/watchlist/${encodeURIComponent(itemKey.value)}`, { method: "DELETE", credentials: "include" });
      if (!r.ok) throw new Error("failed");
      planned.value = false;
      showMsg(props.item?.kind === "anime" ? t("removedPlan") : t("removedLater"));
    } else {
      const r = await fetch("/api/watchlist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ itemKey: itemKey.value, kind: props.item.kind || null, title: props.item.title || "", poster: props.item.poster || null }),
      });
      if (!r.ok) throw new Error("failed");
      planned.value = true;
      showMsg(props.item?.kind === "anime" ? t("addedPlan") : t("addedLater"));
    }
  } catch (e) { showMsg(e.message || "failed"); }
}

const suggestOpen = ref(false);
const friends = ref([]);
const friendOptions = computed(() => friends.value.map((f) => ({ value: f.id, label: f.username })));
const suggestTo = ref("");
const suggestNote = ref("");
const suggesting = ref(false);
async function toggleSuggest() {
  suggestOpen.value = !suggestOpen.value;
  if (suggestOpen.value && !friends.value.length) {
    try {
      const r = await fetch("/api/friends", { credentials: "include", cache: "no-store" });
      if (r.ok) friends.value = (await r.json()).friends || [];
    } catch (_) {}
  }
}
async function sendSuggest() {
  if (!suggestTo.value || suggesting.value) return;
  suggesting.value = true;
  try {
    const r = await fetch("/api/suggestions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ toUserId: Number(suggestTo.value), itemKey: itemKey.value, kind: props.item.kind || null, note: suggestNote.value.trim() }),
    });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error || "failed");
    suggestOpen.value = false;
    suggestNote.value = "";
    showMsg("Suggestion sent");
  } catch (e) { showMsg(e.message || "failed"); }
  finally { suggesting.value = false; }
}

onMounted(() => { loadReactions(); loadPlanned(); });
</script>

<style scoped>
.ia-root { position: relative; display: inline-flex; flex-direction: column; align-items: flex-start; gap: 8px; }
.ia-pill {
  display: inline-flex; align-items: center; gap: 2px;
  background: rgba(10,10,16,0.55); border: 1px solid rgba(255,255,255,0.16);
  border-radius: 999px; padding: 4px; backdrop-filter: blur(8px);
  box-shadow: 0 8px 24px rgba(0,0,0,0.35);
}
.ia-btn2 {
  display: inline-flex; align-items: center; gap: 6px;
  background: transparent; border: none; color: rgba(255,255,255,0.85);
  border-radius: 999px; padding: 8px 13px; font-size: 14px; line-height: 1;
  cursor: pointer; transition: background .15s, color .15s, transform .15s;
}
.ia-btn2:hover { background: rgba(255,255,255,0.12); transform: translateY(-1px); color: #fff; }
.ia-btn2:active { transform: scale(.94); }
.ia-btn2.like-on { background: rgba(255,42,110,0.22); color: #ff7aa0; box-shadow: inset 0 0 0 1px rgba(255,42,110,0.45); }
.ia-btn2.dislike-on { background: rgba(5,217,232,0.16); color: #05d9e8; box-shadow: inset 0 0 0 1px rgba(5,217,232,0.4); }
.ia-btn2.star-on { color: #ffd24a; background: rgba(255,210,74,0.16); box-shadow: inset 0 0 0 1px rgba(255,210,74,0.45); }
.ia-divider { width: 1px; height: 20px; background: rgba(255,255,255,0.18); margin: 0 3px; flex: 0 0 auto; }
.ia-count { font-size: 12px; font-weight: 800; }
.ia-msg { font-size: 13px; color: rgba(255,255,255,0.75); }
.ia-suggest {
  position: absolute; left: 0; top: calc(100% + 8px); z-index: 80;
  width: min(340px, 88vw); display: flex; flex-direction: column; gap: 9px;
  background: #171922; border: 1px solid rgba(255,255,255,0.14); border-radius: 16px;
  padding: 14px; box-shadow: 0 22px 60px rgba(0,0,0,0.65);
  animation: iaIn .2s ease both;
}
@keyframes iaIn { from { opacity: 0; transform: translateY(-4px); } to { opacity: 1; transform: none; } }
.ia-suggest-title { font-size: 13px; font-weight: 800; letter-spacing: 0.4px; }
.ia-send { background: #ff2a6e; color: #fff; border: none; border-radius: 999px; padding: 10px 18px; font: inherit; font-size: 13px; font-weight: 800; cursor: pointer; align-self: flex-end; }
.ia-send:hover { background: #ff5a8a; }
.ia-send:disabled { opacity: 0.45; cursor: not-allowed; }
</style>
