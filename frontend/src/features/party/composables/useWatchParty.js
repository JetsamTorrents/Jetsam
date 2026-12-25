import { computed, ref } from "vue";
import {
  createParty as apiCreateParty,
  getParty as apiGetParty,
  joinParty as apiJoinParty,
  syncParty as apiSyncParty,
  chatParty as apiChatParty,
  pingParty as apiPingParty,
  claimParty as apiClaimParty,
  endParty as apiEndParty,
  partyUrl,
  getGuestId,
} from "../../../utils/party";

export function useWatchParty({ video, item, resumeTime, auth, kidsMode, route, isPlayPage, activeServer, servers, customId, partyOpen, serverPanelOpen, subsOpen, showToast, goPlay }) {
const partyBusy = ref(false);
const partyCode = ref("");
const pendingParty = ref(false);
const partyState = ref(null);
const partyPid = ref("");
const partyHostPid = ref("");
const partyChatInput = ref("");
const partyFriends = ref([]);
async function loadPartyFriends() {
  if (!auth.user) return;
  try {
    const r = await fetch("/api/friends", { credentials: "include", cache: "no-store" });
    if (r.ok) partyFriends.value = (await r.json()).friends || [];
  } catch (_) {}
}
async function inviteFriend(f) {
  if (!partyCode.value) return;
  try {
    const r = await fetch(`/api/party/${encodeURIComponent(partyCode.value)}/invite`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ toUserId: f.id }),
    });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error || "invite failed");
    showToast(`Invited ${f.username}`);
    refreshParty();
  } catch (e) { showToast(e.message || "invite failed"); }
}
const partyJoinCodeInput = ref("");
const partyChatLog = ref(null);
let partySocket = null;
let partyPollTimer = null;
let partyPingTimer = null;
let partyWsRetryTimer = null;
let partyWorker = null;
let partyWorkerUrl = null;
let partyIntentionalClose = false;
let applyingParty = false;
// Watch party state. partyPid is my participant id returned by the server
// ('u:<id>' or 'g:<token>'); partyIsHost compares it to the current host.
const partyIsHost = computed(() => !!partyPid.value && partyPid.value === partyHostPid.value);
const partyQuery = computed(() => String(route.query.party || "").toUpperCase().replace(/[^A-Z0-9]/g, ""));
const partyParticipants = computed(() => (partyState.value && partyState.value.participants) || []);
const partyMessages = computed(() => (partyState.value && partyState.value.messages) || []);
const partyShareUrl = computed(() => (partyCode.value ? partyUrl(partyCode.value) : ""));
function openParty() {
  if (!isPlayPage.value) {
    pendingParty.value = true;
    goPlay();
    return;
  }
  partyOpen.value = !partyOpen.value;
  if (partyOpen.value) {
    serverPanelOpen.value = false;
    subsOpen.value = false;
    if (partyCode.value) refreshParty();
  }
}
async function copyPartyLink() {
  const url = partyShareUrl.value;
  try {
    await navigator.clipboard.writeText(url);
    showToast("Party link copied");
  } catch (_) {
    showToast(url || "Copy failed");
  }
}
async function joinByCode() {
  const code = partyJoinCodeInput.value.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (!code) return;
  await joinPartyByCode(code);
}

