/* SPDX-License-Identifier: GPL-3.0-or-later */
export function completeBoot() {
  window.__jetsamBooted = true;
  if (window.__jetsamLegacyTimer) clearTimeout(window.__jetsamLegacyTimer);
  const fallback = document.getElementById("legacy-fallback");
  if (fallback) fallback.style.display = "none";
}
