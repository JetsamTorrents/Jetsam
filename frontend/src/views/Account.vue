<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<template>
  <div class="account-page">
    <div class="account-inner">
      <h1>{{ t("accountTitle") }}</h1>

      <div v-if="!auth.user" class="account-empty">
        <p>{{ t("friendsSignInPrompt") }}</p>
        <router-link to="/auth" class="acc-btn">{{ t("signIn") }}</router-link>
      </div>

      <template v-else>
        <p v-if="msg" class="acc-msg" role="status">{{ msg }}</p>
        <p v-if="err" class="acc-error">{{ err }}</p>

        <section class="acc-card">
          <h2>{{ t("profileSection") }}</h2>
          <div class="acc-row"><span class="acc-label">{{ t("usernamePh") }}</span><span class="acc-value">{{ auth.user.username }}</span></div>
          <div class="acc-row"><span class="acc-label">{{ t("emailLabel") }}</span><span class="acc-value">{{ auth.user.email }}</span></div>
          <div class="acc-row"><span class="acc-label">{{ t("memberSince", { date: fmtDate(auth.user.createdAt) }) }}</span></div>
          <form class="acc-form" @submit.prevent="changeUsername">
            <input v-model="newUsername" maxlength="32" :placeholder="t('usernamePh')" required />
            <input v-model="usernamePassword" type="password" :placeholder="t('currentPasswordPh')" required />
            <button type="submit" class="acc-btn ghost" :disabled="busy || !newUsername.trim() || !usernamePassword">{{ t("changeUsernameBtn") }}</button>
          </form>
          <a class="acc-btn ghost" href="/api/auth/export" download>{{ t("exportData") }}</a>
          <form class="acc-form" @submit.prevent="changeEmail">
            <input v-model="newEmail" type="email" maxlength="254" :placeholder="t('emailLabel')" required />
            <input v-model="emailPassword" type="password" :placeholder="t('currentPasswordPh')" required />
            <button type="submit" class="acc-btn" :disabled="busy || !newEmail.trim() || !emailPassword">{{ t("changeEmailBtn") }}</button>
          </form>
        </section>

        <section class="acc-card">
          <h2>{{ t("kidsModeTitle") }}</h2>
          <p class="acc-hint">{{ t("kidsModeDesc") }}</p>
          <label class="kids-toggle">
            <input type="checkbox" :checked="kidsMode.enabled" :disabled="kidsMode.busy || kidsMode.enforced" @change="kidsMode.setEnabled($event.target.checked)" />
            <span>{{ t("kidsModeToggle") }}</span>
          </label>
          <p class="acc-hint">{{ kidsMode.enforced ? t("kidsModeForced") : kidsMode.accountSaved ? t("kidsModeSavedToAccount") : t("kidsModeOff") }}</p>
        </section>

        <section class="acc-card">
          <h2>{{ t("securitySection") }}</h2>
          <form class="acc-form" @submit.prevent="changePassword">
            <input v-model="curPw" type="password" :placeholder="t('currentPasswordPh')" required />
            <input v-model="newPw" type="password" :placeholder="t('newPasswordPh')" required />
            <input v-model="confirmPw" type="password" :placeholder="t('confirmPasswordPh')" required />
            <button type="submit" class="acc-btn" :disabled="busy || !curPw || !newPw || !confirmPw">{{ t("changePasswordBtn") }}</button>
          </form>

          <h3>{{ t("twoFactorTitle") }}</h3>
          <p class="acc-hint">{{ t("twoFactorDesc") }}</p>
          <p class="acc-2fa-status">{{ t("twoFactorTitle") }}: <strong>{{ twoFactorEnabled ? t("twoFactorOn") : t("twoFactorOff") }}</strong></p>
          <template v-if="!twoFactorEnabled && !setupSecret">
            <button type="button" class="acc-btn" @click="start2faSetup">{{ t("twoFactorSetUp") }}</button>
          </template>
          <template v-if="setupSecret && !twoFactorEnabled">
            <p class="acc-hint">{{ t("twoFactorSecretLabel") }}</p>
            <img v-if="qrUrl" :src="qrUrl" alt="2FA QR code" class="acc-qr" />
            <p class="acc-secret">{{ setupSecret }}</p>
            <form class="acc-form" @submit.prevent="enable2fa">
              <input v-model="setupPassword" type="password" :placeholder="t('currentPasswordPh')" required />
              <input v-model="setupCode" inputmode="numeric" autocomplete="one-time-code" :placeholder="t('twoFactorCodePh')" required />
              <button type="submit" class="acc-btn" :disabled="busy || !setupCode.trim() || !setupPassword">{{ t("twoFactorEnable") }}</button>
            </form>
          </template>
          <template v-if="twoFactorEnabled">
            <form class="acc-form" @submit.prevent="disable2fa">
              <input v-model="disablePassword" type="password" :placeholder="t('currentPasswordPh')" required />
              <input v-model="disableCode" autocomplete="one-time-code" :placeholder="t('twoFactorCodePh')" required />
              <button type="submit" class="acc-btn ghost" :disabled="busy || !disableCode.trim() || !disablePassword">{{ t("twoFactorDisable") }}</button>
            </form>
            <form class="acc-form" @submit.prevent="regenerateCodes">
              <input v-model="regenPassword" type="password" :placeholder="t('currentPasswordPh')" required />
              <button type="submit" class="acc-btn ghost" :disabled="busy || !regenPassword">{{ t("recoveryRegenerate") }}</button>
            </form>
          </template>
          <div v-if="recoveryCodes.length" class="acc-recovery">
            <p class="acc-hint"><strong>{{ t("recoveryCodesTitle") }}:</strong> {{ t("recoveryCodesNote") }}</p>
            <ul><li v-for="c in recoveryCodes" :key="c"><code>{{ c }}</code></li></ul>
          </div>

          <h3>{{ t("sessionsTitle") }}</h3>
          <ul class="acc-sessions">
            <li v-for="s in sessions" :key="s.id">
              <span class="acc-session-main">
                <strong>{{ s.current ? t("currentSession") : (s.ua || s.ip || "") }}</strong>
                <em v-if="s.current">{{ t("currentSession") }}</em>
                <small>{{ s.ip }} · {{ fmtDate(s.createdAt) }}</small>
              </span>
              <button v-if="!s.current" type="button" class="acc-btn ghost small" @click="revokeSession(s)">{{ t("revokeBtn") }}</button>
            </li>
          </ul>
          <p v-if="!sessions.length" class="acc-hint">·</p>
          <button type="button" class="acc-btn ghost" @click="revokeOthers">{{ t("revokeOthersBtn") }}</button>
        </section>

        <section class="acc-card">
          <h2>{{ t("activityTitle") }}</h2>
          <ul class="acc-activity" v-if="activity.length">
            <li v-for="a in activity" :key="a.id">
              <i :class="iconFor(a.type)" aria-hidden="true"></i>
              <span class="acc-act-text">{{ activityText(a) }}</span>
              <span class="acc-act-meta">{{ a.ip }}<template v-if="a.ip && a.createdAt"> · </template>{{ fmtDate(a.createdAt) }}</span>
            </li>
          </ul>
          <p v-else class="acc-hint">{{ t("noActivityYet") }}</p>
        </section>

        <section class="acc-card danger">
          <h2>{{ t("dangerZone") }}</h2>
          <p class="acc-hint">{{ t("deleteAccountWarn") }}</p>
          <form class="acc-form" @submit.prevent="deleteAccount">
            <input v-model="deletePw" type="password" :placeholder="t('currentPasswordPh')" required />
            <button v-if="!deleteArmed" type="button" class="acc-btn danger-btn" :disabled="!deletePw" @click="deleteArmed = true">{{ t("deleteAccountBtn") }}</button>
            <button v-else type="submit" class="acc-btn danger-btn" :disabled="busy || !deletePw">{{ t("deleteConfirmBtn") }}</button>
          </form>
        </section>
      </template>
    </div>
  </div>