// --- Party controller -------------------------------------------------------
// Party state is authoritative on the server. Host pushes play/pause/seek over
// a WebSocket (falling back to HTTP polling); followers apply the host's state
// to their own <video>. Liveness pings keep the host claimable or hand control
// to a registered member if the host vanishes.
async function enterParty(code, pid, payload) {
  partyCode.value = code;
  partyPid.value = pid || "";
  partyOpen.value = true;
  loadPartyFriends();
  if (payload) applyParty(payload);
  partyIntentionalClose = false;
  connectPartySocket();
  startPartyTimers();
  startPartyWorker();
  partyJoinCodeInput.value = "";
}
async function joinPartyByCode(code) {
  if (partyBusy.value) return;
  partyBusy.value = true;
  try {
    const j = await apiJoinParty(code, "");
    await enterParty(code, j.you, j.party);
    showToast(`Joined party ${code}`);
  } catch (e) {
    showToast(e.message || "could not join party");
  } finally {
    partyBusy.value = false;
  }
}
function applyParty(p) {
  if (!p) return;
  partyState.value = p;
  partyHostPid.value = p.hostPid || "";
  if (p.you) partyPid.value = p.you;
  if (!partyIsHost.value) reconcilePlayback(p);
}
function reconcilePlayback(p) {
  const v = video.value;
  if (!v || applyingParty) return;
  const target = Math.max(0, Number(p.position) || 0);
  const drift = Math.abs((v.currentTime || 0) - target);
  if (!p.playing) {
    if (!v.paused) { applyingParty = true; try { v.pause(); } catch (_) {} applyingParty = false; }
    if (drift > 0.6) { try { v.currentTime = target; } catch (_) {} }
  } else {
    if (v.paused) { applyingParty = true; try { const pr = v.play(); if (pr && pr.catch) pr.catch(() => {}); } catch (_) {} applyingParty = false; }
    // Only correct meaningful drift so ordinary buffering jitter is ignored.
    if (drift > 3) { try { v.currentTime = target; } catch (_) {} }
  }
}
function partyCurrentState() {
  const v = video.value;
  return {
    position: Math.max(0, Number(v && Number.isFinite(v.currentTime) ? v.currentTime : (resumeTime.value || 0)) || 0),
    playing: v ? !v.paused : false,
    rate: v && Number.isFinite(v.playbackRate) ? v.playbackRate : 1,
  };
}
let lastPartySyncAt = 0;
function pushPartyState(force) {
  if (!partyCode.value || !partyIsHost.value) return;
  const now = Date.now();
  if (!force && now - lastPartySyncAt < 800) return;
  lastPartySyncAt = now;
  const state = partyCurrentState();
  if (partySocket && partySocket.readyState === WebSocket.OPEN) {
    try { partySocket.send(JSON.stringify({ type: "sync", ...state })); return; } catch (_) {}
  }
  apiSyncParty(partyCode.value, state).then((j) => { if (j && j.party) applyParty(j.party); }).catch(() => {});
}
function connectPartySocket() {
  if (!partyCode.value || partyIntentionalClose) return;
  if (partySocket && (partySocket.readyState === WebSocket.OPEN || partySocket.readyState === WebSocket.CONNECTING)) return;
  const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
  const url = `${proto}//${window.location.host}/api/party/${encodeURIComponent(partyCode.value)}/ws?guest=${encodeURIComponent(getGuestId())}`;
  let socket;
  try { socket = new WebSocket(url); } catch (_) { schedulePartyRetry(); return; }
  partySocket = socket;
  partyConnecting.value = true;
  socket.onopen = () => { partyConnecting.value = false; };
  socket.onmessage = (event) => {
    try {
      const data = JSON.parse(event.data);
      if (data.type === "party") applyParty(data.party);
      else if (data.type === "ended") { showToast("The watch party ended"); stopParty(); }
    } catch (_) {}
  };
  socket.onerror = () => {};
  socket.onclose = () => {
    if (partySocket === socket) partySocket = null;
    partyConnecting.value = false;
    if (!partyIntentionalClose && partyCode.value) schedulePartyRetry();
  };
}
function schedulePartyRetry() {
  if (partyWsRetryTimer || partyIntentionalClose || !partyCode.value) return;
  if (!partyPollTimer) partyPollTimer = setInterval(refreshParty, 2500);
  partyWsRetryTimer = setTimeout(() => {
    partyWsRetryTimer = null;
    connectPartySocket();
  }, 4000);
}
async function refreshParty() {
  if (!partyCode.value) return;
  try {
    const j = await apiGetParty(partyCode.value);
    if (partySocket && partySocket.readyState === WebSocket.OPEN) {
      // socket is live; polling is only for safety
      if (j.party) { partyState.value = j.party; partyHostPid.value = j.party.hostPid || ""; }
    } else {
      applyParty(j.party);
    }
  } catch (e) {
    if (/not found/i.test(e.message || "")) { showToast("The watch party ended"); stopParty(); }
  }
}
function startPartyTimers() {
  stopPartyTimers();
  partyPingTimer = setInterval(() => {
    if (!partyCode.value) return;
    apiPingParty(partyCode.value).catch(() => {});
    if (partyIsHost.value) pushPartyState(false);
  }, 6000);
}
function stopPartyTimers() {
  if (partyPollTimer) { clearInterval(partyPollTimer); partyPollTimer = null; }
  if (partyPingTimer) { clearInterval(partyPingTimer); partyPingTimer = null; }
  if (partyWsRetryTimer) { clearTimeout(partyWsRetryTimer); partyWsRetryTimer = null; }
}
function stopParty() {
  partyIntentionalClose = true;
  stopPartyTimers();
  stopPartyWorker();
  if (partySocket) { try { partySocket.close(); } catch (_) {} partySocket = null; }
  partyState.value = null;
  partyPid.value = "";
  partyHostPid.value = "";
  partyCode.value = "";
  partyChatInput.value = "";
  partyOpen.value = false;
}
async function sendPartyChat() {
  if (kidsMode.enabled) return;
  const text = partyChatInput.value.trim();
  if (!text || !partyCode.value) return;
  partyChatInput.value = "";
  try {
    if (partySocket && partySocket.readyState === WebSocket.OPEN) {
      partySocket.send(JSON.stringify({ type: "chat", body: text }));
    } else {
      await apiChatParty(partyCode.value, text);
      refreshParty();
    }
  } catch (e) {
    showToast(e.message || "message failed");
  }
}
async function claimHost() {
  if (!partyCode.value) return;
  try {
    const j = await apiClaimParty(partyCode.value);
    if (j && j.party) { applyParty(j.party); partyPid.value = j.you || partyPid.value; }
    showToast("You are now the host");
  } catch (e) {
    showToast(e.message || "could not claim host");
  }
}
async function endMyParty() {
  if (!partyCode.value) return;
  try { await apiEndParty(partyCode.value); } catch (_) {}
  showToast("Party ended");
  stopParty();
  partyOpen.value = false;
}
function leaveParty() {
  stopParty();
  partyOpen.value = false;
  showToast("Left the party");
}
// Party liveness worker. Same reasoning as the stream keepalive: browsers
// throttle main-thread timers in background tabs, so the host's presence ping
// has to come from a worker or a backgrounded host would look gone and get
// replaced. The worker only proves presence; the main thread still pushes
// playback state when it can.
const PARTY_WORKER_CODE = [
  "let iv=null,c=null;",
  "function beep(){if(!c)return;fetch('/api/party/'+encodeURIComponent(c.code)+'/ping',{method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',body:JSON.stringify({guestId:c.guestId})}).catch(function(){});}",
  "onmessage=function(e){var d=e.data||{};",
  "if(d.type==='start'){c={code:d.code,guestId:d.guestId};if(iv)clearInterval(iv);iv=setInterval(beep,6000);}",
  "else if(d.type==='stop'){c=null;if(iv){clearInterval(iv);iv=null;}}",
  "};"
].join("\n");
function startPartyWorker() {
  stopPartyWorker();
  if (typeof Worker === "undefined" || !partyCode.value) return;
  try {
    partyWorkerUrl = URL.createObjectURL(new Blob([PARTY_WORKER_CODE], { type: "application/javascript" }));
    partyWorker = new Worker(partyWorkerUrl);
    partyWorker.postMessage({ type: "start", code: partyCode.value, guestId: getGuestId() });
  } catch (_) { partyWorker = null; }
}
function stopPartyWorker() {
  if (partyWorker) {
    try { partyWorker.postMessage({ type: "stop" }); } catch (_) {}
    try { partyWorker.terminate(); } catch (_) {}
    partyWorker = null;
  }
  if (partyWorkerUrl) { URL.revokeObjectURL(partyWorkerUrl); partyWorkerUrl = null; }
}

