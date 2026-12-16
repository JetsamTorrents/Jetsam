<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<template>
  <div class="auth-page">
    <div class="auth-card">
      <template v-if="step === '2fa'">
        <h2>{{ t("verifyTitle") }}</h2>
        <input
          v-model="code"
          class="input"
          :placeholder="useRecovery ? t('recoveryCodePh') : t('twoFactorCodePh')"
          :inputmode="useRecovery ? 'text' : 'numeric'"
          autocomplete="one-time-code"
          @keyup.enter="verify2fa"
        />
        <button class="btn primary" @click="verify2fa" :disabled="busy || !code.trim()">{{ busy ? "\u2026" : t("verifyBtn") }}</button>
        <p class="auth-note">
          <a href="#" @click.prevent="useRecovery = !useRecovery">{{ useRecovery ? t("useAppCode") : t("useRecoveryCode") }}</a>
        </p>
        <p class="auth-note">
          <a href="#" @click.prevent="step = 'main'">{{ t("signIn") }}</a>
        </p>
      </template>
      <template v-else>
        <h2>{{ mode }} to Jetsam</h2>
        <input v-if="mode === 'Register'" v-model="username" placeholder="Username" class="input" autocomplete="username" />
        <input v-if="mode === 'Register'" v-model="email" type="email" placeholder="Email" class="input" autocomplete="email" />
        <input v-else v-model="identifier" placeholder="Email or username" class="input" autocomplete="username" />
        <input v-model="password" type="password" placeholder="Password" class="input" autocomplete="current-password" @keyup.enter="submit" />
        <button class="btn primary" @click="submit" :disabled="busy">{{ busy ? "Please wait\u2026" : mode + " in" }}</button>
        <p class="auth-note">
          <a href="#" @click.prevent="toggle">{{ mode === "Login" ? "Need an account? Register" : "Have an account? Sign in" }}</a>
        </p>
      </template>
      <p class="auth-note" v-if="error" style="color:#ff5a7a">{{ error }}</p>
    </div>
  </div>
</template>
<script setup>
import { ref, onMounted } from "vue";
import { useRouter } from "vue-router";
import { useAuth } from "../stores/auth";
import { t } from "../utils/i18n";

const router = useRouter();
const auth = useAuth();
const mode = ref("Login");
const step = ref("main");
const username = ref("");
const email = ref("");
const identifier = ref("");
const password = ref("");
const code = ref("");
const useRecovery = ref(false);
const challenge = ref("");
const busy = ref(false);
const error = ref("");

onMounted(async () => {
  await auth.fetchMe();
  if (auth.user) router.replace("/");
});

function toggle() { mode.value = mode.value === "Login" ? "Register" : "Login"; error.value = ""; }

async function submit() {
  busy.value = true;
  error.value = "";
  try {
    if (mode.value === "Register") {
      const r = await fetch("/api/auth/register", {
        method: "POST", headers: { "Content-Type": "application/json" }, credentials: "include",
        body: JSON.stringify({ username: username.value, email: email.value, password: password.value }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "Registration failed");
      auth.user = j.user;
    } else {
      const r = await fetch("/api/auth/login", {
        method: "POST", headers: { "Content-Type": "application/json" }, credentials: "include",
        body: JSON.stringify({ identifier: identifier.value, password: password.value }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "Login failed");
      if (j.requires2fa) {
        challenge.value = j.challenge || "";
        step.value = "2fa";
        return;
      }
      auth.user = j.user;
    }
    router.replace("/");
  } catch (e) {
    error.value = e.message;
  } finally {
    busy.value = false;
  }
}

async function verify2fa() {
  busy.value = true;
  error.value = "";
  try {
    const r = await fetch("/api/auth/2fa/verify", {
      method: "POST", headers: { "Content-Type": "application/json" }, credentials: "include",
      body: JSON.stringify({ challenge: challenge.value, code: code.value.trim() }),
    });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error || "Verification failed");
    auth.user = j.user;
    router.replace("/");
  } catch (e) {
    error.value = e.message === "Invalid code" ? t("codeInvalid") : e.message;
    code.value = "";
  } finally {
    busy.value = false;
  }
}
</script>
<style scoped>
.auth-page { min-height: 70vh; display: flex; align-items: flex-start; justify-content: center; padding: 70px 16px 40px; }
.auth-card { width: min(380px, 100%); display: flex; flex-direction: column; gap: 12px; background: rgba(255,255,255,0.04); border: 1px solid rgba(255,255,255,0.1); border-radius: 18px; padding: 26px; }
.auth-card h2 { margin: 0 0 6px; }
.input { width: 100%; box-sizing: border-box; }
.btn.primary { background: #ff2a6e; color: #fff; border: none; border-radius: 999px; padding: 13px; font: inherit; font-weight: 800; cursor: pointer; }
.btn.primary:disabled { opacity: 0.5; cursor: not-allowed; }
.auth-note { margin: 0; font-size: 13px; color: rgba(255,255,255,0.6); text-align: center; }
.auth-note a { color: #05d9e8; }
</style>
