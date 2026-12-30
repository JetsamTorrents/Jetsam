<script setup>
import { onMounted, ref } from "vue";

const message = ref("Redirecting to the Jetsam Discord…");

onMounted(async () => {
  try {
    const response = await fetch("/api/site-settings", { cache: "no-store" });
    if (!response.ok) throw new Error("Settings unavailable");
    const settings = await response.json();
    const invite = String(settings.discordInviteUrl || "").trim();
    if (!invite) {
      message.value = "The Discord invite has not been configured yet.";
      return;
    }

    const target = new URL(invite);
    if (
      target.protocol !== "https:" ||
      !["discord.gg", "discord.com", "www.discord.com"].includes(target.hostname.toLowerCase())
    ) {
      throw new Error("Invalid Discord invite");
    }
    window.location.replace(target.href);
  } catch (_) {
    message.value = "The Discord invite could not be loaded. Please try again later.";
  }
});
</script>

<template>
  <main class="discord-redirect">
    <p role="status">{{ message }}</p>
    <router-link to="/">Return to Jetsam</router-link>
  </main>
</template>

<style scoped>
.discord-redirect {
  display: grid;
  min-height: 55vh;
  place-content: center;
  justify-items: center;
  gap: 12px;
  padding: 32px 20px;
  text-align: center;
}
.discord-redirect p {
  margin: 0;
  color: var(--text-primary, inherit);
}
.discord-redirect a {
  color: var(--accent, #8b5cf6);
}
</style>
