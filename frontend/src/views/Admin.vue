<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<template>
  <div class="admin">
    <div class="admin-inner">
      <h1>{{ t("adminTitle") }}</h1>
      <p v-if="auth.user" class="admin-sub">{{ auth.user.username }}<span v-if="auth.user.isAdmin" class="badge badge-admin">{{ t("adminAdminBadge") }}</span></p>

      <div v-if="denied" class="acc-card">
        <p>{{ t("adminDenied") }}</p>
        <router-link v-if="!auth.user" to="/auth" class="acc-btn">{{ t("signIn") }}</router-link>
      </div>

      <template v-else>
        <div class="admin-tabs" role="tablist">
          <button v-for="tab in tabs" :key="tab.id" type="button" :class="{ active: section === tab.id }" @click="section = tab.id">{{ t(tab.label) }}</button>
        </div>
        <p v-if="notice" class="admin-notice" role="status">{{ notice }}</p>
        <p v-if="error" class="admin-error" role="alert">{{ error }}</p>

        <!-- Overview -->
        <section v-if="section === 'overview'" class="acc-card">
          <div v-if="loading" class="admin-loading"><div class="spinner"></div></div>
          <div v-else class="stat-grid">
            <div class="stat"><span class="stat-num">{{ overview.users ?? "-" }}</span><span class="stat-label">{{ t("adminUsers") }}</span></div>
            <div class="stat"><span class="stat-num">{{ overview.banned ?? "-" }}</span><span class="stat-label">{{ t("adminBanned") }}</span></div>
            <div class="stat"><span class="stat-num">{{ overview.sessions ?? "-" }}</span><span class="stat-label">{{ t("sessionsTitle") }}</span></div>
            <div class="stat"><span class="stat-num">{{ overview.activeStreams ?? "-" }}</span><span class="stat-label">{{ t("adminStreams") }}</span></div>
            <div class="stat"><span class="stat-num">{{ overview.ipBlocks ?? "-" }}</span><span class="stat-label">{{ t("adminIpBlocks") }}</span></div>
            <div class="stat"><span class="stat-num">{{ overview.suppressions ?? "-" }}</span><span class="stat-label">{{ t("adminContent") }}</span></div>
            <div class="stat"><span class="stat-num">{{ overview.catalogItems ?? "-" }}</span><span class="stat-label">{{ t("adminCatalogItems") }}</span></div>
            <div class="stat"><span class="stat-num">{{ overview.activity24h ?? "-" }}</span><span class="stat-label">{{ t("adminActivity24h") }}</span></div>
            <div class="stat"><span class="stat-num">{{ uptimeText }}</span><span class="stat-label">{{ t("adminUptime") }}</span></div>
            <div class="stat"><span class="stat-num">{{ overview.load1m ?? "-" }}</span><span class="stat-label">{{ t("adminLoadAvg") }}</span></div>
            <div class="stat"><span class="stat-num">{{ overview.memFreeMb ?? "-" }}<small>MB</small></span><span class="stat-label">{{ t("adminDiskFree") }} / RAM</span></div>
          </div>
        </section>

        <!-- Users -->
        <section v-if="section === 'users'" class="acc-card">
          <form class="admin-search" @submit.prevent="loadUsers">
            <input v-model="userQuery" type="search" :placeholder="t('adminSearchUsersPh')" aria-label="Search users" />
            <button type="submit" class="acc-btn">{{ t("searchBtn") }}</button>
          </form>
          <form class="admin-form" @submit.prevent="actCreateUser">
            <input v-model="createForm.username" type="text" placeholder="Username" aria-label="Username" />
            <input v-model="createForm.email" type="email" placeholder="Email" aria-label="Email" />
            <input v-model="createForm.password" type="password" autocomplete="new-password" :placeholder="t('newPasswordPh')" aria-label="Password" />
            <button type="submit" class="acc-btn">{{ t("adminCreateUser") }}</button>
          </form>
          <p v-if="!users.length && !loading">{{ t("adminNoItems") }}</p>
          <ul class="user-list">
            <li v-for="u in users" :key="u.id" class="user-row">
              <div class="user-main">
                <button type="button" class="user-name" @click="toggleDetail(u)">{{ u.username }}</button>
                <span v-if="u.isAdmin" class="badge badge-admin">{{ t("adminAdminBadge") }}</span>
                <span v-if="u.banned" class="badge badge-banned">{{ t("adminBanned") }}</span>
                <span class="user-meta">{{ u.email }} · {{ t("memberSince", { date: fmtDate(u.createdAt) }) }}<span v-if="u.lastActive"> · {{ t("adminLastActive") }} {{ fmtDate(u.lastActive) }}</span> · {{ u.sessions }} {{ t("sessionsTitle").toLowerCase() }}</span>
                <span v-if="u.banned" class="user-meta ban-meta">{{ t("adminBannedUntil") }} {{ u.bannedUntil && u.bannedUntil > 4100000000000 ? t("adminPermanent") : fmtDate(u.bannedUntil) }}<span v-if="u.banReason"> · {{ u.banReason }}</span></span>
              </div>
              <div class="user-actions">
                <template v-if="!u.banned">
                  <button type="button" class="mini-btn danger" @click="startBan(u)">{{ t("adminBan") }}</button>
                </template>
                <button v-else type="button" class="mini-btn" @click="actUnban(u)">{{ t("adminUnban") }}</button>
                <button v-if="!u.isAdmin" type="button" class="mini-btn" @click="actSetAdmin(u, true)">{{ t("adminMakeAdmin") }}</button>
                <button v-else type="button" class="mini-btn" @click="actSetAdmin(u, false)">{{ t("adminRemoveAdmin") }}</button>
                <button type="button" class="mini-btn" @click="startEdit(u)">{{ t("adminEdit") }}</button>
                <button type="button" class="mini-btn" @click="startReset(u)">{{ t("adminResetPassword") }}</button>
                <button type="button" class="mini-btn" @click="actForceLogout(u)">{{ t("adminForceLogout") }}</button>
                <button type="button" class="mini-btn danger" :class="{ armed: confirmDeleteId === u.id }" @click="actDelete(u)">{{ confirmDeleteId === u.id ? t("adminConfirmDelete") : t("adminDeleteUser") }}</button>
              </div>
              <div v-if="banFor === u.id" class="user-form">
                <input v-model="banForm.reason" type="text" :placeholder="t('adminBanReasonPh')" aria-label="Ban reason" />
                <input v-model="banForm.days" type="number" min="0" :placeholder="t('adminDaysPh')" aria-label="Ban days" />
                <button type="button" class="mini-btn danger" @click="actBan(u)">{{ t("adminBan") }}</button>
                <button type="button" class="mini-btn" @click="banFor = null">{{ t("cancelWord") }}</button>
              </div>
              <div v-if="editFor === u.id" class="user-form">
                <input v-model="editForm.username" type="text" :placeholder="t('usernamePh')" aria-label="Username" />
                <input v-model="editForm.email" type="email" :placeholder="t('emailLabel')" aria-label="Email" />
                <button type="button" class="mini-btn" @click="actEdit(u)">{{ t("adminSaved") }}</button>
                <button type="button" class="mini-btn" @click="editFor = null">{{ t("cancelWord") }}</button>
              </div>
              <div v-if="resetFor === u.id" class="user-form">
                <input v-model="resetPassword" type="password" autocomplete="new-password" aria-label="New password" />
                <button type="button" class="mini-btn" @click="actResetPassword(u)">{{ t("adminResetPassword") }}</button>
                <button type="button" class="mini-btn" @click="resetFor = null">{{ t("cancelWord") }}</button>
              </div>
              <div v-if="detailFor === u.id && detail" class="user-detail">
                <p class="user-meta">
                  {{ t("desc") }}: {{ detail.stats.history }} · {{ t("likeWord") }}: {{ detail.stats.favorites }} · {{ t("watchLater") }}: {{ detail.stats.watchlist }} · {{ detail.stats.watchSeconds }}s
                </p>
                <p class="detail-h">{{ t("continueWatching") }}</p>
                <ul class="mini-list">
                  <li v-for="(h, i) in (detail.history || [])" :key="i"><span>{{ fmtDateTime(h.updatedAt) }}</span><span>{{ h.title || h.itemKey }}</span><span>{{ Math.round(h.progress || 0) }}s</span></li>
                </ul>
                <p class="detail-h">{{ t("sessionsTitle") }}</p>
                <ul class="mini-list">
                  <li v-for="(s, i) in detail.sessions" :key="i"><span>{{ fmtDateTime(s.createdAt) }}</span><span class="mono">{{ s.ip }}</span><span class="ua">{{ s.ua }}</span></li>
                </ul>
                <p class="detail-h">{{ t("activityTitle") }}</p>
                <ul class="mini-list">
                  <li v-for="a in detail.activity" :key="a.id"><span>{{ fmtDateTime(a.createdAt) }}</span><span>{{ a.type }}</span><span class="mono">{{ a.ip }}</span></li>
                </ul>
              </div>
            </li>
          </ul>
        </section>

        <!-- Sessions -->
        <section v-if="section === 'sessions'" class="acc-card">
          <button type="button" class="mini-btn" @click="loadSessions">{{ t("tryAgain") }}</button>
          <p v-if="!sessions.length">{{ t("adminNoItems") }}</p>
          <ul class="plain-list">
            <li v-for="s in sessions" :key="s.id">
              <span class="strong">{{ s.username }}</span>
              <span class="user-meta mono">{{ s.ip }} · {{ fmtDateTime(s.createdAt) }} → {{ fmtDateTime(s.expiresAt) }}</span>
              <span class="user-meta ua">{{ s.ua }}</span>
              <button type="button" class="mini-btn danger" :class="{ armed: revokeArm === s.id }" @click="actRevokeSession(s)">{{ revokeArm === s.id ? t("adminConfirmDelete") : t("revokeBtn") }}</button>
            </li>
          </ul>
        </section>

        <!-- IP blocks -->
        <section v-if="section === 'ips'" class="acc-card">
          <form class="admin-form" @submit.prevent="actBlockIp">
            <input v-model="ipForm.value" type="text" :placeholder="t('adminIpPh')" aria-label="IP address or CIDR" />
            <input v-model="ipForm.reason" type="text" :placeholder="t('adminReasonPh')" aria-label="Reason" />
            <input v-model="ipForm.days" type="number" min="0" :placeholder="t('adminDaysPh')" aria-label="Days" />
            <button type="submit" class="acc-btn">{{ t("adminBlockIp") }}</button>
          </form>
          <p v-if="!ipBlocks.length">{{ t("adminNoItems") }}</p>
          <ul class="plain-list">
            <li v-for="b in ipBlocks" :key="b.value">
              <span class="mono strong">{{ b.value }}</span>
              <span class="user-meta">{{ b.reason }}<span v-if="b.expiresAt"> · {{ t("adminBannedUntil") }} {{ fmtDate(b.expiresAt) }}</span><span v-else> · {{ t("adminPermanent") }}</span><span v-if="b.createdBy"> · {{ b.createdBy }}</span></span>
              <button type="button" class="mini-btn danger" @click="actUnblockIp(b)">{{ t("removeWord") }}</button>
            </li>
          </ul>
        </section>

        <!-- Content -->
        <section v-if="section === 'content'" class="acc-card">
          <form class="admin-form" @submit.prevent="actSuppress">
            <input v-model="dmcaForm.matchText" type="text" :placeholder="t('adminSuppressPh')" aria-label="Title to block" />
            <input v-model="dmcaForm.note" type="text" :placeholder="t('adminReasonPh')" aria-label="Note" />
            <button type="submit" class="acc-btn">{{ t("adminAddBlock") }}</button>
          </form>
          <p v-if="!suppressions.length">{{ t("adminNoItems") }}</p>
          <ul class="plain-list">
            <li v-for="s in suppressions" :key="s.matchText">
              <span class="strong">{{ s.matchText }}</span>
              <span class="user-meta">{{ s.note }} · {{ fmtDate(s.createdAt) }}</span>
              <button type="button" class="mini-btn danger" @click="actUnsuppress(s)">{{ t("removeWord") }}</button>
            </li>
          </ul>
          <h3 class="detail-h">{{ t("adminCatalogItems") }}</h3>
          <form class="admin-form" @submit.prevent="loadCatalog">
            <input v-model="catalogQuery" type="search" :placeholder="t('adminCatalogSearchPh')" aria-label="Catalogue search" />
            <button type="submit" class="acc-btn">{{ t("searchBtn") }}</button>
            <button type="button" class="mini-btn danger" :class="{ armed: purgeArm }" @click="actPurgeImages">{{ purgeArm ? t("adminConfirmDelete") : t("adminPurgeImages") }}</button>
          </form>
          <ul class="plain-list">
            <li v-for="it in catalogItems" :key="it.publicId || it.key">
              <span class="strong">{{ it.title }}</span>
              <span class="user-meta">{{ it.kind }} · {{ it.year || "" }} · {{ it.source }}</span>
              <button type="button" class="mini-btn danger" :class="{ armed: catalogArm === (it.publicId || it.key) }" @click="actDeleteCatalog(it)">{{ catalogArm === (it.publicId || it.key) ? t("adminConfirmDelete") : t("adminRemoveItem") }}</button>
            </li>
          </ul>
        </section>

        <!-- Settings -->
        <section v-if="section === 'settings'" class="acc-card">
          <label class="acc-check"><input v-model="settingsForm.maintenance" type="checkbox" /> {{ t("adminMaintenance") }}</label>
          <p class="user-meta">{{ t("adminMaintenanceDesc") }}</p>
          <label class="acc-check"><input v-model="settingsForm.registrationsOpen" type="checkbox" /> {{ t("adminRegistrations") }}</label>
          <label class="acc-check"><input v-model="settingsForm.customTorrentsOpen" type="checkbox" /> {{ t("adminCustomTorrents") }}</label>
          <label class="acc-check"><input v-model="settingsForm.trailersOpen" type="checkbox" /> {{ t("adminTrailers") }}</label>
          <label class="acc-check"><input v-model="settingsForm.kidsModeEnforced" type="checkbox" /> {{ t("adminKidsModeEnforced") }}</label>
          <p class="user-meta">{{ t("adminKidsModeEnforcedDesc") }}</p>
          <div class="settings-grid">
            <div>
              <label class="acc-label" for="maxSessions">{{ t("adminMaxSessions") }}</label>
              <input id="maxSessions" v-model.number="settingsForm.maxSessions" type="number" min="1" max="16" />
            </div>
            <div>
              <label class="acc-label" for="maxEncodes">{{ t("adminMaxEncodes") }}</label>
              <input id="maxEncodes" v-model.number="settingsForm.maxEncodes" type="number" min="1" max="4" />
            </div>
            <div>
              <label class="acc-label" for="sessionDays">{{ t("adminSessionDays") }}</label>
              <input id="sessionDays" v-model.number="settingsForm.sessionDays" type="number" min="1" max="365" />
            </div>
          </div>
          <label class="acc-label" for="announce">{{ t("adminAnnouncementPh") }}</label>
          <textarea id="announce" v-model="settingsForm.announcement" rows="3" maxlength="500"></textarea>
          <label class="acc-label" for="discordInvite">Discord invite URL</label>
          <input id="discordInvite" v-model.trim="settingsForm.discordInviteUrl" type="url" maxlength="256" placeholder="https://discord.gg/your-invite" />
          <p class="user-meta">The public /discord route redirects to this invite. Leave blank to disable it.</p>
          <button type="button" class="acc-btn" @click="actSaveSettings">{{ t("adminSaveSettings") }}</button>
        </section>

        <!-- Streams -->
        <section v-if="section === 'streams'" class="acc-card">
          <div class="stream-actions">
            <button type="button" class="mini-btn" @click="loadStreams">{{ t("tryAgain") }}</button>
            <button type="button" class="mini-btn danger" :class="{ armed: killAllArm }" @click="actKillAllStreams">{{ killAllArm ? t("adminConfirmDelete") : t("adminKillAllStreams") }}</button>
          </div>
          <p v-if="!streams.length">{{ t("adminNoItems") }}</p>
          <ul class="plain-list">
            <li v-for="s in streams" :key="s.id">
              <span class="strong">{{ s.title || s.id }}</span>
              <span class="user-meta mono">{{ s.id }} · {{ s.status }} · {{ fmtTime(s.position) }} / {{ fmtTime(s.duration) }} · user {{ s.userId ?? "-" }}</span>
              <button type="button" class="mini-btn danger" @click="actKillStream(s)">{{ t("adminKill") }}</button>
            </li>
          </ul>
        </section>

        <!-- Parties -->
        <section v-if="section === 'parties'" class="acc-card">
          <button type="button" class="mini-btn" @click="loadParties">{{ t("tryAgain") }}</button>
          <p v-if="!parties.length">{{ t("adminNoItems") }}</p>
          <ul class="plain-list">
            <li v-for="p in parties" :key="p.code">
              <span class="strong">{{ p.title || p.code }}</span>
              <span class="user-meta mono">{{ p.code }} · {{ p.host }} · {{ p.members }} · {{ fmtDateTime(p.updatedAt) }}</span>
              <button type="button" class="mini-btn danger" :class="{ armed: partyArm === p.code }" @click="actEndParty(p)">{{ partyArm === p.code ? t("adminConfirmDelete") : t("adminEndParty") }}</button>
            </li>
          </ul>
        </section>

        <!-- System -->
        <section v-if="section === 'system'" class="acc-card">
          <div v-if="systemInfo" class="stat-grid">
            <div class="stat"><span class="stat-num">{{ systemInfo.loadAvg?.[0] ?? "-" }}</span><span class="stat-label">{{ t("adminLoadAvg") }}</span></div>
            <div class="stat"><span class="stat-num">{{ systemInfo.memFreeMb ?? "-" }}<small>MB</small></span><span class="stat-label">RAM {{ t("adminDiskFree") }}</span></div>
            <div class="stat"><span class="stat-num">{{ fmtBytes(systemInfo.diskFreeBytes) }}</span><span class="stat-label">{{ t("adminDiskFree") }}</span></div>
            <div class="stat"><span class="stat-num">{{ systemInfo.imgcacheFiles ?? "-" }}</span><span class="stat-label">IMG CACHE</span></div>
            <div class="stat"><span class="stat-num small">{{ systemInfo.integrity || "-" }}</span><span class="stat-label">{{ t("adminIntegrity") }}</span></div>
            <div class="stat"><span class="stat-num small">{{ systemInfo.nodeVersion || "-" }}</span><span class="stat-label">Node</span></div>
          </div>
          <div class="stream-actions">
            <button type="button" class="mini-btn" @click="loadSystem">{{ t("tryAgain") }}</button>
            <button type="button" class="mini-btn danger" :class="{ armed: vacuumArm }" @click="actVacuum">{{ vacuumArm ? t("adminConfirmDelete") : t("adminVacuum") }}</button>
            <a class="mini-btn linkish" href="/api/admin/backup">{{ t("adminBackup") }}</a>
          </div>
          <h3 class="detail-h">{{ t("adminSubStatus") }}</h3>
          <ul class="plain-list" v-if="subStatus">
            <li><span class="strong">OpenSubtitles REST</span><span class="badge" :class="subStatus.opensubtitlesKey ? 'badge-admin' : 'badge-banned'">{{ subStatus.opensubtitlesKey ? t("adminConfigured") : t("adminNotConfigured") }}</span></li>
            <li><span class="strong">OpenSubtitles account</span><span class="badge" :class="subStatus.opensubtitlesUser ? 'badge-admin' : 'badge-banned'">{{ subStatus.opensubtitlesUser ? t("adminConfigured") : t("adminNotConfigured") }}</span></li>
            <li><span class="strong">SubDL</span><span class="badge" :class="subStatus.subdlKey ? 'badge-admin' : 'badge-banned'">{{ subStatus.subdlKey ? t("adminConfigured") : t("adminNotConfigured") }}</span></li>
          </ul>
          <form class="admin-form" @submit.prevent="actSubTest">
            <input v-model="subTestTitle" type="text" aria-label="Test title" />
            <button type="submit" class="acc-btn">{{ t("adminTestSearch") }}</button>
          </form>
          <p v-if="subTestResult" class="user-meta">{{ subTestResult.title }}: {{ subTestResult.total }} · {{ Object.entries(subTestResult.bySource || {}).map(([k, v]) => `${k}: ${v}`).join(" · ") }}</p>
          <h3 class="detail-h">{{ t("adminStreamErrors") }}</h3>
          <p v-if="!streamErrors.length">{{ t("adminNoItems") }}</p>
          <ul class="plain-list">
            <li v-for="e in streamErrors" :key="e.id">
              <span class="strong">{{ e.title || e.id }}</span>
              <span class="user-meta mono">{{ e.id }} · user {{ e.userId ?? "-" }} · {{ fmtDateTime(e.createdAt) }}</span>
            </li>
          </ul>
        </section>

        <!-- Activity -->
        <section v-if="section === 'activity'" class="acc-card">
          <ul class="plain-list">
            <li v-for="a in activity" :key="a.id">
              <span class="strong">{{ a.username || "-" }}</span>
              <span class="user-meta">{{ a.type }}<span v-if="a.title"> · {{ a.title }}</span></span>
              <span class="user-meta mono">{{ a.ip }} · {{ fmtDateTime(a.createdAt) }}</span>
            </li>
          </ul>
        </section>
      </template>
    </div>
  </div>