</template>

<script setup>
import { ref, onMounted } from "vue";
import { useRouter } from "vue-router";
import { useAuth } from "../stores/auth";
import { useKidsMode } from "../stores/kidsMode";
import QRCode from "qrcode";
import { t } from "../utils/i18n";

const auth = useAuth();
const kidsMode = useKidsMode();
const router = useRouter();
const msg = ref("");
const err = ref("");
const busy = ref(false);
const newEmail = ref("");
const emailPassword = ref("");
const curPw = ref("");
const newPw = ref("");
const confirmPw = ref("");
const sessions = ref([]);
const activity = ref([]);
const deletePw = ref("");
const newUsername = ref("");
const usernamePassword = ref("");
const twoFactorEnabled = ref(false);
const setupSecret = ref("");
const setupOtpauth = ref("");
const qrUrl = ref("");
const setupPassword = ref("");
const setupCode = ref("");
const disablePassword = ref("");
const disableCode = ref("");
const regenPassword = ref("");
const recoveryCodes = ref([]);
const deleteArmed = ref(false);

function flash(m) { msg.value = m; err.value = ""; }
function fail(m) { err.value = m; msg.value = ""; }
async function api(url, opts = {}) {
  const r = await fetch(url, { credentials: "include", cache: "no-store", ...opts });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || "request failed");
  return j;
}
function jsonBody(obj) {
  return { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(obj) };
}
function fmtDate(ts) {
  try { return new Date(Number(ts)).toLocaleString(); } catch (_) { return ""; }
}
function iconFor(type) {
  const t0 = String(type || "");
  if (t0.startsWith("reaction.like")) return "fa-solid fa-thumbs-up";
  if (t0.startsWith("reaction.dislike")) return "fa-solid fa-thumbs-down";
  if (t0.startsWith("plan.") || t0.startsWith("later.")) return "fa-solid fa-bookmark";
  if (t0.startsWith("friend.")) return "fa-solid fa-user-group";
  if (t0.startsWith("suggest.")) return "fa-solid fa-paper-plane";
  if (t0.startsWith("party.")) return "fa-solid fa-users";
  if (t0.startsWith("watch.")) return "fa-solid fa-play";
  if (t0.startsWith("favorite.")) return "fa-solid fa-heart";
  if (t0.startsWith("auth.")) return "fa-solid fa-shield-halved";
  return "fa-solid fa-clock";
}
function activityText(a) {
  const m = a.meta || {};
  const title = a.title || m.title || "";
  const name = m.name || "";
  switch (a.type) {
    case "auth.register": return t("actRegister");
    case "auth.login": return t("actLogin");
    case "auth.logout": return t("actLogout");
    case "auth.2faEnable": return t("act2faEnable");
    case "auth.2faDisable": return t("act2faDisable");
    case "auth.username": return t("actUsername");
    case "auth.export": return t("actExport");
    case "auth.password": return t("actPassword");
    case "auth.email": return t("actEmail");
    case "auth.sessionRevoke": return t("actSessionRevoke");
    case "auth.sessionsRevokeAll": return t("actSessionsRevokeAll");
    case "reaction.like": return t("actLike", { title });
    case "reaction.dislike": return t("actDislike", { title });
    case "reaction.clear": return t("actReactionClear", { title });
    case "plan.add": return t("actPlanAdd", { title });
    case "plan.remove": return t("actPlanRemove", { title });
    case "later.add": return t("actLaterAdd", { title });
    case "later.remove": return t("actLaterRemove", { title });
    case "favorite.add": return t("actFavAdd", { title });
    case "favorite.remove": return t("actFavRemove", { title });
    case "friend.request": return t("actFriendRequest", { name });
    case "friend.accept": return t("actFriendAccept", { name });
    case "friend.decline": return t("actFriendDecline", { name });
    case "suggest.send": return t("actSuggestSend", { title, name });
    case "suggest.accept": return t("actSuggestAccept", { title, name });
    case "suggest.decline": return t("actSuggestDecline", { title, name });
    case "suggest.watched": return t("actSuggestWatched", { title, name });
    case "party.create": return t("actPartyCreate", { title });
    case "party.join": return t("actPartyJoin", { title });
    case "party.invite": return t("actPartyInvite", { name });
    case "watch.start": return t("actWatchStart", { title });
    default: return a.title || t("actGeneric");
  }
}
async function loadSessions() {
  try { sessions.value = (await api("/api/auth/sessions")).sessions || []; } catch (_) {}
}
async function loadActivity() {
  try { activity.value = (await api("/api/activity?limit=50")).activity || []; } catch (_) {}
}
async function load2faStatus() {
  try { twoFactorEnabled.value = !!(await api("/api/auth/2fa/status")).enabled; } catch (_) {}
}
async function start2faSetup() {
  err.value = ""; msg.value = "";
  try {
    const j = await api("/api/auth/2fa/setup", jsonBody({}));
    setupSecret.value = j.secret || "";
    setupOtpauth.value = j.otpauthUrl || "";
    qrUrl.value = setupOtpauth.value ? await QRCode.toDataURL(setupOtpauth.value, { width: 220, margin: 1 }).catch(() => "") : "";
  } catch (e) { fail(e.message); }
}
async function enable2fa() {
  busy.value = true; err.value = ""; msg.value = "";
  try {
    const j = await api("/api/auth/2fa/enable", jsonBody({ password: setupPassword.value, code: setupCode.value.trim() }));
    twoFactorEnabled.value = true;
    recoveryCodes.value = j.recoveryCodes || [];
    setupSecret.value = ""; setupCode.value = ""; setupPassword.value = ""; qrUrl.value = "";
    flash(t("twoFactorEnabledMsg"));
    loadActivity();
  } catch (e) { fail(e.message === "Invalid code" ? t("codeInvalid") : e.message === "Current password is incorrect" ? t("wrongPassword") : e.message); }
  finally { busy.value = false; }
}
async function disable2fa() {
  busy.value = true; err.value = ""; msg.value = "";
  try {
    await api("/api/auth/2fa/disable", jsonBody({ password: disablePassword.value, code: disableCode.value.trim() }));
    twoFactorEnabled.value = false;
    recoveryCodes.value = [];
    disablePassword.value = ""; disableCode.value = "";
    flash(t("twoFactorDisabledMsg"));
    loadActivity();
  } catch (e) { fail(e.message === "Invalid code" ? t("codeInvalid") : e.message === "Current password is incorrect" ? t("wrongPassword") : e.message); }
  finally { busy.value = false; }
}
async function regenerateCodes() {
  busy.value = true; err.value = ""; msg.value = "";
  try {
    const j = await api("/api/auth/2fa/recovery/regenerate", jsonBody({ password: regenPassword.value }));
    recoveryCodes.value = j.recoveryCodes || [];
    regenPassword.value = "";
  } catch (e) { fail(e.message === "Current password is incorrect" ? t("wrongPassword") : e.message); }
  finally { busy.value = false; }
}
async function changeUsername() {
  busy.value = true; err.value = ""; msg.value = "";
  try {
    const j = await api("/api/auth/change-username", jsonBody({ username: newUsername.value.trim(), password: usernamePassword.value }));
    if (j.user) auth.user = j.user;
    flash(t("usernameSaved"));
    newUsername.value = ""; usernamePassword.value = "";
    loadActivity();
  } catch (e) { fail(e.message === "Current password is incorrect" ? t("wrongPassword") : e.message); }
  finally { busy.value = false; }
}
async function changeEmail() {
  busy.value = true; err.value = ""; msg.value = "";
  try {
    const j = await api("/api/auth/change-email", jsonBody({ email: newEmail.value.trim(), password: emailPassword.value }));
    if (j.user) auth.user = j.user;
    flash(t("emailChanged"));
    newEmail.value = ""; emailPassword.value = "";
    loadActivity();
  } catch (e) { fail(e.message === "Current password is incorrect" ? t("wrongPassword") : e.message); }
  finally { busy.value = false; }
}
async function changePassword() {
  if (newPw.value !== confirmPw.value) { fail(t("passwordMismatch")); return; }
  busy.value = true; err.value = ""; msg.value = "";
  try {
    await api("/api/auth/change-password", jsonBody({ currentPassword: curPw.value, newPassword: newPw.value }));
    flash(t("passwordChanged"));
    curPw.value = ""; newPw.value = ""; confirmPw.value = "";
    loadSessions(); loadActivity();
  } catch (e) { fail(e.message === "Current password is incorrect" ? t("wrongPassword") : e.message); }
  finally { busy.value = false; }
}
async function revokeSession(s) {
  try {
    await api("/api/auth/sessions/revoke", jsonBody({ id: s.id }));
    flash(t("sessionRevoked"));
    loadSessions(); loadActivity();
  } catch (e) { fail(e.message); }
}
async function revokeOthers() {
  try {
    await api("/api/auth/sessions/revoke-all", jsonBody({}));
    flash(t("allOtherSessionsRevoked"));
    loadSessions(); loadActivity();
  } catch (e) { fail(e.message); }
}
async function deleteAccount() {
  busy.value = true; err.value = ""; msg.value = "";
  try {
    await api("/api/auth/account", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password: deletePw.value }) });
    auth.user = null;
    router.push("/");
  } catch (e) { fail(e.message === "Current password is incorrect" ? t("wrongPassword") : e.message); }
  finally { busy.value = false; }
}
onMounted(async () => {
  try { await auth.fetchMe(); } catch (_) {}
  await kidsMode.fetchState();
  if (auth.user) { loadSessions(); loadActivity(); load2faStatus(); }
});
</script>

