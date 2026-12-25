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

export function useWatchParty({
  video,
  item,
  resumeTime,
  auth,
  kidsMode,
  route,
  isPlayPage,
  activeServer,
  servers,
  customId,
  partyOpen,
  serverPanelOpen,
  subsOpen,
  showToast,
  goPlay,
}) {
  const partyBusy = ref(false);
  const partyCode = ref("");
  const pendingParty = ref(false);
  const partyState = ref(null);
  const partyPid = ref("");
  const partyHostPid = ref("");
  const partyChatInput = ref("");
  const partyFriends = ref([]);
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
  let lastPartySyncAt = 0;

  const partyIsHost = computed(() => !!partyPid.value && partyPid.value === partyHostPid.value);
  const partyQuery = computed(() => String(route.query.party || "").toUpperCase().replace(/[^A-Z0-9]/g, ""));
  const partyParticipants = computed(() => (partyState.value && partyState.value.participants) || []);
  const partyMessages = computed(() => (partyState.value && partyState.value.messages) || []);
  const partyShareUrl = computed(() => (partyCode.value ? partyUrl(partyCode.value) : ""));

  async function loadPartyFriends() {
    if (!auth.user) return;
    try {
      const response = await fetch("/api/friends", { credentials: "include", cache: "no-store" });
      if (response.ok) partyFriends.value = (await response.json()).friends || [];
    } catch (_) {}
  }

  async function inviteFriend(friend) {
    if (!partyCode.value) return;
    try {
      const response = await fetch(`/api/party/${encodeURIComponent(partyCode.value)}/invite`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ toUserId: friend.id }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "invite failed");
      showToast(`Invited ${friend.username}`);
      refreshParty();
    } catch (error) {
      showToast(error.message || "invite failed");
    }
  }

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
    if (code) await joinPartyByCode(code);
  }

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
      const result = await apiJoinParty(code, "");
      await enterParty(code, result.you, result.party);
      showToast(`Joined party ${code}`);
    } catch (error) {
      showToast(error.message || "could not join party");
    } finally {
      partyBusy.value = false;
    }
  }

  function applyParty(party) {
    if (!party) return;
    partyState.value = party;
    partyHostPid.value = party.hostPid || "";
    if (party.you) partyPid.value = party.you;
    if (!partyIsHost.value) reconcilePlayback(party);
  }

  function reconcilePlayback(party) {
    const player = video.value;
    if (!player || applyingParty) return;
    const target = Math.max(0, Number(party.position) || 0);
    const drift = Math.abs((player.currentTime || 0) - target);
    if (!party.playing) {
      if (!player.paused) {
        applyingParty = true;
        try { player.pause(); } catch (_) {}
        applyingParty = false;
      }
      if (drift > 0.6) {
        try { player.currentTime = target; } catch (_) {}
      }
      return;
    }
    if (player.paused) {
      applyingParty = true;
      try {
        const promise = player.play();
        if (promise && promise.catch) promise.catch(() => {});
      } catch (_) {}
      applyingParty = false;
    }
    if (drift > 3) {
      try { player.currentTime = target; } catch (_) {}
    }
  }

  function partyCurrentState() {
    const player = video.value;
    return {
      position: Math.max(0, Number(player && Number.isFinite(player.currentTime) ? player.currentTime : (resumeTime.value || 0)) || 0),
      playing: player ? !player.paused : false,
      rate: player && Number.isFinite(player.playbackRate) ? player.playbackRate : 1,
    };
  }

  function pushPartyState(force) {
    if (!partyCode.value || !partyIsHost.value) return;
    const now = Date.now();
    if (!force && now - lastPartySyncAt < 800) return;
    lastPartySyncAt = now;
    const state = partyCurrentState();
    if (partySocket && partySocket.readyState === WebSocket.OPEN) {
      try {
        partySocket.send(JSON.stringify({ type: "sync", ...state }));
        return;
      } catch (_) {}
    }
    apiSyncParty(partyCode.value, state)
      .then((result) => { if (result && result.party) applyParty(result.party); })
      .catch(() => {});
  }

  function connectPartySocket() {
    if (!partyCode.value || partyIntentionalClose) return;
    if (partySocket && [WebSocket.OPEN, WebSocket.CONNECTING].includes(partySocket.readyState)) return;
    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    const url = `${protocol}//${window.location.host}/api/party/${encodeURIComponent(partyCode.value)}/ws?guest=${encodeURIComponent(getGuestId())}`;
    let socket;
    try {
      socket = new WebSocket(url);
    } catch (_) {
      schedulePartyRetry();
      return;
    }
    partySocket = socket;
    socket.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data);
        if (data.type === "party") applyParty(data.party);
        else if (data.type === "ended") {
          showToast("The watch party ended");
          stopParty();
        }
      } catch (_) {}
    };
    socket.onclose = () => {
      if (partySocket === socket) partySocket = null;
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
      const result = await apiGetParty(partyCode.value);
      if (partySocket && partySocket.readyState === WebSocket.OPEN) {
        if (result.party) {
          partyState.value = result.party;
          partyHostPid.value = result.party.hostPid || "";
        }
      } else {
        applyParty(result.party);
      }
    } catch (error) {
      if (/not found/i.test(error.message || "")) {
        showToast("The watch party ended");
        stopParty();
      }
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
    if (partyPollTimer) clearInterval(partyPollTimer);
    if (partyPingTimer) clearInterval(partyPingTimer);
    if (partyWsRetryTimer) clearTimeout(partyWsRetryTimer);
    partyPollTimer = null;
    partyPingTimer = null;
    partyWsRetryTimer = null;
  }

  function stopParty() {
    partyIntentionalClose = true;
    stopPartyTimers();
    stopPartyWorker();
    if (partySocket) {
      try { partySocket.close(); } catch (_) {}
      partySocket = null;
    }
    partyState.value = null;
    partyPid.value = "";
    partyHostPid.value = "";
    partyCode.value = "";
    partyChatInput.value = "";
    partyOpen.value = false;
  }

  async function sendPartyChat() {
    if (kidsMode.enabled) return;
    const message = partyChatInput.value.trim();
    if (!message || !partyCode.value) return;
    partyChatInput.value = "";
    try {
      if (partySocket && partySocket.readyState === WebSocket.OPEN) {
        partySocket.send(JSON.stringify({ type: "chat", body: message }));
      } else {
        await apiChatParty(partyCode.value, message);
        refreshParty();
      }
    } catch (error) {
      showToast(error.message || "message failed");
    }
  }

  async function claimHost() {
    if (!partyCode.value) return;
    try {
      const result = await apiClaimParty(partyCode.value);
      if (result && result.party) {
        applyParty(result.party);
        partyPid.value = result.you || partyPid.value;
      }
      showToast("You are now the host");
    } catch (error) {
      showToast(error.message || "could not claim host");
    }
  }

  async function endMyParty() {
    if (!partyCode.value) return;
    try { await apiEndParty(partyCode.value); } catch (_) {}
    showToast("Party ended");
    stopParty();
  }

  function leaveParty() {
    stopParty();
    showToast("Left the party");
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
    const source = servers.value[activeServer.value] || servers.value[0];
    if (!source) {
      showToast("No sources to share");
      return;
    }
    partyBusy.value = true;
    partyOpen.value = true;
    try {
      const body = customId.value
        ? { customId: customId.value, kind: item.value.kind, title: item.value.title }
        : { itemKey: item.value.publicId, sourceId: source.id || undefined, kind: item.value.kind, title: item.value.title, poster: item.value.poster };
      const result = await apiCreateParty(body);
      await enterParty(result.party.code, result.you, result.party);
      showToast("Party created. Share the link to invite friends.");
    } catch (error) {
      showToast(error.message || "party failed");
    } finally {
      partyBusy.value = false;
    }
  }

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
    } catch (_) {
      partyWorker = null;
    }
  }

  function stopPartyWorker() {
    if (partyWorker) {
      try { partyWorker.postMessage({ type: "stop" }); } catch (_) {}
      try { partyWorker.terminate(); } catch (_) {}
      partyWorker = null;
    }
    if (partyWorkerUrl) {
      URL.revokeObjectURL(partyWorkerUrl);
      partyWorkerUrl = null;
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
