/* SPDX-License-Identifier: GPL-3.0-or-later */
export function usePlayerControls({
  video,
  playerWrap,
  progressBar,
  controlsVisible,
  isPaused,
  playing,
  isMuted,
  volume,
  playTime,
  playDuration,
  bufferedEnd,
  draggingSeek,
  theatre,
  serverPanelOpen,
  subsOpen,
  partyOpen,
  expectedDurationSec,
  sendKeepAlive,
  showToast,
}) {
  let controlsTimer = null;
  let theatreManualOff = false;
  let awaySince = 0;
  let wasPlayingWhenAway = false;
  let lastAutoTheatreAt = 0;

  function resetTheatrePreference() {
    theatreManualOff = false;
    wasPlayingWhenAway = false;
  }

  function clearControlsTimer() {
    if (controlsTimer) {
      clearTimeout(controlsTimer);
      controlsTimer = null;
    }
  }

  function pokeControls() {
    controlsVisible.value = true;
    if (controlsTimer) clearTimeout(controlsTimer);
    const v = video.value;
    if (v && !v.paused && !subsOpen.value && !serverPanelOpen.value && !partyOpen.value) {
      controlsTimer = setTimeout(() => {
        if (video.value && !video.value.paused && !subsOpen.value && !serverPanelOpen.value && !partyOpen.value) {
          controlsVisible.value = false;
        }
      }, 2600);
    }
  }
  function setTheatre(on) {
    theatre.value = !!on;
    document.documentElement.classList.toggle("theatre-mode", !!on);
  }
  function toggleTheatre() {
    // Pure toggle only: no permission prompt, no capture request.
    if (theatre.value) {
      setTheatre(false);
      theatreManualOff = true;
      showToast("Theatre mode off");
    } else {
      theatreManualOff = false;
      setTheatre(true);
      showToast("Theatre mode on. Just the video.");
    }
    pokeControls();
    // Focus the player surface so spacebar/k immediately work for
    // play/pause instead of scrolling the page or hitting a stale button.
    if (playerWrap.value) { try { playerWrap.value.focus({ preventScroll: true }); } catch (_) {} }
  }
  // Browsers expose no passive "you are being captured by Discord/OBS" signal
  // (real DRM prevents capture via a protected video path instead of detecting
  // it). The detectable web signals for "went to set up a share, then came
  // back while playing" are tab hide/blur followed by return, so if playback
  // was running when the tab was left for a couple of seconds and is still
  // running on return, force theatre mode on (unless the user turned it off
  // manually for this title).
  function onAwayStart() {
    const v = video.value;
    if (v && playing.value && !v.paused) {
      wasPlayingWhenAway = true;
      awaySince = Date.now();
    }
  }
  let lastAutoTheatreAt = 0;
  // Auto-theatre is a one-shot convenience, never a nag: it fires only while
  // the video is actually playing, never while paused (and never resumes
  // playback), never when already on, and at most once every 5 seconds no
  // matter how often blur/focus/capture events flap.
  function autoTheatre() {
    const v = video.value;
    if (!v || v.paused || !playing.value || theatre.value || theatreManualOff) return;
    const now = Date.now();
    if (now - lastAutoTheatreAt < 5000) return;
    lastAutoTheatreAt = now;
    setTheatre(true);
    showToast("Theatre mode on for screen sharing");
    pokeControls();
  }
  function onAwayEnd() {
    if (!wasPlayingWhenAway) return;
    wasPlayingWhenAway = false;
    const awayMs = Date.now() - awaySince;
    if (awayMs >= 2000) autoTheatre();
  }
  function onVisibilityChangeAway() {
    if (document.hidden) onAwayStart();
    else onAwayEnd();
  }
  function onCaptureStatus() {
    autoTheatre();
  }
  function formatTime(sec) {
    const s = Math.max(0, Math.floor(Number(sec) || 0));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const r = s % 60;
    return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}` : `${m}:${String(r).padStart(2, "0")}`;
  }
  function syncPlayerState() {
    const v = video.value;
    if (!v) return;
    isPaused.value = !!v.paused;
    isMuted.value = !!v.muted;
    volume.value = typeof v.volume === "number" ? v.volume : 1;
    playTime.value = Number.isFinite(v.currentTime) ? v.currentTime : 0;
    playDuration.value = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : expectedDurationSec.value;
    try {
      bufferedEnd.value = v.buffered && v.buffered.length ? v.buffered.end(v.buffered.length - 1) : 0;
    } catch (_) {
      bufferedEnd.value = 0;
    }
  }
  function blurControlButton(e) {
    const btn = e.target && e.target.closest ? e.target.closest("button") : null;
    if (!btn || document.activeElement !== btn) return;
    // A focused control button re-triggers itself when spacebar is pressed
    // (the theatre button toggling itself instead of play/pause). Hand
    // keyboard focus back to the player surface so space/k always mean
    // play/pause. Toggling theatre must never start or stop playback.
    btn.blur();
    if (playerWrap.value) { try { playerWrap.value.focus({ preventScroll: true }); } catch (_) {} }
  }
  function togglePlay() {
    const v = video.value;
    if (!v) return;
    if (v.paused) {
      try { v.muted = false; v.defaultMuted = false; v.volume = volume.value || 1; } catch (_) {}
      const p = v.play();
      if (p && typeof p.then === "function") p.then(() => syncPlayerState()).catch(() => {});
    } else {
      v.pause();
    }
    if (playerWrap.value) { try { playerWrap.value.focus({ preventScroll: true }); } catch (_) {} }
  }
  function toggleMute() {
    const v = video.value;
    if (!v) return;
    v.muted = !v.muted;
    if (!v.muted && (!v.volume || v.volume === 0)) {
      v.volume = 1;
      volume.value = 1;
    }
    syncPlayerState();
  }
  function setVolume() {
    const v = video.value;
    if (!v) return;
    v.volume = Math.min(1, Math.max(0, Number(volume.value) || 0));
    if (v.volume > 0) v.muted = false;
    syncPlayerState();
  }
  function toggleFullscreen() {
    const wrap = playerWrap.value;
    if (!wrap) return;
    if (document.fullscreenElement) {
      document.exitFullscreen?.().catch(() => {});
    } else {
      wrap.requestFullscreen?.().catch(() => {});
    }
  }
  function seekFromEvent(e) {
    const bar = progressBar.value;
    const v = video.value;
    if (!bar || !v || !playDuration.value) return;
    const rect = bar.getBoundingClientRect();
    if (!rect.width) return;
    const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    playTime.value = ratio * playDuration.value;
    try { v.currentTime = playTime.value; } catch (_) {}
  }
  function startSeek(e) {
    draggingSeek.value = true;
    try { progressBar.value?.setPointerCapture?.(e.pointerId); } catch (_) {}
    seekFromEvent(e);
  }
  function moveSeek(e) {
    if (draggingSeek.value) seekFromEvent(e);
  }
  function endSeek() {
    if (!draggingSeek.value) return;
    draggingSeek.value = false;
    sendKeepAlive();
  }
  function onPlayerKeys(e) {
    const v = video.value;
    if (!v) return;
    const tag = (e.target && e.target.tagName) || "";
    if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;
    if (e.key === "Escape" && theatre.value) {
      e.preventDefault();
      setTheatre(false);
      theatreManualOff = true;
      pokeControls();
      return;
    }
    if (e.key === " " || e.key.toLowerCase() === "k") {
      // Space/k always toggle playback inside the player, even when a
      // control button has focus (native button activation would otherwise
      // re-trigger e.g. the theatre button instead of play/pause).
      const btn = e.target && e.target.closest ? e.target.closest("button") : null;
      if (btn && !btn.classList.contains("ctl-btn") && !btn.classList.contains("center-play")) return;
      e.preventDefault();
      if (btn) btn.blur();
      togglePlay();
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      try { v.currentTime = Math.min(playDuration.value || v.duration || 0, (v.currentTime || 0) + 10); } catch (_) {}
      sendKeepAlive();
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      try { v.currentTime = Math.max(0, (v.currentTime || 0) - 10); } catch (_) {}
      sendKeepAlive();
    } else if (e.key.toLowerCase() === "f") {
      toggleFullscreen();
    } else if (e.key.toLowerCase() === "m") {
      toggleMute();
    } else if (e.key.toLowerCase() === "t") {
      toggleTheatre();
    } else if (e.key.toLowerCase() === "s") {
      toggleServerPanel();
    }
  }

  function toggleServerPanel() {
    controlsVisible.value = true;
    if (controlsTimer) { clearTimeout(controlsTimer); controlsTimer = null; }
    serverPanelOpen.value = !serverPanelOpen.value;
    if (serverPanelOpen.value) {
      subsOpen.value = false;
      partyOpen.value = false;
    }
  }

  return {
    pokeControls,
    setTheatre,
    toggleTheatre,
    onAwayStart,
    onAwayEnd,
    onVisibilityChangeAway,
    onCaptureStatus,
    formatTime,
    syncPlayerState,
    blurControlButton,
    togglePlay,
    toggleMute,
    setVolume,
    toggleFullscreen,
    startSeek,
    moveSeek,
    endSeek,
    onPlayerKeys,
    clearControlsTimer,
    resetTheatrePreference,
    toggleServerPanel,
  };
}