<style scoped>
.account-page { min-height: 80vh; background: #000; padding: 40px 0 80px; }
.account-inner { max-width: 760px; margin: 0 auto; padding: 0 24px; display: flex; flex-direction: column; gap: 20px; }
.account-inner h1 { font-size: clamp(26px, 4vw, 38px); font-weight: 900; margin: 0; }
.acc-card { background: rgba(255,255,255,0.04); border: 1px solid rgba(255,255,255,0.1); border-radius: 18px; padding: 20px; }
.acc-card h2 { font-size: 18px; font-weight: 800; margin: 0 0 16px; border-left: 4px solid #ff2a6e; padding-left: 12px; }
.acc-card h3 { font-size: 15px; font-weight: 800; margin: 22px 0 10px; }
.acc-card.danger { border-color: rgba(255,90,122,0.45); }
.acc-row { display: flex; gap: 14px; align-items: baseline; padding: 8px 0; }
.acc-label { color: rgba(255,255,255,0.55); min-width: 110px; font-size: 13px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.6px; }
.acc-value { font-weight: 700; word-break: break-all; }
.acc-form { display: flex; flex-direction: column; gap: 10px; margin-top: 14px; }
.kids-toggle { display: flex; align-items: center; gap: 10px; margin: 14px 0; font-weight: 800; cursor: pointer; }
.kids-toggle input { width: 20px; height: 20px; accent-color: #22c55e; }
.kids-toggle input:disabled { cursor: not-allowed; }
.acc-btn { background: #ff2a6e; color: #fff; border: none; border-radius: 999px; padding: 11px 22px; font: inherit; font-size: 14px; font-weight: 800; cursor: pointer; align-self: flex-start; text-decoration: none; display: inline-flex; align-items: center; }
.acc-btn:hover { background: #ff5a8a; }
.acc-btn:disabled { opacity: 0.45; cursor: not-allowed; }
.acc-btn.ghost { background: rgba(255,255,255,0.08); border: 1px solid rgba(255,255,255,0.22); }
.acc-btn.small { padding: 7px 14px; font-size: 12px; }
.acc-btn.danger-btn { background: #dc2626; }
.acc-btn.danger-btn:hover { background: #ef4444; }
.acc-2fa-status { font-weight: 700; margin: 4px 0 10px; }
.acc-secret { font-family: ui-monospace, monospace; letter-spacing: 1px; background: rgba(255,255,255,0.07); border: 1px dashed rgba(255,255,255,0.25); border-radius: 10px; padding: 10px 12px; word-break: break-all; margin: 8px 0; }
.acc-qr { width: 180px; height: 180px; border-radius: 12px; background: #fff; padding: 8px; margin: 6px 0; }
.acc-recovery ul { list-style: none; margin: 8px 0 0; padding: 12px; display: grid; grid-template-columns: 1fr 1fr; gap: 6px 16px; background: rgba(255,210,74,0.08); border: 1px solid rgba(255,210,74,0.35); border-radius: 12px; }
.acc-recovery code { font-family: ui-monospace, monospace; font-size: 14px; font-weight: 700; letter-spacing: 1px; }
.acc-msg { color: #3ddc84; margin: 0; font-weight: 700; font-size: 14px; }
.acc-error { color: #ff5a7a; margin: 0; font-weight: 700; font-size: 14px; }
.acc-hint { color: rgba(255,255,255,0.6); font-size: 14px; }
.acc-sessions, .acc-activity { list-style: none; margin: 0 0 14px; padding: 0; display: flex; flex-direction: column; gap: 8px; }
.acc-sessions li { display: flex; align-items: center; gap: 12px; background: rgba(255,255,255,0.04); border: 1px solid rgba(255,255,255,0.09); border-radius: 12px; padding: 11px 14px; flex-wrap: wrap; }
.acc-session-main { flex: 1; min-width: 160px; display: flex; flex-direction: column; gap: 2px; }
.acc-session-main em { font-style: normal; font-size: 11px; font-weight: 800; color: #05d9e8; text-transform: uppercase; letter-spacing: 0.6px; }
.acc-session-main small { color: rgba(255,255,255,0.5); font-size: 12px; word-break: break-all; }
.acc-activity li { display: flex; align-items: baseline; gap: 10px; padding: 9px 4px; border-bottom: 1px solid rgba(255,255,255,0.07); flex-wrap: wrap; }
.acc-activity li i { color: #ff2a6e; width: 18px; text-align: center; flex: 0 0 auto; }
.acc-act-text { flex: 1; min-width: 200px; font-weight: 600; }
.acc-act-meta { color: rgba(255,255,255,0.5); font-size: 12px; }
.account-empty { display: flex; flex-direction: column; align-items: flex-start; gap: 14px; color: rgba(255,255,255,0.75); }
@media (max-width: 520px) {
  .account-inner { padding: 0 16px; }
  .acc-row { flex-direction: column; gap: 2px; }
}
</style>
