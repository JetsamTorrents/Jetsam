<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<template>
  <!-- Teleported to <body>: rendered inside <header class="nav">, whose
       backdrop-filter would otherwise trap position:fixed descendants
       into the navbar box (modal stuck at the top of the screen). -->
  <Teleport to="body">
  <div v-if="open" class="ct-overlay" @click.self="close" @keydown.esc="close">
    <div class="ct-modal">
      <div class="ct-head">
        <h2><i class="fa-solid fa-magnet" aria-hidden="true"></i> {{ t("customTorrent") }}</h2>
        <button type="button" class="ct-close" aria-label="Close" @click="close">×</button>
      </div>
      <template v-if="auth.user">
        <p class="ct-note">{{ t("customNote") }}</p>
        <input v-model="title" class="ct-input" :placeholder="t('customTitlePh')" maxlength="200" />
        <textarea v-model="magnet" ref="magnetInput" class="ct-input" :placeholder="t('customMagnetPh')" spellcheck="false" rows="2" aria-label="Magnet link"></textarea>
        <button type="button" class="ct-play" :disabled="busy || !magnet.trim()" @click="submitMagnet">
          <i class="fa-solid fa-play" aria-hidden="true"></i> {{ t("customUseLink") }}
        </button>
        <div class="ct-or">or</div>
        <label class="ct-file-label" :class="{ drag: drag }" @dragover.prevent="drag = true" @dragleave="drag = false" @drop.prevent="onDrop">
          <i class="fa-solid fa-file-arrow-up" aria-hidden="true"></i>
          {{ fileObj ? fileObj.name : t("customUseFile") }}
          <input type="file" accept=".torrent,application/x-bittorrent" @change="onFile" />
        </label>
        <button type="button" class="ct-play alt" :disabled="busy || !fileObj" @click="submitFile">
          <i class="fa-solid fa-play" aria-hidden="true"></i> {{ t("customUseFile") }}
        </button>
      </template>
      <div v-else class="ct-login">
        <p class="ct-note">Sign in is required to use custom torrents.</p>
        <router-link to="/auth" class="ct-play" @click="close">{{ t("signIn") }}</router-link>
      </div>
      <p v-if="error" class="ct-error">{{ error }}</p>
    </div>
  </div>
  </Teleport>
</template>

<script setup>
import { ref, watch, nextTick } from "vue";
import { useRouter } from "vue-router";
import { useAuth } from "../stores/auth";
import { t } from "../utils/i18n";

const props = defineProps({ open: { type: Boolean, default: false } });
const emit = defineEmits(["update:open"]);
const router = useRouter();
const auth = useAuth();
const magnet = ref("");
const magnetInput = ref(null);
const title = ref("");
const fileObj = ref(null);
const busy = ref(false);
const error = ref("");
const drag = ref(false);

watch(() => props.open, (v) => {
  if (v) {
    error.value = "";
    nextTick(() => { try { magnetInput.value && magnetInput.value.focus(); } catch (_) {} });
  }
});
function close() { emit("update:open", false); }
function onFile(e) {
  error.value = "";
  fileObj.value = (e.target.files && e.target.files[0]) || null;
  if (fileObj.value && !title.value) title.value = fileObj.value.name.replace(/\.torrent$/i, "");
}
function onDrop(e) {
  drag.value = false;
  const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
  if (!f) return;
  error.value = "";
  fileObj.value = f;
  if (!title.value) title.value = f.name.replace(/\.torrent$/i, "");
}
async function submitMagnet() {
  error.value = "";
  const m = magnet.value.trim();
  if (!/^magnet:\?xt=urn:btih:/i.test(m)) { error.value = "That doesn’t look like a magnet link."; return; }
  busy.value = true;
  try {
    const r = await fetch("/api/custom", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ magnet: m, title: title.value.trim() || undefined, kind: "movie" }),
    });
    const j = await r.json();
    if (!r.ok || !j.source?.id) throw new Error(j.error || "could not accept torrent");
    close();
    router.push(`/custom/${encodeURIComponent(j.source.id)}`);
  } catch (e) { error.value = e.message || "could not accept torrent"; }
  finally { busy.value = false; }
}
async function submitFile() {
  error.value = "";
  if (!fileObj.value) return;
  busy.value = true;
  try {
    const ttl = encodeURIComponent(title.value.trim() || fileObj.value.name.replace(/\.torrent$/i, ""));
    const r = await fetch(`/api/custom/torrent?title=${ttl}&kind=movie`, {
      method: "POST",
      headers: { "Content-Type": "application/x-bittorrent" },
      credentials: "include",
      body: fileObj.value,
    });
    const j = await r.json();
    if (!r.ok || !j.source?.id) throw new Error(j.error || "could not accept torrent");
    close();
    router.push(`/custom/${encodeURIComponent(j.source.id)}`);
  } catch (e) { error.value = e.message || "could not accept torrent"; }
  finally { busy.value = false; }
}
</script>

<style scoped>
.ct-overlay { position: fixed; inset: 0; z-index: 400; background: rgba(0,0,0,0.72); backdrop-filter: blur(6px); display: flex; align-items: center; justify-content: center; padding: 18px; }
.ct-modal { width: min(520px, 100%); max-height: calc(100dvh - 36px); overflow-y: auto; background: #14151c; color: #fff; border: 1px solid rgba(255,42,110,0.35); border-radius: 18px; padding: 22px; display: flex; flex-direction: column; gap: 12px; box-shadow: 0 24px 80px rgba(0,0,0,0.7), 0 0 0 1px rgba(5,217,232,0.12); animation: ctIn .25s ease both; }
@keyframes ctIn { from { opacity: 0; transform: translateY(10px) scale(.98); } to { opacity: 1; transform: none; } }
.ct-head { display: flex; align-items: center; justify-content: space-between; }
.ct-head h2 { margin: 0; font-size: 20px; }
.ct-head h2 i { color: #ff2a6e; margin-right: 6px; }
.ct-close { background: transparent; border: none; color: #fff; font-size: 26px; cursor: pointer; line-height: 1; }
.ct-note { margin: 0; font-size: 13px; color: rgba(255,255,255,0.6); }
.ct-login { display: flex; flex-direction: column; gap: 12px; align-items: stretch; }
.ct-input { width: 100%; box-sizing: border-box; font: inherit; }
textarea.ct-input { resize: vertical; min-height: 44px; }
.ct-play { background: #ff2a6e; color: #fff; border: none; border-radius: 999px; padding: 13px; font: inherit; font-weight: 800; cursor: pointer; display: inline-flex; align-items: center; justify-content: center; gap: 8px; }
.ct-play:hover { background: #ff5a8a; }
.ct-play:disabled { opacity: 0.45; cursor: not-allowed; }
.ct-play.alt { background: rgba(255,255,255,0.1); border: 1px solid rgba(255,255,255,0.25); }
.ct-or { text-align: center; color: rgba(255,255,255,0.45); font-size: 13px; }
.ct-file-label { display: flex; align-items: center; justify-content: center; gap: 8px; border: 1px dashed rgba(255,255,255,0.3); border-radius: 14px; padding: 16px; cursor: pointer; font-weight: 700; font-size: 14px; text-align: center; word-break: break-all; transition: border-color .15s, background .15s; }
.ct-file-label:hover { border-color: rgba(255,42,110,0.6); }
.ct-file-label.drag { border-color: #ff2a6e; background: rgba(255,42,110,0.12); }
.ct-file-label input { display: none; }
.ct-error { color: #ff5a7a; margin: 0; font-size: 14px; }
</style>