</template>

<script setup>
import { ref, computed, onMounted, watch } from "vue";
import { useAuth } from "../stores/auth";
import { t } from "../utils/i18n";

const auth = useAuth();
const section = ref("overview");
const tabs = [
  { id: "overview", label: "adminOverview" },
  { id: "users", label: "adminUsers" },
  { id: "sessions", label: "sessionsTitle" },
  { id: "ips", label: "adminIpBlocks" },
  { id: "content", label: "adminContent" },
  { id: "settings", label: "adminSettings" },
  { id: "streams", label: "adminStreams" },
  { id: "parties", label: "adminParties" },
  { id: "system", label: "adminSystem" },
  { id: "activity", label: "activityTitle" },
];
const denied = ref(false);
const loading = ref(true);
const notice = ref("");
const error = ref("");
const overview = ref({});
const users = ref([]);
const userQuery = ref("");
const createForm = ref({ username: "", email: "", password: "" });
const detailFor = ref(null);
const detail = ref(null);
const banFor = ref(null);
const banForm = ref({ reason: "", days: "" });
const editFor = ref(null);
const editForm = ref({ username: "", email: "" });
const resetFor = ref(null);
const resetPassword = ref("");
const confirmDeleteId = ref(null);
const sessions = ref([]);
const revokeArm = ref(null);
const ipBlocks = ref([]);
const ipForm = ref({ value: "", reason: "", days: "" });
const suppressions = ref([]);
const dmcaForm = ref({ matchText: "", note: "" });
const catalogQuery = ref("");
const catalogItems = ref([]);
const catalogArm = ref(null);
const purgeArm = ref(false);
const settingsForm = ref({ maintenance: false, registrationsOpen: true, customTorrentsOpen: true, trailersOpen: true, kidsModeEnforced: false, announcement: "", discordInviteUrl: "", maxSessions: 4, maxEncodes: 2, sessionDays: 30 });
const streams = ref([]);
const killAllArm = ref(false);
const parties = ref([]);
const partyArm = ref(null);
const systemInfo = ref(null);
const vacuumArm = ref(false);
const subStatus = ref(null);
const subTestTitle = ref("Avengers Infinity War");
const subTestResult = ref(null);
const streamErrors = ref([]);
const activity = ref([]);

