/* SPDX-License-Identifier: GPL-3.0-or-later */
import { defineStore } from "pinia";
import { ref } from "vue";

export const useKidsMode = defineStore("kidsMode", () => {
  const enabled = ref(false);
  const enforced = ref(false);
  const accountSaved = ref(false);
  const loaded = ref(false);
  const busy = ref(false);

  async function fetchState() {
    try {
      const r = await fetch("/api/kids-mode", { credentials: "include", cache: "no-store" });
      if (!r.ok) throw new Error("Could not load Kids Mode");
      const state = await r.json();
      const wasEnabled = enabled.value;
      const nextEnabled = !!state.enabled;
      enabled.value = nextEnabled;
      enforced.value = !!state.enforced;
      accountSaved.value = !!state.accountSaved;
      if (loaded.value && wasEnabled !== nextEnabled) window.location.reload();
      loaded.value = true;
    } catch (_) {
      loaded.value = false;
    }
  }

  async function setEnabled(value) {
    if (busy.value || enforced.value) return false;
    busy.value = true;
    try {
      const r = await fetch("/api/kids-mode", {
        method: "POST",
        credentials: "include",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: !!value }),
      });
      const state = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(state.error || "Could not save Kids Mode");
      enabled.value = !!state.enabled;
      enforced.value = !!state.enforced;
      accountSaved.value = !!state.accountSaved;
      loaded.value = true;
      window.location.reload();
      return true;
    } catch (_) {
      await fetchState();
      return false;
    } finally {
      busy.value = false;
    }
  }

  return { enabled, enforced, accountSaved, loaded, busy, fetchState, setEnabled };
});
