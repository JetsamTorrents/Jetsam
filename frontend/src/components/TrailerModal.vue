<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<template>
  <Teleport to="body">
    <div v-if="open" class="tm-overlay" @click.self="close">
      <div class="tm-modal" role="dialog" aria-modal="true" :aria-label="title || 'Trailer'">
        <div class="tm-head">
          <span class="tm-title"><i class="fa-solid fa-clapperboard" aria-hidden="true"></i> {{ title || "Trailer" }}</span>
          <button type="button" class="tm-close" aria-label="Close trailer" @click="close">×</button>
        </div>
        <div class="tm-frame" :class="{ ready: state === 'ready' }">
          <video
            v-if="state === 'ready' && fileUrl"
            ref="videoEl"
            class="tm-video"
            :src="fileUrl"
            controls
            autoplay
            playsinline
            preload="auto"
          ></video>
          <div v-else class="tm-loading">
            <div class="spinner"></div>
            <span>{{ state === 'error' ? errorText : preparingText }}</span>
            <button v-if="state === 'error'" type="button" class="tm-retry" @click="startLoad">{{ t("tryAgain") }}</button>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<script setup>
import { ref, computed, watch, onBeforeUnmount } from "vue";
import { t } from "../utils/i18n";

const props = defineProps({
  open: { type: Boolean, default: false },
  trailerUrl: { type: String, default: "" },
  title: { type: String, default: "" },
  publicId: { type: String, default: "" },
});
const emit = defineEmits(["update:open"]);
const state = ref("idle"); // idle | preparing | ready | error
const fileUrl = ref("");
const errorText = ref("");
const videoEl = ref(null);
const preparingText = ref("Preparing trailer…");
let pollTimer = null;
let startedAt = 0;

const videoId = computed(() => {
  const u = String(props.trailerUrl || "");
  const m = u.match(/[?&]v=([A-Za-z0-9_-]{6,20})/) || u.match(/youtu\.be\/([A-Za-z0-9_-]{6,20})/) || u.match(/embed\/([A-Za-z0-9_-]{6,20})/);
  return m ? m[1] : "";
});
function trailerFileUrl(id) {
  const publicId = String(props.publicId || "");
  return `/api/trailer/${encodeURIComponent(id)}/file${publicId ? `?publicId=${encodeURIComponent(publicId)}` : ""}`;
}
function stopPoll() {
  if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
}
function close() {
  stopPoll();
  if (videoEl.value) { try { videoEl.value.pause(); } catch (_) {} }
  fileUrl.value = "";
  state.value = "idle";
  emit("update:open", false);
}
function onKey(e) { if (e.key === "Escape") close(); }
async function pollOnce(id) {
  try {
    const publicId = String(props.publicId || "");
    const suffix = publicId ? `?publicId=${encodeURIComponent(publicId)}` : "";
    const r = await fetch(`/api/trailer/${encodeURIComponent(id)}/status${suffix}`, { credentials: "include", cache: "no-store" });
    const j = await r.json();
    if (!props.open) return;
    if (j.status === "ready") {
      stopPoll();
      fileUrl.value = j.url || trailerFileUrl(id);
      state.value = "ready";
    } else if (j.status === "error") {
      stopPoll();
      state.value = "error"; errorText.value = t("trailerFail");
    } else {
      preparingText.value = (Date.now() - startedAt > 10000) ? t("trailerStillPreparing") : t("trailerPreparing");
    }
  } catch (_) {}
}
async function startLoad() {
  const id = videoId.value;
  if (!id) { state.value = "error"; errorText.value = t("trailerNone"); return; }
  state.value = "preparing";
  preparingText.value = t("trailerPreparing");
  startedAt = Date.now();
  stopPoll();
  try {
    const r = await fetch("/api/trailer", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ id, publicId: props.publicId || "" }),
    });
    const j = await r.json().catch(() => ({}));
    if (!props.open) return;
    if (j.status === "ready") {
      fileUrl.value = j.url || trailerFileUrl(id);
      state.value = "ready";
      return;
    }
    if (!r.ok && j.status !== "downloading") throw new Error(j.error || "failed");
  } catch (_) {
    if (props.open) { state.value = "error"; errorText.value = t("trailerFail"); }
    stopPoll();
    return;
  }
  pollTimer = setInterval(() => pollOnce(id), 1500);
  pollOnce(id);
  // Give up after ~2 minutes of preparing.
  setTimeout(() => {
    if (props.open && state.value === "preparing") {
      stopPoll();
      state.value = "error"; errorText.value = t("trailerFail");
    }
  }, 120000);
}
watch(() => props.open, (v) => {
  if (v) {
    document.addEventListener("keydown", onKey);
    startLoad();
  } else {
    document.removeEventListener("keydown", onKey);
    stopPoll();
    state.value = "idle";
    fileUrl.value = "";
  }
});
onBeforeUnmount(() => {
  document.removeEventListener("keydown", onKey);
  stopPoll();
});
</script>

<style scoped>
.tm-overlay {
  position: fixed; inset: 0; z-index: 400;
  background: rgba(0,0,0,0.82); backdrop-filter: blur(6px);
  display: flex; align-items: center; justify-content: center; padding: 18px;
  animation: tmFade .2s ease both;
}
@keyframes tmFade { from { opacity: 0; } to { opacity: 1; } }
.tm-modal {
  width: min(880px, 100%);
  max-height: calc(100vh - 36px);
  margin: auto;
  background: #14151c; border: 1px solid rgba(255,42,110,0.35); border-radius: 18px;
  box-shadow: 0 24px 80px rgba(0,0,0,0.75), 0 0 0 1px rgba(5,217,232,0.12);
  overflow: hidden; animation: tmIn .25s ease both;
  display: flex; flex-direction: column;
}
@keyframes tmIn { from { opacity: 0; transform: translateY(10px) scale(.98); } to { opacity: 1; transform: none; } }
.tm-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 14px 18px; flex: 0 0 auto; }
.tm-title { font-weight: 800; font-size: 15px; display: inline-flex; align-items: center; gap: 8px; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tm-title i { color: #ff2a6e; }
.tm-close {
  background: rgba(255,255,255,0.08); border: 1px solid rgba(255,255,255,0.2); color: #fff;
  width: 36px; height: 36px; border-radius: 999px; font-size: 20px; line-height: 1; cursor: pointer; flex: 0 0 auto;
  display: inline-flex; align-items: center; justify-content: center; transition: background .15s, transform .15s;
}
.tm-close:hover { background: rgba(255,42,110,0.25); transform: rotate(90deg); }
/* The frame sizes to the video itself: no fixed-ratio letterbox bars. */
.tm-frame { position: relative; background: #000; width: 100%; min-height: min(50vh, 360px); display: flex; align-items: center; justify-content: center; }
.tm-frame.ready { min-height: 0; }
.tm-video { display: block; width: 100%; height: auto; max-height: calc(100vh - 170px); object-fit: contain; background: #000; }
.tm-loading {
  position: absolute; inset: 0; display: flex; flex-direction: column; gap: 14px;
  align-items: center; justify-content: center; color: rgba(255,255,255,0.75); font-size: 14px; text-align: center; padding: 18px;
}
.tm-retry { background: #ff2a6e; color: #fff; border: none; border-radius: 999px; padding: 10px 22px; font: inherit; font-size: 13px; font-weight: 800; cursor: pointer; }
.tm-retry:hover { background: #ff5a8a; }
</style>