const uptimeText = computed(() => {
  const s = Number(overview.value.uptimeSec) || 0;
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  return d > 0 ? `${d}d ${h}h` : h > 0 ? `${h}h ${m}m` : `${m}m`;
});

function fmtDate(ts) { return ts ? new Date(ts).toLocaleDateString() : "-"; }
function fmtDateTime(ts) { return ts ? new Date(ts).toLocaleString() : "-"; }
function fmtTime(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}` : `${m}:${String(r).padStart(2, "0")}`;
}
function fmtBytes(n) {
  if (n == null || !Number.isFinite(Number(n))) return "-";
  const b = Number(n);
  if (b >= 1073741824) return `${(b / 1073741824).toFixed(1)}GB`;
  if (b >= 1048576) return `${(b / 1048576).toFixed(0)}MB`;
  return `${b}B`;
}
async function api(path, opts = {}) {
  const r = await fetch(path, {
    method: opts.method || "GET",
    credentials: "include",
    cache: "no-store",
    headers: opts.body ? { "Content-Type": "application/json" } : {},
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
  return j;
}
async function run(fn, okMsg) {
  error.value = "";
  try {
    await fn();
    if (okMsg) notice.value = okMsg;
  } catch (e) {
    error.value = e.message || String(e);
  }
}
async function loadOverview() { overview.value = await api("/api/admin/overview"); }
async function loadUsers() {
  const q = userQuery.value.trim();
  const j = await api(`/api/admin/users?limit=100${q ? `&q=${encodeURIComponent(q)}` : ""}`);
  users.value = j.users || [];
}
async function loadSessions() { sessions.value = (await api("/api/admin/sessions")).sessions || []; }
async function loadIps() { ipBlocks.value = (await api("/api/admin/ip-blocks")).blocks || []; }
async function loadDmca() { suppressions.value = (await api("/api/admin/dmca")).suppressions || []; }
async function loadCatalog() {
  const q = catalogQuery.value.trim();
  const j = await api(`/api/admin/catalog?limit=50${q ? `&q=${encodeURIComponent(q)}` : ""}`);
  catalogItems.value = j.items || [];
}
async function loadSettings() {
  const s = await api("/api/admin/settings");
  settingsForm.value = {
    maintenance: !!s.maintenance,
    registrationsOpen: !!s.registrationsOpen,
    customTorrentsOpen: s.customTorrentsOpen !== false,
    trailersOpen: s.trailersOpen !== false,
    kidsModeEnforced: !!s.kidsModeEnforced,
    announcement: s.announcement || "",
    discordInviteUrl: s.discordInviteUrl || "",
    maxSessions: s.maxSessions ?? 4,
    maxEncodes: s.maxEncodes ?? 2,
    sessionDays: s.sessionDays ?? 30,
  };
}
async function loadStreams() { streams.value = (await api("/api/admin/streams")).streams || []; }
async function loadParties() { parties.value = (await api("/api/admin/parties")).parties || []; }
async function loadSystem() {
  systemInfo.value = await api("/api/admin/system");
  subStatus.value = await api("/api/admin/subtitles-status").catch(() => null);
  streamErrors.value = (await api("/api/admin/stream-errors").catch(() => ({ errors: [] }))).errors || [];
}
async function loadActivity() { activity.value = (await api("/api/admin/activity?limit=100")).activity || []; }
async function loadSection() {
  loading.value = true;
  try {
    if (section.value === "overview") await loadOverview();
    else if (section.value === "users") await loadUsers();
    else if (section.value === "sessions") await loadSessions();
    else if (section.value === "ips") await loadIps();
    else if (section.value === "content") { await loadDmca(); await loadCatalog(); }
    else if (section.value === "settings") await loadSettings();
    else if (section.value === "streams") await loadStreams();
    else if (section.value === "parties") await loadParties();
    else if (section.value === "system") await loadSystem();
    else if (section.value === "activity") await loadActivity();
  } catch (e) {
    if (String(e.message || "").includes("Admin") || String(e.message || "").includes("Login")) denied.value = true;
    else error.value = e.message || String(e);
  } finally {
    loading.value = false;
  }
}
watch(section, loadSection);
onMounted(async () => {
  await auth.fetchMe();
  if (!auth.user || !auth.user.isAdmin) { denied.value = true; loading.value = false; return; }
  await loadSection();
});

async function toggleDetail(u) {
  if (detailFor.value === u.id) { detailFor.value = null; detail.value = null; return; }
  await run(async () => {
    const d = await api(`/api/admin/users/${u.id}`);
    try { d.history = (await api(`/api/admin/users/${u.id}/history`)).history || []; } catch (_) { d.history = []; }
    detail.value = d;
    detailFor.value = u.id;
  });
}
function startBan(u) { banFor.value = u.id; banForm.value = { reason: "", days: "" }; resetFor.value = null; editFor.value = null; }
function startReset(u) { resetFor.value = u.id; resetPassword.value = ""; banFor.value = null; editFor.value = null; }
function startEdit(u) { editFor.value = u.id; editForm.value = { username: u.username, email: u.email }; banFor.value = null; resetFor.value = null; }
async function actCreateUser() {
  await run(async () => {
    await api("/api/admin/users", { method: "POST", body: { ...createForm.value } });
    createForm.value = { username: "", email: "", password: "" };
    await loadUsers();
  }, t("adminSaved"));
}
async function actBan(u) {
  await run(async () => {
    const days = parseInt(banForm.value.days, 10);
    await api(`/api/admin/users/${u.id}/ban`, { method: "POST", body: { reason: banForm.value.reason, days: Number.isFinite(days) && days > 0 ? days : 0 } });
    banFor.value = null;
    await loadUsers();
  }, t("adminSaved"));
}
async function actUnban(u) {
  await run(async () => {
    await api(`/api/admin/users/${u.id}/unban`, { method: "POST", body: {} });
    await loadUsers();
  }, t("adminSaved"));
}
async function actSetAdmin(u, want) {
  await run(async () => {
    await api(`/api/admin/users/${u.id}/admin`, { method: "POST", body: { isAdmin: want } });
    await loadUsers();
    if (u.id === auth.user.id) await auth.fetchMe();
  }, t("adminSaved"));
}
async function actEdit(u) {
  await run(async () => {
    await api(`/api/admin/users/${u.id}/edit`, { method: "POST", body: { ...editForm.value } });
    editFor.value = null;
    await loadUsers();
  }, t("adminSaved"));
}
async function actResetPassword(u) {
  await run(async () => {
    await api(`/api/admin/users/${u.id}/password`, { method: "POST", body: { password: resetPassword.value } });
    resetFor.value = null;
    resetPassword.value = "";
  }, t("adminSaved"));
}
async function actForceLogout(u) {
  await run(async () => {
    await api(`/api/admin/users/${u.id}/logout`, { method: "POST", body: {} });
    await loadUsers();
  }, t("adminSaved"));
}
async function actDelete(u) {
  if (confirmDeleteId.value !== u.id) { confirmDeleteId.value = u.id; return; }
  await run(async () => {
    await api(`/api/admin/users/${u.id}`, { method: "DELETE" });
    confirmDeleteId.value = null;
    if (detailFor.value === u.id) detailFor.value = null;
    await loadUsers();
  }, t("adminSaved"));
}
async function actRevokeSession(s) {
  if (revokeArm.value !== s.id) { revokeArm.value = s.id; return; }
  await run(async () => {
    await api(`/api/admin/sessions/${encodeURIComponent(s.id)}`, { method: "DELETE" });
    revokeArm.value = null;
    await loadSessions();
  }, t("adminSaved"));
}
async function actBlockIp() {
  await run(async () => {
    await api("/api/admin/ip-blocks", { method: "POST", body: { value: ipForm.value.value, reason: ipForm.value.reason, days: ipForm.value.days ? Number(ipForm.value.days) : 0 } });
    ipForm.value = { value: "", reason: "", days: "" };
    await loadIps();
  }, t("adminSaved"));
}
async function actUnblockIp(b) {
  await run(async () => {
    await api(`/api/admin/ip-blocks/${encodeURIComponent(b.value)}`, { method: "DELETE" });
    await loadIps();
  }, t("adminSaved"));
}
async function actSuppress() {
  await run(async () => {
    await api("/api/admin/dmca", { method: "POST", body: { matchText: dmcaForm.value.matchText, note: dmcaForm.value.note } });
    dmcaForm.value = { matchText: "", note: "" };
    await loadDmca();
  }, t("adminSaved"));
}
async function actUnsuppress(s) {
  await run(async () => {
    await api(`/api/admin/dmca/${encodeURIComponent(s.matchText)}`, { method: "DELETE" });
    await loadDmca();
  }, t("adminSaved"));
}
async function actDeleteCatalog(it) {
  const id = it.publicId || it.key;
  if (catalogArm.value !== id) { catalogArm.value = id; return; }
  await run(async () => {
    await api(`/api/admin/catalog/${encodeURIComponent(id)}`, { method: "DELETE" });
    catalogArm.value = null;
    await loadCatalog();
  }, t("adminSaved"));
}
async function actPurgeImages() {
  if (!purgeArm.value) { purgeArm.value = true; return; }
  await run(async () => {
    const j = await api("/api/admin/purge-images", { method: "POST", body: {} });
    purgeArm.value = false;
    notice.value = `${t("adminSaved")} (${j.removed || 0})`;
  }, "");
}
async function actSaveSettings() {
  await run(async () => {
    await api("/api/admin/settings", { method: "POST", body: { ...settingsForm.value } });
  }, t("adminSaved"));
}
async function actKillStream(s) {
  await run(async () => {
    await api(`/api/admin/streams/${encodeURIComponent(s.id)}`, { method: "DELETE" });
    await loadStreams();
  }, t("adminSaved"));
}
async function actKillAllStreams() {
  if (!killAllArm.value) { killAllArm.value = true; return; }
  await run(async () => {
    await api("/api/admin/streams/kill-all", { method: "POST", body: {} });
    killAllArm.value = false;
    await loadStreams();
  }, t("adminSaved"));
}
async function actEndParty(p) {
  if (partyArm.value !== p.code) { partyArm.value = p.code; return; }
  await run(async () => {
    await api(`/api/admin/parties/${encodeURIComponent(p.code)}`, { method: "DELETE" });
    partyArm.value = null;
    await loadParties();
  }, t("adminSaved"));
}
async function actVacuum() {
  if (!vacuumArm.value) { vacuumArm.value = true; return; }
  await run(async () => {
    await api("/api/admin/system/vacuum", { method: "POST", body: {} });
    vacuumArm.value = false;
    await loadSystem();
  }, t("adminSaved"));
}
async function actSubTest() {
  await run(async () => {
    subTestResult.value = await api("/api/admin/subtitles-test", { method: "POST", body: { title: subTestTitle.value } });
  });
}
</script>

<style scoped>
.admin { min-height: 100vh; background: radial-gradient(ellipse at 50% 0%, #1b0f3b 0%, #000 55%); padding: 40px 20px 80px; color: #eee; }
.admin-inner { max-width: 960px; margin: 0 auto; }
.admin h1 { font-size: clamp(28px, 5vw, 42px); font-weight: 900; margin: 0 0 6px; }
.admin-sub { color: rgba(255,255,255,0.65); font-weight: 700; margin: 0 0 20px; display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.badge { font-size: 10px; font-weight: 900; letter-spacing: 1px; padding: 3px 8px; border-radius: 999px; text-transform: uppercase; }
.badge-admin { background: rgba(255,210,74,0.18); color: #ffd24a; border: 1px solid rgba(255,210,74,0.5); }
.badge-banned { background: rgba(255,42,110,0.16); color: #ff8fa3; border: 1px solid rgba(255,42,110,0.5); }
.admin-tabs { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 16px; }
.admin-tabs button { background: rgba(255,255,255,0.07); border: 1px solid rgba(255,255,255,0.16); color: #fff; font: inherit; font-size: 13px; font-weight: 800; border-radius: 999px; padding: 10px 16px; min-height: 44px; cursor: pointer; }
.admin-tabs button.active { background: #ff2a6e; border-color: #ff2a6e; }
.admin-notice { color: #05d9e8; font-weight: 700; }
.admin-error { color: #ff8fa3; font-weight: 700; }
.acc-card { background: rgba(255,255,255,0.05); border: 1px solid rgba(255,255,255,0.1); border-radius: 16px; padding: 22px; margin-bottom: 18px; }
.acc-btn { display: inline-flex; align-items: center; justify-content: center; gap: 8px; background: #ff2a6e; color: #fff; border: none; border-radius: 10px; padding: 11px 18px; font: inherit; font-size: 14px; font-weight: 800; cursor: pointer; text-decoration: none; min-height: 44px; }
.acc-btn:hover { filter: brightness(1.12); }
.acc-label { display: block; font-weight: 800; font-size: 13px; margin: 16px 0 6px; color: rgba(255,255,255,0.8); }
.acc-check { display: flex; align-items: center; gap: 10px; font-weight: 800; font-size: 14px; margin-top: 14px; cursor: pointer; }
.acc-card textarea, .settings-grid input { width: 100%; box-sizing: border-box; background: rgba(0,0,0,0.3); border: 1px solid rgba(255,255,255,0.2); border-radius: 10px; color: #fff; font: inherit; font-size: 15px; padding: 11px 12px; min-height: 44px; }
.settings-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(180px, 1fr)); gap: 14px; margin-top: 8px; }
.admin-search, .admin-form { display: flex; gap: 8px; flex-wrap: wrap; margin-bottom: 16px; align-items: center; }
.admin-search input, .admin-form input, .user-form input { flex: 1; min-width: 140px; background: rgba(0,0,0,0.3); border: 1px solid rgba(255,255,255,0.2); border-radius: 10px; color: #fff; font: inherit; font-size: 15px; padding: 11px 12px; min-height: 44px; box-sizing: border-box; }
.stat-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 12px; }
.stat { background: rgba(0,0,0,0.3); border: 1px solid rgba(255,255,255,0.1); border-radius: 12px; padding: 16px; display: flex; flex-direction: column; gap: 4px; }
.stat-num { font-size: 26px; font-weight: 900; color: #fff; }
.stat-num.small { font-size: 15px; word-break: break-all; }
.stat-num small { font-size: 13px; color: rgba(255,255,255,0.6); }
.stat-label { font-size: 12px; font-weight: 700; color: rgba(255,255,255,0.6); text-transform: uppercase; letter-spacing: 0.5px; }
.user-list, .plain-list { list-style: none; margin: 0; padding: 0; }
.user-row { border-top: 1px solid rgba(255,255,255,0.09); padding: 14px 0; display: flex; flex-wrap: wrap; gap: 10px; align-items: flex-start; }
.user-main { flex: 1; min-width: 200px; display: flex; flex-wrap: wrap; gap: 6px 10px; align-items: center; }
.user-name { background: none; border: none; color: #05d9e8; font: inherit; font-size: 16px; font-weight: 900; cursor: pointer; padding: 4px 0; }
.user-meta { display: block; font-size: 12.5px; color: rgba(255,255,255,0.6); flex-basis: 100%; }
.ban-meta { color: #ff8fa3; }
.user-actions, .stream-actions { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; margin-bottom: 12px; }
.mini-btn { background: rgba(255,255,255,0.08); border: 1px solid rgba(255,255,255,0.2); color: #fff; font: inherit; font-size: 12px; font-weight: 800; border-radius: 999px; padding: 8px 12px; min-height: 36px; cursor: pointer; text-decoration: none; display: inline-flex; align-items: center; }
.mini-btn:hover { border-color: #05d9e8; color: #05d9e8; }
.mini-btn.danger { border-color: rgba(255,42,110,0.5); color: #ff8fa3; }
.mini-btn.danger:hover { border-color: #ff2a6e; color: #ff2a6e; }
.mini-btn.armed { background: #ff2a6e; color: #fff; border-color: #ff2a6e; }
.linkish { text-decoration: none; }
.user-form { flex-basis: 100%; display: flex; gap: 8px; flex-wrap: wrap; }
.user-detail { flex-basis: 100%; background: rgba(0,0,0,0.3); border: 1px solid rgba(255,255,255,0.1); border-radius: 12px; padding: 14px; }
.detail-h { font-size: 12px; font-weight: 900; letter-spacing: 1px; text-transform: uppercase; color: rgba(255,255,255,0.55); margin: 18px 0 6px; }
.mini-list { list-style: none; margin: 6px 0 0; padding: 0; font-size: 12.5px; color: rgba(255,255,255,0.7); }
.mini-list li { display: flex; gap: 12px; flex-wrap: wrap; padding: 4px 0; border-top: 1px solid rgba(255,255,255,0.06); }
.plain-list li { display: flex; flex-wrap: wrap; gap: 8px 14px; align-items: center; padding: 10px 0; border-top: 1px solid rgba(255,255,255,0.09); }
.plain-list .strong { font-weight: 800; }
.mono { font-family: ui-monospace, Menlo, monospace; }
.ua { opacity: 0.55; }
.admin-loading { display: flex; justify-content: center; padding: 30px 0; }
@media (max-width: 640px) {
  .admin { padding: 24px 12px 60px; }
  .acc-card { padding: 16px; }
  .user-actions .mini-btn { min-height: 44px; }
  .admin-search input, .admin-form input { flex: 1 1 100%; }
}
</style>
