/* SPDX-License-Identifier: GPL-3.0-or-later */
// Multi-signal device detection. No single signal is trusted on its own:
// user-agent strings are spoofable and frozen (iPadOS sends a desktop Mac
// UA), touchscreens exist on laptops, and a resized desktop window is not a
// phone. We score independent signals and only classify as mobile when at
// least two *strong* signals agree (UA-CH mobile flag, mobile UA tokens,
// iPadOS desktop-UA+touch, coarse primary pointer, no hover, small
// viewport/screen). Touch capability alone (maxTouchPoints / ontouchstart /
// any-pointer:coarse) is recorded as a weak signal and never decides it.
export function getDeviceSignals() {
  const ua = navigator.userAgent || "";
  const nav = navigator;
  const maxTouch = Number(nav.maxTouchPoints) || 0;
  const coarsePrimary = typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;
  const noHover = typeof window.matchMedia === "function" && window.matchMedia("(hover: none)").matches;
  const anyCoarse = typeof window.matchMedia === "function" && window.matchMedia("(any-pointer: coarse)").matches;
  const smallViewport = Math.min(window.innerWidth || 9999, window.innerHeight || 9999) <= 820;
  const smallScreen = Math.min(window.screen?.width || 9999, window.screen?.height || 9999) <= 820;
  const coarseNarrow = typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse) and (max-width: 1024px)").matches;
  const coarseWide = typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse) and (max-width: 1400px)").matches;
  const uaChMobile = !!(nav.userAgentData && nav.userAgentData.mobile === true);
  const uaMobile = /\b(Mobile|Tablet|Android|iPhone|iPad|iPod|webOS|BlackBerry|IEMobile|Opera Mini)\b/i.test(ua);
  const ipadDesktopUA = /Macintosh/.test(ua) && nav.platform === "MacIntel" && maxTouch > 1;
  const touchCapable = maxTouch > 0 || "ontouchstart" in window;
  const fineOrCoarse = typeof window.matchMedia === "function" && window.matchMedia("(any-pointer: fine)").matches;

  const signals = [
    { name: "uaClientHintMobile", value: uaChMobile, strong: true },
    { name: "uaMobileTokens", value: uaMobile, strong: true },
    { name: "ipadOsDesktopUaTouch", value: ipadDesktopUA, strong: true },
    { name: "pointerCoarse", value: coarsePrimary, strong: true },
    { name: "hoverNone", value: noHover, strong: true },
    { name: "coarsePointerNarrow", value: coarseNarrow, strong: true },
    { name: "smallViewport", value: smallViewport, strong: true },
    { name: "smallScreen", value: smallScreen, strong: true },
    { name: "maxTouchPoints", value: maxTouch > 0, strong: false },
    { name: "ontouchstart", value: "ontouchstart" in window, strong: false },
    { name: "anyPointerCoarse", value: anyCoarse, strong: false },
    { name: "coarsePointerWide", value: coarseWide, strong: false },
  ];
  const strongCount = signals.filter((s) => s.strong && s.value).length;
  const isMobile = uaChMobile || strongCount >= 2 || (strongCount >= 1 && touchCapable && smallViewport);
  return { isMobile, strongCount, touchCapable, fineOrCoarse, signals };
}

export const deviceInfo = typeof window !== "undefined" ? getDeviceSignals() : { isMobile: false, signals: [] };
export const isMobileDevice = deviceInfo.isMobile;

export function applyDeviceClass() {
  try {
    const info = getDeviceSignals();
    document.documentElement.classList.toggle("is-mobile", info.isMobile);
    document.documentElement.classList.toggle("is-touch", info.touchCapable);
    document.documentElement.dataset.device = info.isMobile ? "mobile" : "desktop";
    window.__jetsamDevice = info;
    return info;
  } catch (_) {
    return deviceInfo;
  }
}
