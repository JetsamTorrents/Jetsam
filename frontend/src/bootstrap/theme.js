/* SPDX-License-Identifier: GPL-3.0-or-later */
export function initTheme() {
  let saved = null;
  try { saved = localStorage.getItem("jetsam-theme"); } catch (_) {}
  const light = saved ? saved === "light" : window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches;
  document.documentElement.classList.toggle("light", !!light);
  document.documentElement.style.colorScheme = light ? "light" : "dark";
}