async function createParty() {
  if (partyBusy.value) return;
  if (!isPlayPage.value) {
    openParty();
    return;
  }
  if (!auth.user) {
    showToast("Sign in to start a watch party");
    return;
  }
  const m = servers.value[activeServer.value] || servers.value[0];
  if (!m) {
    showToast("No sources to share");
    return;
  }
  partyBusy.value = true;
  partyOpen.value = true;
  try {
    const partyBody = customId.value
      ? { customId: customId.value, kind: item.value.kind, title: item.value.title }
      : { itemKey: item.value.publicId, sourceId: m.id || undefined, kind: item.value.kind, title: item.value.title, poster: item.value.poster };
    const j = await apiCreateParty(partyBody);
    await enterParty(j.party.code, j.you, j.party);
    showToast("Party created. Share the link to invite friends.");
  } catch (e) {
    showToast(e.message || "party failed");
  } finally {
    partyBusy.value = false;
  }
}


return {
  partyBusy, partyCode, pendingParty, partyState, partyPid, partyHostPid,
  partyChatInput, partyFriends, partyJoinCodeInput, partyChatLog, partyIsHost,
  partyQuery, partyParticipants, partyMessages, partyShareUrl, openParty,
  copyPartyLink, joinByCode, joinPartyByCode, pushPartyState, stopParty,
  sendPartyChat, claimHost, endMyParty, leaveParty, inviteFriend, createParty,
};
}
