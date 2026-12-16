/* SPDX-License-Identifier: GPL-3.0-or-later */
import { defineStore } from "pinia";
import { ref } from "vue";

export const useAuth = defineStore("auth", () => {
  const user = ref(null);

  async function fetchMe() {
    try {
      const r = await fetch("/api/auth/me", { credentials: "include" });
      const j = await r.json();
      user.value = j.user || null;
    } catch (_) {
      user.value = null;
    }
  }

  async function logout() {
    try {
      await fetch("/api/auth/logout", { method: "POST", credentials: "include" });
    } catch (_) {}
    user.value = null;
  }

  return { user, fetchMe, logout };
});
