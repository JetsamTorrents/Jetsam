<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<template>
  <div class="watch" :class="{ 'play-mode': isPlayPage, theatre: theatre }">
    <!-- banner (detail page only; the /play player page is full-bleed video) -->
    <div class="w-banner" v-if="item && !isPlayPage">
      <div class="w-banner-bg" v-if="item.backdrop || item.poster" :style="{ backgroundImage: `url(${item.backdrop || item.poster})` }"></div>
      <div class="w-banner-scrim"></div>
    </div>

    <!-- content -->
    <div class="w-body" :class="{ 'play-body': isPlayPage }" v-if="item">
      <div v-if="isPlayPage" class="play-top" :class="{ 'popout-mode': popupMode }">
        <button v-if="popupMode" type="button" class="play-back" @click="closePopout"><i class="fa-solid fa-xmark"></i> {{ t("popupClose") }}</button>
        <router-link v-else :to="detailPath" class="play-back"><i class="fa-solid fa-arrow-left"></i> Details</router-link>
        <span class="play-title">{{ item.title }}</span>
      </div>
      <div class="w-head" v-if="!isPlayPage">
        <img class="w-poster" v-if="item.poster" loading="lazy" :src="item.poster" :alt="item.title" />
        <div class="w-head-text">
          <h1 class="w-title">{{ item.title }}</h1>
          <div class="w-meta">
            <span class="w-rate">★ {{ formatRating(item.rating) || "NR" }}</span>
            <span v-if="item.year" class="m-dot">·</span><span v-if="item.year">{{ item.year }}</span>
            <span v-if="item.ageRating" class="m-dot">·</span><span v-if="item.ageRating" class="age-badge">{{ item.ageRating }}</span>
            <span v-if="runtimeLabel" class="m-dot">·</span><span v-if="runtimeLabel">{{ runtimeLabel }}</span>
            <span v-if="item.genres?.length" class="m-dot">·</span><span v-if="item.genres?.length">{{ item.genres.slice(0, 3).join(" · ") }}</span>
            <span v-if="item.episodes" class="m-dot">·</span><span v-if="item.episodes">{{ formatEpisodeCount(item.episodes) }}</span>
          </div>

          <div class="w-actions">
            <button v-if="isPlayPage && !playing" class="btn-play" :disabled="!servers.length || startingServer >= 0" @click="switchServer(activeServer)"><i class="fa-solid fa-play"></i> {{ t("btnPlay") }}</button>
            <button v-else-if="!isPlayPage" class="btn-play" :disabled="!servers.length && !(item.episodeList && item.episodeList.length)" @click="goPlay"><i class="fa-solid fa-play"></i> {{ t("homeWatch") }}</button>
            <button class="btn-ghost" @click="createParty"><i class="fa-solid fa-users"></i> {{ t("btnWatchParty") }}</button>
            <button v-if="trailerHref" type="button" class="btn-ghost" @click="trailerOpen = true"><i class="fa-solid fa-circle-play" aria-hidden="true"></i> {{ trailerLabel }}</button>
            <router-link v-if="isPlayPage" :to="detailPath" class="btn-ghost">{{ t("btnDetails") }}</router-link>
            <button class="btn-ghost" v-if="playing" @click="stop()">{{ t("btnStop") }}</button>
            <span v-if="!isPlayPage && item.publicId" class="ia-wrap"><ItemActions :item="item" /></span>
          </div>
        </div>
      </div>

      <!-- Detail page: description lives where the server list used to be.
           Watch navigates client-side to /watch/:id/play (no reload). -->
      <section v-if="!isPlayPage && item.overview" class="w-desc">
        <h2>{{ t("desc") }}</h2>
        <p :class="{ blurred: !spoilerRevealed }">{{ item.overview }}</p>
        <button v-if="!spoilerRevealed" type="button" class="w-spoiler" @click="spoilerRevealed = true"><i class="fa-solid fa-eye-slash" aria-hidden="true"></i> {{ t("spoilerTap") }}</button>
      </section>

      <!-- Grouped shows/anime: episode index on the detail page. The show
           item itself carries no sources; each episode row is playable. -->
      <section v-if="!isPlayPage && sortedEpisodes.length" class="w-eps">
        <template v-if="regularEpisodes.length">
          <h2>{{ t("episodesWord") }}</h2>
          <div class="ep-list">
            <div class="ep-row" v-for="ep in visibleRegularEpisodes" :key="`${ep.publicId}:${ep.episode}`">
              <img v-if="ep.poster" class="ep-thumb" loading="lazy" :src="ep.poster" :alt="ep.title" />
              <div v-else class="ep-thumb ep-fallback" aria-hidden="true">{{ ep.label }}</div>
              <div class="ep-main">
                <div class="ep-code">{{ epCode(ep) }}</div>
                <div class="ep-title">{{ ep.title }}</div>
              </div>
              <div class="ep-btns">
                <router-link :to="`/watch/${encodeURIComponent(ep.publicId)}/play${epPlaySuffix(ep)}`" class="ep-play"><i class="fa-solid fa-play"></i> {{ t("btnPlay") }}</router-link>
                <router-link :to="`/watch/${encodeURIComponent(ep.publicId)}`" class="ep-info">{{ t("btnDetails") }}</router-link>
              </div>
            </div>
          </div>
          <button v-if="regularEpisodes.length > EP_WINDOW && !regularEpsExpanded" type="button" class="ep-more" @click="regularEpsExpanded = true">{{ t("viewAll") }} ({{ regularEpisodes.length }})</button>
        </template>
        <template v-if="specialEpisodes.length">
          <h2>{{ t("specialsWord") }}</h2>
          <div class="ep-list">
            <div class="ep-row" v-for="ep in visibleSpecialEpisodes" :key="`${ep.publicId}:${ep.episode}:${ep.code}`">
              <img v-if="ep.poster" class="ep-thumb" loading="lazy" :src="ep.poster" :alt="ep.title" />
              <div v-else class="ep-thumb ep-fallback" aria-hidden="true">SPECIAL</div>
              <div class="ep-main">
                <div class="ep-code">{{ epCode(ep) }} <span class="ep-tag-special">SPECIAL</span></div>
                <div class="ep-title">{{ ep.title }}</div>
              </div>
              <div class="ep-btns">
                <router-link :to="`/watch/${encodeURIComponent(ep.publicId)}/play${epPlaySuffix(ep)}`" class="ep-play"><i class="fa-solid fa-play"></i> {{ t("btnPlay") }}</router-link>
                <router-link :to="`/watch/${encodeURIComponent(ep.publicId)}`" class="ep-info">{{ t("btnDetails") }}</router-link>
              </div>
            </div>
          </div>
          <button v-if="specialEpisodes.length > EP_WINDOW && !specialEpsExpanded" type="button" class="ep-more" @click="specialEpsExpanded = true">{{ t("viewAll") }} ({{ specialEpisodes.length }})</button>
        </template>
      </section>
      <p class="w-none" v-if="!isPlayPage && !servers.length && !sortedEpisodes.length && !loading && !error">{{ t("noSources") }}</p>

      <!-- Player page: the video player is the page. Servers, subtitles,
           party, share and cast all live in overlay panels on the player. -->
      <template v-if="isPlayPage">

        <div class="w-player" v-if="playing" ref="playerWrap" tabindex="0" @keydown="onPlayerKeys" @pointermove="pokeControls" @pointerdown="pokeControls" @touchstart="pokeControls" :class="{ 'subs-open': subsOpen, 'controls-hidden': !controlsVisible }">
          <video ref="video" playsinline preload="auto" class="player-el" />
          <div v-if="activeCueText" class="sub-overlay" :style="subOverlayStyle">{{ activeCueText }}</div>
          <button v-if="skipIntroVisible" type="button" class="skip-intro-btn" @click.stop="skipIntro"><i class="fa-solid fa-forward-step" aria-hidden="true"></i> Skip intro</button>
          <button v-if="isPaused && !streamError && !streamState" type="button" class="center-play" @click="togglePlay" aria-label="Play"><i class="fa-solid fa-play"></i></button>
          <div class="player-status" :class="{ 'is-error': streamError }" v-if="streamState" aria-live="polite" role="status">
            <div v-if="!streamError" class="loading-orbit" aria-hidden="true"><span></span><i></i></div>
            <div v-if="!streamError" class="loading-copy">
              <span class="loading-eyebrow">JETSAM PLAYER</span>
              <strong>{{ streamState }}</strong>
              <span class="loading-source">Trying {{ sourceName(activeServer) }}</span>
            </div>
            <span v-else class="status-text">{{ streamState }}</span>
            <div v-if="streamError" class="status-actions">
              <button type="button" class="status-btn" @click.stop="retryCurrentServer"><i class="fa-solid fa-rotate-right" aria-hidden="true"></i> Retry {{ sourceName(activeServer) }}</button>
              <button v-if="servers.length > 1" type="button" class="status-btn status-btn-primary" @click.stop="failoverToNextServer()"><i class="fa-solid fa-server" aria-hidden="true"></i> Try another source</button>
              <button type="button" class="status-btn" @click.stop="openServerPanelFromError"><i class="fa-solid fa-list" aria-hidden="true"></i> Choose source</button>
            </div>
          </div>

          <div v-if="subsOpen" class="subs-panel" @click.stop>
            <div class="subs-head">
              <span>{{ t("btnSubtitles") }}</span>
              <button type="button" @click="subsOpen = false" aria-label="Close subtitles">×</button>
            </div>
            <div class="subs-row">
              <div class="langdd" :class="{ open: langMenuOpen }" @keydown.esc="langMenuOpen = false">
                <button type="button" class="langdd-btn" @click.stop="langMenuOpen = !langMenuOpen" :aria-expanded="langMenuOpen" aria-haspopup="listbox" aria-label="Subtitle language">
                  <span v-if="currentLangOpt" class="flag" v-html="currentLangFlag" aria-hidden="true"></span>
                  <span v-else class="flag" aria-hidden="true"><i class="fa-solid fa-globe"></i></span>
                  <span class="langdd-label">{{ currentLangLabel }}</span>
                  <i class="fa-solid fa-chevron-down langdd-chev" aria-hidden="true"></i>
                </button>
                <div v-if="langMenuOpen" class="langdd-list" role="listbox" @click.stop>
                  <button type="button" class="langdd-opt" :class="{ active: subLang === 'all' }" role="option" :aria-selected="subLang === 'all'" @click="pickLang('all')">
                    <span class="flag" aria-hidden="true"><i class="fa-solid fa-globe"></i></span>
                    <span>{{ t("allLangs") }}</span>
                  </button>
                  <button v-for="l in subLangOptions" :key="l.code3" type="button" class="langdd-opt" :class="{ active: subLang === l.code3 }" role="option" :aria-selected="subLang === l.code3" @click="pickLang(l.code3)">
                    <span class="flag" v-html="flagHtml(l.code2)" aria-hidden="true"></span>
                    <span>{{ l.name }}</span>
                  </button>
                </div>
              </div>
              <button type="button" :disabled="subsLoading" @click="searchSubtitles">{{ subsLoading ? t("searchingShort") : t("searchBtn") }}</button>
            </div>
            <div class="sub-settings">
              <label>Size <span>{{ subSettings.size }}px</span><input v-model.number="subSettings.size" type="range" min="14" max="30" step="1" aria-label="Subtitle size" /></label>
              <label>Text <input v-model="subSettings.color" type="color" aria-label="Subtitle text color" /></label>
              <label>Background <input v-model.number="subSettings.bg" type="range" min="0" max="0.9" step="0.05" aria-label="Subtitle background opacity" /></label>
              <label>Above controls <input v-model.number="subSettings.offset" type="range" min="0" max="80" step="4" aria-label="Subtitle position above controls" /></label>
              <label class="sub-check"><input v-model="subSettings.bold" type="checkbox" /> Bold</label>
            </div>
            <button type="button" class="sub-off" @click="clearSubtitles">{{ t("offBtn") }}</button>
            <p v-if="subsError" class="subs-note subs-error">{{ subsError }}</p>
            <p v-if="subsLoading" class="subs-note">{{ t("searchingSubs") }}</p>
            <p v-else-if="subsSearched && !subtitleResults.length" class="subs-note">{{ t("noSubs") }}</p>
            <div v-for="s in subtitleResults" :key="s.id" class="sub-item" :class="{ active: activeSubtitleId === s.id }">
              <button type="button" @click="loadSubtitle(s)">
                <span class="sub-flag" v-html="flagHtml(s.language)" aria-hidden="true"></span>
                <span class="sub-lang">{{ langName(s.language) }}</span>
                <span class="sub-source">{{ s.source || "OpenSubtitles" }}</span>
                <span class="sub-file">{{ s.fileName }}</span>
                <span v-if="s.rating" class="sub-rating">★ {{ s.rating }}</span>
              </button>
            </div>
          </div>

          <div v-if="serverPanelOpen" class="subs-panel side-panel" @click.stop>
            <div class="subs-head">
              <span><i class="fa-solid fa-server"></i> {{ t("btnServers") }}</span>
              <button type="button" @click="serverPanelOpen = false" aria-label="Close servers">×</button>
            </div>
            <p class="subs-note">{{ t("switchingNote") }}</p>
            <div class="transport-row">
              <label for="playback-transport">Playback transport <span class="transport-active">Active: {{ activeTransport.toUpperCase() }}</span></label>
              <select id="playback-transport" v-model="transportPreference" aria-label="Playback transport">
                <option value="auto">Auto (HLS → WSS)</option>
                <option value="hls">HLS</option>
                <option value="wss">WSS / MSE</option>
                <option value="webrtc" :disabled="!webrtcAvailable">WebRTC{{ webrtcAvailable ? "" : " (not available on this VPS)" }}</option>
              </select>
            </div>
            <div v-for="(m, i) in servers" :key="i" class="sub-item server-item" :class="{ active: i === activeServer }">
              <button type="button" :disabled="startingServer === i" @click="pickServer(i)">
                <span v-if="startingServer === i" class="s-spin" aria-hidden="true"></span>
                <i v-else-if="i === activeServer" class="fa-solid fa-check"></i>
                <span class="sub-lang">{{ m.name || sourceName(i) }}</span>
                <span v-if="i === activeServer && !startingServer" class="sub-source">Current</span>
              </button>
            </div>
            <p v-if="!servers.length" class="subs-note">{{ t("noSources") }}</p>
          </div>

          <div v-if="partyOpen" class="subs-panel side-panel party-panel" @click.stop>
            <div class="subs-head">
              <span><i class="fa-solid fa-users"></i> {{ t("btnWatchParty") }}</span>
              <button type="button" @click="partyOpen = false" aria-label="Close watch party">×</button>
            </div>
            <template v-if="partyCode && partyState">
              <p class="subs-note">Share this link. Anyone with it can join, no account needed.</p>
              <div class="party-code">{{ partyCode }}</div>
              <button type="button" class="party-copy party-share-btn" @click="copyPartyLink"><i class="fa-solid fa-link"></i> Copy party link</button>
              <p v-if="partyIsHost" class="party-role"><i class="fa-solid fa-crown"></i> You are the host. Your play, pause and seek control everyone.</p>
              <p v-else class="party-role"><i class="fa-solid fa-tv"></i> Following the host. Playback syncs automatically.</p>

              <div class="party-members">
                <span class="party-members-label">Watching ({{ partyParticipants.length }})</span>
                <ul>
                  <li v-for="p in partyParticipants" :key="p.pid" :class="{ me: p.pid === partyPid }">
                    <span class="dot" :class="p.online ? 'dot-live' : 'dot-off'"></span>
                    {{ p.name }}<em v-if="p.pid === partyHostPid">host</em>
                  </li>
                </ul>
              </div>

              <div v-if="auth.user && partyFriends.length" class="party-members">
                <span class="party-members-label">Invite friends</span>
                <ul>
                  <li v-for="f in partyFriends" :key="f.id">
                    <span class="dot" :class="f.online ? 'dot-live' : 'dot-off'"></span>
                    {{ f.username }}
                    <button type="button" class="party-invite-btn" @click="inviteFriend(f)">Invite</button>
                  </li>
                </ul>
              </div>

              <div v-if="!kidsMode.enabled" class="party-chat">
                <div class="party-chat-log" ref="partyChatLog">
                  <p v-for="m in partyMessages" :key="m.id" :class="{ sys: m.pid === 'system' }">
                    <strong v-if="m.pid !== 'system'">{{ m.name }}</strong> {{ m.body }}
                  </p>
                  <p v-if="!partyMessages.length" class="party-chat-empty">Say hi to the party.</p>
                </div>
                <form class="party-chat-form" @submit.prevent="sendPartyChat">
                  <input v-model="partyChatInput" maxlength="500" placeholder="Message the party" />
                  <button type="submit" :disabled="!partyChatInput.trim()" aria-label="Send"><i class="fa-solid fa-paper-plane"></i></button>
                </form>
              </div>

              <button v-if="!partyIsHost && auth.user" type="button" class="party-copy party-claim" @click="claimHost">
                <i class="fa-solid fa-crown"></i> Claim host
              </button>
              <button v-if="partyIsHost" type="button" class="party-copy party-end" @click="endMyParty">
                <i class="fa-solid fa-xmark"></i> End party
              </button>
              <button v-else type="button" class="party-copy party-leave" @click="leaveParty">
                Leave party
              </button>
            </template>
            <template v-else>
              <p class="subs-note">Start a synced watch party for this title. Friends join with a link, no account needed.</p>
              <button v-if="auth.user" type="button" class="party-copy" :disabled="partyBusy" @click="createParty">
                <span v-if="partyBusy" class="s-spin" aria-hidden="true"></span>
                {{ partyBusy ? "Creating…" : "Create party" }}
              </button>
              <p v-else class="subs-note party-guest-note">Sign in to create a party. Guests can join with a code or link.</p>
              <label class="party-join-label">
                Have a code?
                <input v-model="partyJoinCodeInput" class="party-name" maxlength="8" placeholder="ABCD2345" />
              </label>
              <button type="button" class="party-copy" :disabled="partyBusy || !partyJoinCodeInput.trim()" @click="joinByCode">
                Join party
              </button>
            </template>
          </div>

          <div v-if="toastMsg" class="player-toast" role="status"><i class="fa-solid fa-circle-info" aria-hidden="true"></i><span>{{ toastMsg }}</span></div>

          <div class="controls" @click.stop="blurControlButton">
            <button type="button" class="ctl-btn" @click="togglePlay" :aria-label="isPaused ? t('btnPlay') : t('btnPause')"><i :class="isPaused ? 'fa-solid fa-play' : 'fa-solid fa-pause'"></i><span class="tip">{{ isPaused ? t("btnPlay") : t("btnPause") }}</span></button>
            <span class="ctime">{{ formatTime(playTime) }}<span class="ctime-total"> / {{ formatTime(playDuration) }}</span></span>
            <div
              ref="progressBar"
              class="progress"
              role="slider"
              aria-label="Seek"
              :aria-valuemin="0"
              :aria-valuemax="Math.round(playDuration || 0)"
              :aria-valuenow="Math.round(playTime || 0)"
              @pointerdown="startSeek"
              @pointermove="moveSeek"
              @pointerup="endSeek"
              @pointercancel="endSeek"
            >
              <div class="progress-buffered" :style="{ width: bufferedPct + '%' }"></div>
              <div class="progress-played" :style="{ width: playedPct + '%' }"></div>
              <div class="progress-thumb" :style="{ left: playedPct + '%' }"></div>
            </div>
            <button type="button" class="ctl-btn mute-btn" @click="toggleMute" :aria-label="isMuted ? t('btnUnmute') : t('btnMute')"><i :class="isMuted || volume === 0 ? 'fa-solid fa-volume-xmark' : 'fa-solid fa-volume-high'"></i><span class="tip">{{ isMuted ? t("btnUnmute") : t("btnMute") }}</span></button>
            <input v-model.number="volume" class="vol" type="range" min="0" max="1" step="0.05" aria-label="Volume" @input="setVolume" />
            <button type="button" class="ctl-btn cc-btn" :class="{ active: subsOpen || !!activeSubtitleId }" @click="toggleSubs" :aria-label="t('btnSubtitles')"><i class="fa-solid fa-closed-captioning"></i><span class="tip">{{ t("btnSubtitles") }}</span></button>
            <button type="button" class="ctl-btn" :class="{ active: serverPanelOpen }" @click="toggleServerPanel" :aria-label="t('btnServers')"><i class="fa-solid fa-server"></i><span class="tip">{{ t("btnServers") }}</span></button>
            <button type="button" class="ctl-btn party-btn" @click="openParty" :aria-label="t('btnWatchParty')"><i class="fa-solid fa-users"></i><span class="party-label">{{ t("btnWatchParty") }}</span><span class="tip">{{ t("btnWatchParty") }}</span></button>
            <button type="button" class="ctl-btn ctl-extra" @click="shareVideo" :aria-label="t('btnShare')"><i class="fa-solid fa-share-nodes"></i><span class="tip">{{ t("btnShare") }}</span></button>
            <button type="button" class="ctl-btn ctl-extra" @click="castVideo" :aria-label="t('btnCast')"><i class="fa-solid fa-tv"></i><span class="tip">{{ t("btnCast") }}</span></button>
            <button type="button" class="ctl-btn ctl-extra" :class="{ active: theatre }" @click="toggleTheatre" :aria-label="t('btnTheatre')"><i class="fa-solid fa-film"></i><span class="tip">{{ t("btnTheatre") }}</span></button>
            <button type="button" class="ctl-btn ctl-extra" :class="{ active: autoNextEnabled }" @click="toggleAutoNext" aria-label="Autoplay next episode"><i class="fa-solid fa-circle-play"></i><span class="tip">Autoplay next episode</span></button>
            <button type="button" class="ctl-btn ctl-extra" @click="popoutVideo" :aria-label="t('btnPopout')"><i class="fa-solid fa-up-right-and-down-left-from-center"></i><span class="tip">{{ t("popoutTip") }}</span></button>
            <button type="button" class="ctl-btn" @click="toggleFullscreen" :aria-label="t('btnFullscreen')"><i class="fa-solid fa-expand"></i><span class="tip">{{ t("btnFullscreen") }}</span></button>
          </div>
        </div>
        <div class="w-placeholder" v-else-if="item">
          <img v-if="item.poster" :src="item.poster" :alt="item.title" />
          <div class="ph-scrim"></div>
          <button class="big-play" :disabled="!servers.length || startingServer >= 0" @click="switchServer(activeServer)" aria-label="Play"><i class="fa-solid fa-play"></i></button>
          <p class="ph-hint" v-if="servers.length">{{ t("clickStart") }} · {{ sourceName(activeServer) }}</p>
        </div>

        <p class="w-none" v-if="!servers.length && !loading && !error">{{ t("noSources") }}</p>

        <section v-if="!popupMode && item.overview" class="w-desc play-desc">
          <h2>{{ t("desc") }}</h2>
          <p :class="{ blurred: !spoilerRevealed }">{{ item.overview }}</p>
          <button v-if="!spoilerRevealed" type="button" class="w-spoiler" @click="spoilerRevealed = true"><i class="fa-solid fa-eye-slash" aria-hidden="true"></i> {{ t("spoilerTap") }}</button>
        </section>
      </template>
    </div>

    <!-- centered loading / error -->
    <div class="center-status" v-if="loading">
      <div class="spinner"></div>
      <p>Loading…</p>
    </div>
    <div class="center-status" v-else-if="error">
      <p class="home-error">{{ error }}</p>
      <button class="btn-ghost" @click="loadItem">Retry</button>
    </div>
    <TrailerModal v-model:open="trailerOpen" :trailer-url="item?.trailerUrl" :title="item?.title" :public-id="item?.publicId" />
  </div>
</template>
<script setup>
import { ref, computed, onMounted, onBeforeUnmount, watch, nextTick } from "vue";
import { useRoute, useRouter } from "vue-router";
import Hls from "hls.js";
import { useAuth } from "../stores/auth";
import { useKidsMode } from "../stores/kidsMode";
import { setPageMeta, itemJsonLd, absoluteUrl, formatRating, formatEpisodeCount } from "../utils/meta";
import { flagSvg, LANG_NATIVE } from "../utils/flags";
import { t } from "../utils/i18n";
import ItemActions from "../components/ItemActions.vue";
import TrailerModal from "../components/TrailerModal.vue";
import {
  createParty as apiCreateParty,
  getParty as apiGetParty,
  joinParty as apiJoinParty,
  syncParty as apiSyncParty,
  chatParty as apiChatParty,
  pingParty as apiPingParty,
  claimParty as apiClaimParty,
  endParty as apiEndParty,
  partyUrl,
  getGuestId,
} from "../utils/party";

const route = useRoute();
const router = useRouter();
const auth = useAuth();
const kidsMode = useKidsMode();
const video = ref(null);
const item = ref(null);
const customMeta = ref(null);
const loading = ref(true);
const error = ref("");
const revealed = ref(false);
const activeServer = ref(0);
const playing = ref(false);
const session = ref(null);
const streamState = ref("");
const spoilerRevealed = ref(false);
const streamError = ref(false);
const introSegment = ref(null);
let introRequestController = null;
const skipIntroVisible = computed(() => {
  const segment = introSegment.value;
  if (!segment || !playing.value || isPaused.value) return false;
  const now = playTime.value;
  return now >= segment.start && now < segment.end && segment.end - now >= 2;
});
let pollStartedAt = 0;
function setStreamError(msg) {
  streamError.value = true;
  streamState.value = msg;
  // Pin the control bar open on error: the servers button in it is the way
  // out of a dead source, and the auto-hide timer must not bury it.
  controlsVisible.value = true;
  if (controlsTimer) { clearTimeout(controlsTimer); controlsTimer = null; }
}
function clearStreamState() {
  streamError.value = false;
  streamState.value = "";
}
const resumeTime = ref(0);
const startingServer = ref(-1);
const transportPreference = ref((() => {
  try {
    const saved = localStorage.getItem("jetsam-playback-transport");
    return ["auto", "hls", "wss"].includes(saved) ? saved : "auto";
  } catch (_) { return "auto"; }
})());
const activeTransport = ref("hls");
const webrtcAvailable = ref(false);
const playerWrap = ref(null);
const progressBar = ref(null);
const isPaused = ref(true);
const isMuted = ref(false);
const volume = ref(1);
const playTime = ref(0);
const playDuration = ref(0);
const bufferedEnd = ref(0);
const draggingSeek = ref(false);
const subsOpen = ref(false);
const subsLoading = ref(false);
const subsSearched = ref(false);
const preferredLang2 = (navigator.language || "en").slice(0, 2).toLowerCase();
const PREF3 = {
  en: "eng", es: "spa", fr: "fre", de: "ger", ar: "ara", pt: "por", hi: "hin", it: "ita", ru: "rus",
  ko: "kor", ja: "jpn", zh: "zho", nl: "dut", sv: "swe", no: "nor", da: "dan", fi: "fin", pl: "pol", tr: "tur",
  uk: "ukr", id: "ind", vi: "vie", th: "tha", he: "heb", fa: "per", ur: "urd", bn: "ben", el: "ell", cs: "ces",
  sk: "slk", sl: "slv", hu: "hun", ro: "ron", bg: "bul", hr: "hrv", sr: "srp", sq: "sqi", et: "est", lv: "lav",
  lt: "lit", am: "amh", kk: "kaz", uz: "uzb", mn: "mon", is: "isl", ga: "gle", cy: "cym", ca: "cat", eu: "eus",
  gl: "glg", ms: "may", tl: "fil", sw: "swa", af: "afr", ne: "nep", si: "sin", km: "khm", lo: "lao", my: "mya",
  ka: "kat", hy: "hye", az: "aze", ta: "tam", te: "tel", ml: "mal", mr: "mar", kn: "kan", gu: "guj", pa: "pan", mk: "mkd",
};
const SUB_LANGS = [
  ["en", "English", "eng"], ["es", "Spanish", "spa"], ["fr", "French", "fre"], ["de", "German", "ger"],
  ["ar", "Arabic", "ara"], ["pt", "Portuguese", "por"], ["hi", "Hindi", "hin"], ["it", "Italian", "ita"],
  ["ru", "Russian", "rus"], ["ko", "Korean", "kor"], ["ja", "Japanese", "jpn"], ["zh", "Chinese", "zho"],
  ["nl", "Dutch", "dut"], ["sv", "Swedish", "swe"], ["no", "Norwegian", "nor"], ["da", "Danish", "dan"],
  ["fi", "Finnish", "fin"], ["pl", "Polish", "pol"], ["tr", "Turkish", "tur"], ["uk", "Ukrainian", "ukr"],
  ["id", "Indonesian", "ind"], ["vi", "Vietnamese", "vie"], ["th", "Thai", "tha"], ["he", "Hebrew", "heb"],
  ["fa", "Persian", "per"], ["ur", "Urdu", "urd"], ["bn", "Bengali", "ben"], ["el", "Greek", "ell"],
  ["cs", "Czech", "ces"], ["sk", "Slovak", "slk"], ["sl", "Slovenian", "slv"], ["hu", "Hungarian", "hun"],
  ["ro", "Romanian", "ron"], ["bg", "Bulgarian", "bul"], ["hr", "Croatian", "hrv"], ["sr", "Serbian", "srp"],
  ["sq", "Albanian", "sqi"], ["et", "Estonian", "est"], ["lv", "Latvian", "lav"], ["lt", "Lithuanian", "lit"],
  ["am", "Amharic", "amh"], ["kk", "Kazakh", "kaz"], ["uz", "Uzbek", "uzb"], ["mn", "Mongolian", "mon"],
  ["is", "Icelandic", "isl"], ["ga", "Irish", "gle"], ["cy", "Welsh", "cym"], ["ca", "Catalan", "cat"],
  ["eu", "Basque", "eus"], ["gl", "Galician", "glg"], ["ms", "Malay", "may"], ["tl", "Filipino", "fil"],
  ["sw", "Swahili", "swa"], ["af", "Afrikaans", "afr"], ["ne", "Nepali", "nep"], ["si", "Sinhala", "sin"],
  ["km", "Khmer", "khm"], ["lo", "Lao", "lao"], ["my", "Burmese", "mya"], ["ka", "Georgian", "kat"],
  ["hy", "Armenian", "hye"], ["az", "Azerbaijani", "aze"], ["ta", "Tamil", "tam"], ["te", "Telugu", "tel"],
  ["ml", "Malayalam", "mal"], ["mr", "Marathi", "mar"], ["kn", "Kannada", "kan"], ["gu", "Gujarati", "guj"],
  ["pa", "Punjabi", "pan"], ["mk", "Macedonian", "mkd"],
].map(([code2, name, code3]) => ({ code2, name, code3 }));
const subLangOptions = computed(() => {
  const opts = SUB_LANGS.map((o) => ({ ...o, name: LANG_NATIVE[o.code2] || o.name }));
  if (preferredLang2 && !opts.some((o) => o.code2 === preferredLang2)) {
    opts.unshift({ code2: preferredLang2, name: LANG_NATIVE[preferredLang2] || preferredLang2.toUpperCase(), code3: PREF3[preferredLang2] || preferredLang2 });
  }
  return opts;
});
const langMenuOpen = ref(false);
const currentLangOpt = computed(() => subLangOptions.value.find((o) => o.code3 === subLang.value) || null);
const currentLangLabel = computed(() => (subLang.value === "all" ? t("allLangs") : (currentLangOpt.value ? currentLangOpt.value.name : subLang.value.toUpperCase())));
const currentLangFlag = computed(() => (currentLangOpt.value ? flagHtml(currentLangOpt.value.code2) : ""));
function pickLang(code3) {
  subLang.value = code3;
  langMenuOpen.value = false;
}
watch(langMenuOpen, (open) => {
  if (!open) return;
  const close = (e) => {
    if (!e.target.closest || !e.target.closest(".langdd")) {
      langMenuOpen.value = false;
      document.removeEventListener("click", close);
    }
  };
  document.addEventListener("click", close);
});
const subLang = ref(PREF3[preferredLang2] || "all");
const subtitleResults = ref([]);
const activeSubtitleId = ref("");
const subsError = ref("");
const controlsVisible = ref(true);
const theatre = ref(false);
const activeCueText = ref("");
const subsAutoLoaded = ref(false);
function loadSubSettings() {
  try {
    const raw = localStorage.getItem("jetsam-sub-settings");
    if (raw) {
      const j = JSON.parse(raw);
      return { size: Number(j.size) || 20, color: j.color || "#ffffff", bg: Number.isFinite(Number(j.bg)) ? Number(j.bg) : 0.65, offset: Number(j.offset) || 0, bold: !!j.bold };
    }
  } catch (_) {}
  return { size: 20, color: "#ffffff", bg: 0.65, offset: 0, bold: false };
}
const subSettings = ref(loadSubSettings());
const serverPanelOpen = ref(false);
const partyOpen = ref(false);
const partyBusy = ref(false);
const partyCode = ref("");
const pendingParty = ref(false);
const partyState = ref(null);
const partyPid = ref("");
const partyHostPid = ref("");
const partyChatInput = ref("");
const partyFriends = ref([]);
async function loadPartyFriends() {
  if (!auth.user) return;
  try {
    const r = await fetch("/api/friends", { credentials: "include", cache: "no-store" });
    if (r.ok) partyFriends.value = (await r.json()).friends || [];
  } catch (_) {}
}
async function inviteFriend(f) {
  if (!partyCode.value) return;
  try {
    const r = await fetch(`/api/party/${encodeURIComponent(partyCode.value)}/invite`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ toUserId: f.id }),
    });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error || "invite failed");
    showToast(`Invited ${f.username}`);
    refreshParty();
  } catch (e) { showToast(e.message || "invite failed"); }
}
const partyJoinCodeInput = ref("");
const partyChatLog = ref(null);
const partyConnecting = ref(false);
const partyJoinName = ref((() => { try { return localStorage.getItem("jetsam-party-name") || ""; } catch (_) { return ""; } })());
let partySocket = null;
let partyPollTimer = null;
let partyPingTimer = null;
let partyWsRetryTimer = null;
let partyWorker = null;
let partyWorkerUrl = null;
let partyIntentionalClose = false;
let applyingParty = false;
const toastMsg = ref("");
let toastTimer = null;
let controlsTimer = null;
let subTrackObj = null;
let subRenderTimer = null;
let hls = null;
let mpegtsPlayer = null;
let mpegtsModulePromise = null;
let wssFallbackTried = false;
let videoEventsController = null;
let pollTimer = null;
let stallWatchTimer = null;
let sourceStartupTimer = null;
let sourceRetryTimer = null;
let sourceRequestController = null;
let playbackGeneration = 0;
let keepAliveTimer = null;
let ws = null;
let wsRetryTimer = null;
let wsRetryAttempts = 0;
let httpHeartbeatInFlight = false;
let wsIntentionalClose = false;
let lastSeekSentAt = 0;
let lastSentSegment = -1;
// Leaderboard accrual: seconds the video actually advanced while playing,
// reported to the history heartbeat as watchedDelta (catalogue items only;
// custom torrents have no item key and never reach that write). Counting
// requires the keepalive to be demonstrably alive (recent WS pong or HTTP
// heartbeat ack) and the tab visible, so background/idle time never counts.
let watchAccum = 0;
let lastPlayPos = null;
let lastHttpOkAt = 0;
let lastPongAt = 0;
let theatreManualOff = false;
let awaySince = 0;
let wasPlayingWhenAway = false;
let wakeLockSentinel = null;
let keepaliveWorker = null;
let kaWorkerUrl = null;

function routePublicId() {
  return String(route.params.id || "").trim();
}

const servers = computed(() => {
  // A custom torrent has no catalogue item, just the id the upload returned.
  if (customId.value) return customMeta.value ? [{ id: "custom", name: "Custom upload" }] : [];
  // Server orders sources best-first; keep that order (seed health is
  // server-side only and no longer sent to the client).
  return [...(item.value?.sources || [])];
});
const customId = computed(() => (route.name === "customplay" ? String(route.params.id || "").trim() : ""));
const isPlayPage = computed(() => route.name === "play" || route.name === "customplay");
// Grouped episode rows sorted for display/playback. Specials (no episode
// number; legacy rows used 9999) sort last within their season.
function epSortNum(ep) {
  const n = Number(ep && ep.episode);
  return ep && (ep.episode == null || !Number.isFinite(n) || n >= 9999) ? 9999 : n;
}
const sortedEpisodes = computed(() =>
  [...(item.value?.episodeList || [])]
    .filter((e) => e && e.publicId)
    .sort((a, b) => (Number(a.season) || 0) - (Number(b.season) || 0) || epSortNum(a) - epSortNum(b) || String(a.code || "").localeCompare(String(b.code || "")))
);
// Specials live in their own section (anime specials category), not mixed
// into the numbered season episode list.
const regularEpisodes = computed(() => sortedEpisodes.value.filter((e) => !(e.special || e.episode == null)));
const specialEpisodes = computed(() => sortedEpisodes.value.filter((e) => e.special || e.episode == null));
// Window the episode index like Show.vue: mounting 1,000+ lazy thumbnails
// means every still-pending load aborts (NS_BINDING_ABORTED in Firefox)
// when the user clicks through or goes back.
const EP_WINDOW = 30;
const regularEpsExpanded = ref(false);
const specialEpsExpanded = ref(false);
const visibleRegularEpisodes = computed(() =>
  regularEpsExpanded.value ? regularEpisodes.value : regularEpisodes.value.slice(0, EP_WINDOW)
);
const visibleSpecialEpisodes = computed(() =>
  specialEpsExpanded.value ? specialEpisodes.value : specialEpisodes.value.slice(0, EP_WINDOW)
);
function epCode(ep) {
  if (!ep) return "";
  if (ep.episode == null || Number(ep.episode) >= 9999) return ep.label || "Special";
  if (ep.code && String(ep.code).startsWith("d")) return ep.label || String(ep.code).slice(1);
  const e = `E${String(Math.floor(Number(ep.episode) || 0)).padStart(2, "0")}`;
  return ep.season ? `S${String(Math.floor(Number(ep.season) || 0)).padStart(2, "0")}${e}` : e;
}
// Popout (PiP fallback) pages load the player with ?popup=1 so the app shell
// (navbar/footer) can hide itself and the page shows a close control instead.
const popupMode = computed(() => { const q = String(route.query.popup || ""); return q === "1" || q === "true"; });
// Virtual pack episodes arrive as /play?ep=N (same pack row, different file
// inside the torrent). The server uses it to pick the file and to compute
// the next episode.
const fileEpisode = computed(() => { const n = Math.floor(Number(route.query.ep) || 0); return n > 0 ? n : 0; });
const autoNextEnabled = ref((() => { try { return localStorage.getItem("jetsam-autonext") !== "0"; } catch (_) { return true; } })());
let autoAdvanceDone = false;
function toggleAutoNext() {
  autoNextEnabled.value = !autoNextEnabled.value;
  try { localStorage.setItem("jetsam-autonext", autoNextEnabled.value ? "1" : "0"); } catch (_) {}
  showToast(autoNextEnabled.value ? t("autoNextOn") : t("autoNextOff"));
}
function maybeAutoNext() {
  if (autoAdvanceDone || !autoNextEnabled.value || partyCode.value) return;
  const nx = item.value?.nextEpisode;
  if (!nx?.publicId) return;
  autoAdvanceDone = true;
  const qs = new URLSearchParams();
  if (nx.fileEpisode) qs.set("ep", String(nx.fileEpisode));
  const suffix = qs.toString() ? `?${qs}` : "";
  showToast(t("upNext", { label: nx.label || "", title: nx.title || "" }).trim());
  router.push(`/watch/${encodeURIComponent(nx.publicId)}/play${suffix}`);
}
function epPlaySuffix(ep) {
  return ep && ep.fileEpisode ? `?ep=${encodeURIComponent(ep.fileEpisode)}` : "";
}
// Watch party state. partyPid is my participant id returned by the server
// ('u:<id>' or 'g:<token>'); partyIsHost compares it to the current host.
const partyIsHost = computed(() => !!partyPid.value && partyPid.value === partyHostPid.value);
const partyQuery = computed(() => String(route.query.party || "").toUpperCase().replace(/[^A-Z0-9]/g, ""));
const partyParticipants = computed(() => (partyState.value && partyState.value.participants) || []);
const partyMessages = computed(() => (partyState.value && partyState.value.messages) || []);
const partyShareUrl = computed(() => (partyCode.value ? partyUrl(partyCode.value) : ""));
const detailPath = computed(() => (customId.value ? `/custom/${encodeURIComponent(customId.value)}` : item.value?.publicId ? `/watch/${encodeURIComponent(item.value.publicId)}` : "#"));
const playPath = computed(() => (item.value?.publicId ? `/watch/${encodeURIComponent(item.value.publicId)}/play` : "#"));
// Real trailer link only (resolved server-side). No search-page fallback:
// movies/TV/anime all carry actual promo ids or a scraped YouTube match.
const trailerHref = computed(() => item.value?.trailerUrl || "");
const trailerOpen = ref(false);
const trailerLabel = computed(() => t("btnTrailer"));
const playedPct = computed(() => (playDuration.value > 0 ? Math.min(100, Math.max(0, (playTime.value / playDuration.value) * 100)) : 0));
const bufferedPct = computed(() => (playDuration.value > 0 ? Math.min(100, Math.max(0, (bufferedEnd.value / playDuration.value) * 100)) : 0));
const LANG_FLAGS = { en: "🇬🇧", es: "🇪🇸", fr: "🇫🇷", de: "🇩🇪", ar: "🇸🇦", pt: "🇵🇹", hi: "🇮🇳", it: "🇮🇹", ru: "🇷🇺", ko: "🇰🇷", ja: "🇯🇵", zh: "🇨🇳", nl: "🇳🇱", sv: "🇸🇪", no: "🇳🇴", da: "🇩🇰", fi: "🇫🇮", pl: "🇵🇱", tr: "🇹🇷", uk: "🇺🇦", id: "🇮🇩", vi: "🇻🇳", th: "🇹🇭", he: "🇮🇱", fa: "🇮🇷", ur: "🇵🇰", bn: "🇧🇩", el: "🇬🇷", cs: "🇨🇿", sk: "🇸🇰", hu: "🇭🇺", ro: "🇷🇴", bg: "🇧🇬", hr: "🇭🇷", sr: "🇷🇸", sl: "🇸🇮", et: "🇪🇪", lv: "🇱🇻", lt: "🇱🇹", am: "🇪🇹", sq: "🇦🇱", bs: "🇧🇦", ms: "🇲🇾", tl: "🇵🇭", sw: "🇰🇪", af: "🇿🇦", ne: "🇳🇵", si: "🇱🇰", km: "🇰🇭", lo: "🇱🇦", my: "🇲🇲", ka: "🇬🇪", hy: "🇦🇲", az: "🇦🇿", kk: "🇰🇿", uz: "🇺🇿", mn: "🇲🇳", is: "🇮🇸", ga: "🇮🇪", mk: "🇲🇰", ca: "🇪🇸", eu: "🇪🇸", gl: "🇪🇸", ta: "🇮🇳", te: "🇮🇳", ml: "🇮🇳", mr: "🇮🇳", kn: "🇮🇳", gu: "🇮🇳", pa: "🇮🇳" };
const LANG_NAMES = { en: "English", es: "Spanish", fr: "French", de: "German", ar: "Arabic", pt: "Portuguese", hi: "Hindi", it: "Italian", ru: "Russian", ko: "Korean", ja: "Japanese", zh: "Chinese", nl: "Dutch", sv: "Swedish", no: "Norwegian", da: "Danish", fi: "Finnish", pl: "Polish", tr: "Turkish", uk: "Ukrainian", id: "Indonesian", vi: "Vietnamese", th: "Thai", he: "Hebrew", fa: "Persian", ur: "Urdu", bn: "Bengali", el: "Greek", cs: "Czech", sk: "Slovak", hu: "Hungarian", ro: "Romanian", bg: "Bulgarian", hr: "Croatian", sr: "Serbian", sl: "Slovenian", et: "Estonian", lv: "Latvian", lt: "Lithuanian", am: "Amharic", sq: "Albanian", bs: "Bosnian", ms: "Malay", tl: "Filipino", sw: "Swahili", af: "Afrikaans", ne: "Nepali", si: "Sinhala", km: "Khmer", lo: "Lao", my: "Burmese", ka: "Georgian", hy: "Armenian", az: "Azerbaijani", kk: "Kazakh", uz: "Uzbek", mn: "Mongolian", is: "Icelandic", ga: "Irish", mk: "Macedonian", ca: "Catalan", eu: "Basque", gl: "Galician", ta: "Tamil", te: "Telugu", ml: "Malayalam", mr: "Marathi", kn: "Kannada", gu: "Gujarati", pa: "Punjabi", cy: "Welsh" };
function flagFor(code) {
  return LANG_FLAGS[normalizeLang(code)] || "🌐";
}
function flagHtml(code) {
  const c = normalizeLang(code);
  return flagSvg(c) || LANG_FLAGS[c] || "🌐";
}
function langName(code) {
  const c = normalizeLang(code);
  return LANG_NATIVE[c] || LANG_NAMES[c] || String(code || "").toUpperCase();
}
const subOverlayStyle = computed(() => ({
  fontSize: `${Number(subSettings.value.size) || 20}px`,
  color: subSettings.value.color || "#ffffff",
  background: `rgba(0,0,0,${Number.isFinite(Number(subSettings.value.bg)) ? Number(subSettings.value.bg) : 0.65})`,
  fontWeight: subSettings.value.bold ? 700 : 400,
  bottom: `${(controlsVisible.value ? 80 : 16) + (Number(subSettings.value.offset) || 0)}px`,
}));
watch(subSettings, (v) => {
  try { localStorage.setItem("jetsam-sub-settings", JSON.stringify(v)); } catch (_) {}
}, { deep: true });
function stripCueText(text) {
  const ta = document.createElement("textarea");
  ta.innerHTML = String(text || "").replace(/<[^>]*>/g, "");
  return ta.value.trim();
}
function updateActiveCue() {
  const v = video.value;
  if (!v) {
    activeCueText.value = "";
    return;
  }
  if (!subTrackObj) {
    try {
      const found = [...(v.textTracks || [])].find((t) => t.kind === "subtitles" || t.kind === "captions");
      if (found) subTrackObj = found;
    } catch (_) {}
  }
  if (!subTrackObj || !subTrackObj.cues) {
    activeCueText.value = "";
    return;
  }
  if (subTrackObj.mode === "showing") {
    try { subTrackObj.mode = "hidden"; } catch (_) {}
  }
  const t = v.currentTime;
  let found = "";
  const cues = subTrackObj.cues;
  for (let i = 0; i < cues.length; i++) {
    const c = cues[i];
    if (t >= c.startTime && t < c.endTime) { found = stripCueText(c.text); break; }
    if (c.startTime > t) break;
  }
  activeCueText.value = found;
}
function startSubRenderer() {
  if (subRenderTimer) return;
  subRenderTimer = setInterval(updateActiveCue, 200);
}
function stopSubRenderer() {
  if (subRenderTimer) { clearInterval(subRenderTimer); subRenderTimer = null; }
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
function normalizeLang(code) {
  const map = {
    eng: "en", spa: "es", fre: "fr", ger: "de", ara: "ar", por: "pt", hin: "hi", ita: "it", rus: "ru", kor: "ko", jpn: "ja", chi: "zh", zho: "zh",
    dut: "nl", swe: "sv", nor: "no", dan: "da", fin: "fi", pol: "pl", tur: "tr", ukr: "uk", ind: "id", vie: "vi", tha: "th", heb: "he", per: "fa", urd: "ur",
    ben: "bn", ell: "el", ces: "cs", slk: "sk", slv: "sl", hun: "hu", ron: "ro", bul: "bg", hrv: "hr", srp: "sr", sqi: "sq", est: "et", lav: "lv", lit: "lt",
    amh: "am", kaz: "kk", uzb: "uz", mon: "mn", isl: "is", gle: "ga", cym: "cy", cat: "ca", eus: "eu", glg: "gl", may: "ms", fil: "tl", tgl: "tl", swa: "sw",
    afr: "af", nep: "ne", sin: "si", khm: "km", lao: "lo", mya: "my", kat: "ka", hye: "hy", aze: "az", tam: "ta", tel: "te", mal: "ml", mar: "mr", kan: "kn",
    guj: "gu", pan: "pa", mkd: "mk",
  };
  const c = String(code || "").toLowerCase();
  return map[c] || c;
}
function clearSubtitleTracks(v) {
  if (!v) return;
  v.querySelectorAll("track").forEach((t) => t.remove());
  try {
    for (const t of v.textTracks || []) t.mode = "disabled";
  } catch (_) {}
}
function clearSubtitles() {
  clearSubtitleTracks(video.value);
  subTrackObj = null;
  activeCueText.value = "";
  stopSubRenderer();
  activeSubtitleId.value = "";
  subsError.value = "";
}
function subtitleTrackUrl(s) {
  const raw = String(s?.trackUrl || "");
  if (!raw.startsWith("/api/subtitles/") || !item.value?.publicId) return raw;
  const url = new URL(raw, window.location.origin);
  url.searchParams.set("publicId", item.value.publicId);
  return url.pathname + url.search;
}
async function loadSubtitle(s) {
  const v = video.value;
  if (!v || !s) return false;
  subsError.value = "";
  try {
    const r = await fetch(subtitleTrackUrl(s), { credentials: "include", cache: "no-store" });
    const text = await r.text();
    if (!r.ok || !/-->/.test(text)) {
      subsError.value = "That subtitle could not be downloaded from its source. Try another result.";
      return false;
    }
  } catch (_) {
    subsError.value = "That subtitle could not be downloaded from its source. Try another result.";
    return false;
  }
  clearSubtitleTracks(v);
  subTrackObj = null;
  const tr = document.createElement("track");
  tr.kind = "subtitles";
  tr.label = s.language || "Subtitle";
  tr.srclang = normalizeLang(s.language);
  tr.src = subtitleTrackUrl(s);
  tr.default = true;
  v.appendChild(tr);
  activeSubtitleId.value = s.id;
  startSubRenderer();
  updateActiveCue();
  return true;
  // Custom-render cues in our own overlay (mode=hidden) so subtitles always
  // sit above the progress bar and follow the user's style settings.
  tr.addEventListener("load", () => {
    try {
      const found = [...(v.textTracks || [])].find((t) => t.label === tr.label && t.language === tr.srclang);
      if (found) {
        found.mode = "hidden";
        subTrackObj = found;
        startSubRenderer();
        updateActiveCue();
      }
    } catch (_) {}
  });
  setTimeout(() => {
    try {
      const found = [...(v.textTracks || [])].find((t) => t.label === tr.label && t.language === tr.srclang);
      if (found) found.mode = "hidden";
      subTrackObj = found || subTrackObj;
      if (subTrackObj) {
        startSubRenderer();
        updateActiveCue();
      }
    } catch (_) {}
  }, 250);
}
async function searchSubtitles() {
  if (!item.value || subsLoading.value) return;
  subsLoading.value = true;
  subsSearched.value = true;
  subsError.value = "";
  try {
    const qs = new URLSearchParams({ title: item.value.title || "", lang: subLang.value, pref: preferredLang2 });
    if (item.value.publicId) qs.set("publicId", item.value.publicId);
    if (item.value.imdbId) qs.set("imdb", item.value.imdbId);
    if (item.value.year) qs.set("year", String(item.value.year));
    if (item.value.season) qs.set("season", String(item.value.season));
    if (item.value.episode) qs.set("episode", String(item.value.episode));
    const r = await fetch(`/api/subtitles/search?${qs}`, { credentials: "include", cache: "no-store" });
    const j = await r.json().catch(() => ({}));
    subtitleResults.value = Array.isArray(j.results) ? j.results : [];
    // Prefer the viewer's own language: auto-apply the best working match.
    if (!activeSubtitleId.value && !subsAutoLoaded.value && subtitleResults.value.length) {
      subsAutoLoaded.value = true;
      const seenSrc = new Set();
      const preferred = subtitleResults.value
        .filter((x) => normalizeLang(x.language) === preferredLang2)
        .filter((x) => {
          const src = x.source || "OpenSubtitles";
          if (seenSrc.has(src)) return false;
          seenSrc.add(src);
          return true;
        })
        .slice(0, 4);
      for (const cand of preferred) {
        if (await loadSubtitle(cand)) break;
      }
    }
  } catch (_) {
    subtitleResults.value = [];
  } finally {
    subsLoading.value = false;
  }
}
function showToast(msg) {
  toastMsg.value = msg;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toastMsg.value = ""; }, 2600);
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
async function pickServer(i) {
  serverPanelOpen.value = false;
  failedServers.delete(sourceKey(i)); // manual choice earns another chance
  await switchServer(i);
}
function openParty() {
  if (!isPlayPage.value) {
    pendingParty.value = true;
    goPlay();
    return;
  }
  partyOpen.value = !partyOpen.value;
  if (partyOpen.value) {
    serverPanelOpen.value = false;
    subsOpen.value = false;
    if (partyCode.value) refreshParty();
  }
}
async function copyPartyLink() {
  const url = partyShareUrl.value;
  try {
    await navigator.clipboard.writeText(url);
    showToast("Party link copied");
  } catch (_) {
    showToast(url || "Copy failed");
  }
}
async function joinByCode() {
  const code = partyJoinCodeInput.value.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (!code) return;
  await joinPartyByCode(code);
}

// --- Party controller -------------------------------------------------------
// Party state is authoritative on the server. Host pushes play/pause/seek over
// a WebSocket (falling back to HTTP polling); followers apply the host's state
// to their own <video>. Liveness pings keep the host claimable or hand control
// to a registered member if the host vanishes.
async function enterParty(code, pid, payload) {
  partyCode.value = code;
  partyPid.value = pid || "";
  partyOpen.value = true;
  loadPartyFriends();
  if (payload) applyParty(payload);
  partyIntentionalClose = false;
  connectPartySocket();
  startPartyTimers();
  startPartyWorker();
  partyJoinCodeInput.value = "";
}
async function joinPartyByCode(code) {
  if (partyBusy.value) return;
  partyBusy.value = true;
  try {
    const j = await apiJoinParty(code, "");
    await enterParty(code, j.you, j.party);
    showToast(`Joined party ${code}`);
  } catch (e) {
    showToast(e.message || "could not join party");
  } finally {
    partyBusy.value = false;
  }
}
function applyParty(p) {
  if (!p) return;
  partyState.value = p;
  partyHostPid.value = p.hostPid || "";
  if (p.you) partyPid.value = p.you;
  if (!partyIsHost.value) reconcilePlayback(p);
}
function reconcilePlayback(p) {
  const v = video.value;
  if (!v || applyingParty) return;
  const target = Math.max(0, Number(p.position) || 0);
  const drift = Math.abs((v.currentTime || 0) - target);
  if (!p.playing) {
    if (!v.paused) { applyingParty = true; try { v.pause(); } catch (_) {} applyingParty = false; }
    if (drift > 0.6) { try { v.currentTime = target; } catch (_) {} }
  } else {
    if (v.paused) { applyingParty = true; try { const pr = v.play(); if (pr && pr.catch) pr.catch(() => {}); } catch (_) {} applyingParty = false; }
    // Only correct meaningful drift so ordinary buffering jitter is ignored.
    if (drift > 3) { try { v.currentTime = target; } catch (_) {} }
  }
}
function partyCurrentState() {
  const v = video.value;
  return {
    position: Math.max(0, Number(v && Number.isFinite(v.currentTime) ? v.currentTime : (resumeTime.value || 0)) || 0),
    playing: v ? !v.paused : false,
    rate: v && Number.isFinite(v.playbackRate) ? v.playbackRate : 1,
  };
}
let lastPartySyncAt = 0;
function pushPartyState(force) {
  if (!partyCode.value || !partyIsHost.value) return;
  const now = Date.now();
  if (!force && now - lastPartySyncAt < 800) return;
  lastPartySyncAt = now;
  const state = partyCurrentState();
  if (partySocket && partySocket.readyState === WebSocket.OPEN) {
    try { partySocket.send(JSON.stringify({ type: "sync", ...state })); return; } catch (_) {}
  }
  apiSyncParty(partyCode.value, state).then((j) => { if (j && j.party) applyParty(j.party); }).catch(() => {});
}
function connectPartySocket() {
  if (!partyCode.value || partyIntentionalClose) return;
  if (partySocket && (partySocket.readyState === WebSocket.OPEN || partySocket.readyState === WebSocket.CONNECTING)) return;
  const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
  const url = `${proto}//${window.location.host}/api/party/${encodeURIComponent(partyCode.value)}/ws?guest=${encodeURIComponent(getGuestId())}`;
  let socket;
  try { socket = new WebSocket(url); } catch (_) { schedulePartyRetry(); return; }
  partySocket = socket;
  partyConnecting.value = true;
  socket.onopen = () => { partyConnecting.value = false; };
  socket.onmessage = (event) => {
    try {
      const data = JSON.parse(event.data);
      if (data.type === "party") applyParty(data.party);
      else if (data.type === "ended") { showToast("The watch party ended"); stopParty(false); }
    } catch (_) {}
  };
  socket.onerror = () => {};
  socket.onclose = () => {
    if (partySocket === socket) partySocket = null;
    partyConnecting.value = false;
    if (!partyIntentionalClose && partyCode.value) schedulePartyRetry();
  };
}
function schedulePartyRetry() {
  if (partyWsRetryTimer || partyIntentionalClose || !partyCode.value) return;
  if (!partyPollTimer) partyPollTimer = setInterval(refreshParty, 2500);
  partyWsRetryTimer = setTimeout(() => {
    partyWsRetryTimer = null;
    connectPartySocket();
  }, 4000);
}
async function refreshParty() {
  if (!partyCode.value) return;
  try {
    const j = await apiGetParty(partyCode.value);
    if (partySocket && partySocket.readyState === WebSocket.OPEN) {
      // socket is live; polling is only for safety
      if (j.party) { partyState.value = j.party; partyHostPid.value = j.party.hostPid || ""; }
    } else {
      applyParty(j.party);
    }
  } catch (e) {
    if (/not found/i.test(e.message || "")) { showToast("The watch party ended"); stopParty(false); }
  }
}
function startPartyTimers() {
  stopPartyTimers();
  partyPingTimer = setInterval(() => {
    if (!partyCode.value) return;
    apiPingParty(partyCode.value).catch(() => {});
    if (partyIsHost.value) pushPartyState(false);
  }, 6000);
}
function stopPartyTimers() {
  if (partyPollTimer) { clearInterval(partyPollTimer); partyPollTimer = null; }
  if (partyPingTimer) { clearInterval(partyPingTimer); partyPingTimer = null; }
  if (partyWsRetryTimer) { clearTimeout(partyWsRetryTimer); partyWsRetryTimer = null; }
}
function stopParty(destroyStream) {
  partyIntentionalClose = true;
  stopPartyTimers();
  stopPartyWorker();
  if (partySocket) { try { partySocket.close(); } catch (_) {} partySocket = null; }
  partyState.value = null;
  partyPid.value = "";
  partyHostPid.value = "";
  partyCode.value = "";
  partyChatInput.value = "";
  partyOpen.value = false;
  if (destroyStream) { /* stream stays; leaving party does not stop watching */ }
}
async function sendPartyChat() {
  if (kidsMode.enabled) return;
  const text = partyChatInput.value.trim();
  if (!text || !partyCode.value) return;
  partyChatInput.value = "";
  try {
    if (partySocket && partySocket.readyState === WebSocket.OPEN) {
      partySocket.send(JSON.stringify({ type: "chat", body: text }));
    } else {
      await apiChatParty(partyCode.value, text);
      refreshParty();
    }
  } catch (e) {
    showToast(e.message || "message failed");
  }
}
async function claimHost() {
  if (!partyCode.value) return;
  try {
    const j = await apiClaimParty(partyCode.value);
    if (j && j.party) { applyParty(j.party); partyPid.value = j.you || partyPid.value; }
    showToast("You are now the host");
  } catch (e) {
    showToast(e.message || "could not claim host");
  }
}
async function endMyParty() {
  if (!partyCode.value) return;
  try { await apiEndParty(partyCode.value); } catch (_) {}
  showToast("Party ended");
  stopParty(false);
  partyOpen.value = false;
}
function leaveParty() {
  stopParty(false);
  partyOpen.value = false;
  showToast("Left the party");
}
async function shareVideo() {
  const url = window.location.href;
  const title = item.value?.title || "Jetsam";
  try {
    if (navigator.share) {
      await navigator.share({ title, url });
      return;
    }
    throw new Error("no native share");
  } catch (e) {
    if (e && e.name === "AbortError") return;
    try {
      await navigator.clipboard.writeText(url);
      showToast("Link copied. Send it to your TV or friends.");
    } catch (_) {
      showToast("Copy this page link to share");
    }
  }
}
async function castVideo() {
  const v = video.value;
  if (v && v.remotePlayback && typeof v.remotePlayback.prompt === "function") {
    try {
      await v.remotePlayback.prompt();
      showToast("Choose your TV to cast to");
      return;
    } catch (_) {
      showToast("No cast device found. Check the TV is on the same Wi-Fi.");
      return;
    }
  }
  showToast("Casting is not supported in this browser. Open the share link on your TV browser instead.");
}
// --- Background liveness: keep the stream alive when the tab is hidden or
// the window is unfocused. Browsers throttle main-thread timers in
// backgrounded tabs (Chrome can stretch a 10s tick well past the 30s sweep,
// and freezes stop timers entirely), which is what used to kill the stream
// and cause the "lag" on return. A dedicated Web Worker's timers are not
// throttled the same way (Chrome/Firefox leave them alone; Safari clamps to
// ~200ms, still far under 30s), so the worker fires a liveness-only HTTP
// keepalive that the backend uses purely to prove the client is present.
const KA_WORKER_CODE = [
  "let iv=null,o=null;",
  "function beep(){if(!o||!o.url)return;fetch(o.url,{method:'POST',headers:{'Content-Type':'application/json','x-stream-token':o.token||''},cache:'no-store',body:JSON.stringify({type:'alive'})}).catch(function(){});}",
  "function stop(){if(iv){clearInterval(iv);iv=null;}}",
  "onmessage=function(e){var d=e.data||{};",
  "if(d.type==='start'){o={url:d.url,token:d.token};stop();if(Number(d.intervalMs)>0)iv=setInterval(beep,Number(d.intervalMs));}",
  "else if(d.type==='stop'){o=null;stop();}",
  "};"
].join("\n");

function startKeepaliveWorker() {
  stopKeepaliveWorker();
  if (typeof Worker === "undefined" || !session.value) return;
  const url = `/api/stream/${session.value.sessionId}/heartbeat`;
  const token = session.value.token || "";
  try {
    kaWorkerUrl = URL.createObjectURL(new Blob([KA_WORKER_CODE], { type: "application/javascript" }));
    keepaliveWorker = new Worker(kaWorkerUrl);
    keepaliveWorker.postMessage({ type: "start", url, token, intervalMs: 8000 });
  } catch (_) { keepaliveWorker = null; }
}
function stopKeepaliveWorker() {
  if (keepaliveWorker) {
    try { keepaliveWorker.postMessage({ type: "stop" }); } catch (_) {}
    try { keepaliveWorker.terminate(); } catch (_) {}
    keepaliveWorker = null;
  }
  if (kaWorkerUrl) { URL.revokeObjectURL(kaWorkerUrl); kaWorkerUrl = null; }
}

// Party liveness worker. Same reasoning as the stream keepalive: browsers
// throttle main-thread timers in background tabs, so the host's presence ping
// has to come from a worker or a backgrounded host would look gone and get
// replaced. The worker only proves presence; the main thread still pushes
// playback state when it can.
const PARTY_WORKER_CODE = [
  "let iv=null,c=null;",
  "function beep(){if(!c)return;fetch('/api/party/'+encodeURIComponent(c.code)+'/ping',{method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',body:JSON.stringify({guestId:c.guestId})}).catch(function(){});}",
  "onmessage=function(e){var d=e.data||{};",
  "if(d.type==='start'){c={code:d.code,guestId:d.guestId};if(iv)clearInterval(iv);iv=setInterval(beep,6000);}",
  "else if(d.type==='stop'){c=null;if(iv){clearInterval(iv);iv=null;}}",
  "};"
].join("\n");
function startPartyWorker() {
  stopPartyWorker();
  if (typeof Worker === "undefined" || !partyCode.value) return;
  try {
    partyWorkerUrl = URL.createObjectURL(new Blob([PARTY_WORKER_CODE], { type: "application/javascript" }));
    partyWorker = new Worker(partyWorkerUrl);
    partyWorker.postMessage({ type: "start", code: partyCode.value, guestId: getGuestId() });
  } catch (_) { partyWorker = null; }
}
function stopPartyWorker() {
  if (partyWorker) {
    try { partyWorker.postMessage({ type: "stop" }); } catch (_) {}
    try { partyWorker.terminate(); } catch (_) {}
    partyWorker = null;
  }
  if (partyWorkerUrl) { URL.revokeObjectURL(partyWorkerUrl); partyWorkerUrl = null; }
}

// --- Screen wake lock: keep the headset/phone from dimming or locking while
// a title is playing. Only available in secure contexts (HTTPS) and only
// while the document is visible; the OS drops it on tab hide, so it is
// re-acquired on every visibilitychange back to visible.
async function acquireWakeLock() {
  if (!playing.value || document.hidden) return;
  if (!("wakeLock" in navigator)) return;
  try { wakeLockSentinel = await navigator.wakeLock.request("screen"); } catch (_) {}
}
function releaseWakeLock() {
  if (wakeLockSentinel) { try { wakeLockSentinel.release(); } catch (_) {} wakeLockSentinel = null; }
}

// --- Popout: pin the video so the user can keep browsing. Prefer native
// Picture-in-Picture; when the browser does not support it, fall back to a
// small detached window that re-opens the player (single active stream, so
// we tear the original down after the window confirms open).
function popoutVideo() {
  const v = video.value;
  if (!v) return;
  const canPiP = typeof v.requestPictureInPicture === "function" && document.pictureInPictureEnabled !== false;
  if (canPiP) {
    const p = v.requestPictureInPicture();
    if (p && typeof p.then === "function") {
      p.then(() => showToast("Pinned on screen. Browse while it plays."))
        .catch(() => openPopoutWindow());
      return;
    }
  }
  openPopoutWindow();
}
function openPopoutWindow() {
  const pid = item.value?.publicId;
  if (!pid) return;
  const pos = Math.floor(currentPosition());
  const base = `${window.location.origin}/watch/${encodeURIComponent(pid)}/play`;
  const url = `${base}?popup=1&resume=${pos}&server=${activeServer.value}`;
  const win = window.open(url, "jetsamPopout", "width=1000,height=600,popup=yes,resizable=yes,menubar=no,toolbar=no");
  if (win) {
    showToast(t("popoutNote"));
    stop(); // hand the active stream to the popout window
  } else {
    showToast("Popout blocked. Allow popups for this site and try again.");
  }
}
function closePopout() {
  if (window.opener) { try { window.close(); } catch (_) {} }
  router.push(detailPath.value);
}

function toggleSubs() {
  subsOpen.value = !subsOpen.value;
  if (subsOpen.value) {
    serverPanelOpen.value = false;
    partyOpen.value = false;
    if (!subsSearched.value) searchSubtitles();
  }
}
function currentPosition() {
  const v = video.value;
  if (v && Number.isFinite(v.currentTime) && v.currentTime > 0) return v.currentTime;
  return Math.max(0, Number(resumeTime.value) || 0);
}
watch(transportPreference, (next) => {
  try { localStorage.setItem("jetsam-playback-transport", next); } catch (_) {}
  if (!playing.value || !session.value) return;
  const position = currentPosition();
  if (next === "wss") {
    switchToWss(position).then((attached) => {
      if (!attached && session.value) {
        showToast("WSS/MSE is unavailable here. Using HLS.");
        attachHls(session.value.playlistUrl, position);
      }
    }).catch(() => {
      if (session.value && playing.value) {
        showToast("WSS/MSE failed to start. Using HLS.");
        attachHls(session.value.playlistUrl, position);
      }
    });
  } else if (next === "webrtc" && !webrtcAvailable.value) {
    transportPreference.value = "auto";
    showToast("WebRTC is not enabled on this server yet.");
  } else {
    attachHls(session.value.playlistUrl, position);
    activeTransport.value = "hls";
  }
});
function goPlay() {
  const first = sortedEpisodes.value[0];
  if (first) {
    router.push(`/watch/${encodeURIComponent(first.publicId)}/play${epPlaySuffix(first)}`);
    return;
  }
  if (!servers.value.length || !item.value?.publicId) return;
  router.push(playPath.value);
}
let lastRecreateAt = 0;
let recreateAttempts = 0;
let retried429 = false;
// Servers that already failed this playback. A dead source must never block
// the others: on failure we mark it and move on, cycling through every
// source before giving up (bounded by the number of servers).
const failedServers = new Set();
function sourceKey(index) {
  return String(servers.value[index]?.id || `source-${index}`);
}
function sourceName(index) {
  return servers.value[index]?.name || `Source ${index + 1}`;
}
function nextUntriedServer(fromIdx) {
  const n = servers.value.length;
  for (let k = 1; k <= n; k++) {
    const j = (fromIdx + k) % n;
    if (!failedServers.has(sourceKey(j))) return j;
  }
  return -1;
}
function failoverToNextServer() {
  const failedName = sourceName(activeServer.value);
  failedServers.add(sourceKey(activeServer.value));
  const next = nextUntriedServer(activeServer.value);
  if (next < 0) {
    setStreamError("Playback failed on every source. Try again later.");
    return false;
  }
  showToast(`${failedName} failed. Trying ${sourceName(next)}…`);
  recreateAttempts = 0;
  switchServer(next).catch(() => {});
  return true;
}
function retryCurrentServer() {
  failedServers.delete(sourceKey(activeServer.value));
  recreateAttempts = 0;
  switchServer(activeServer.value).catch(() => {});
}

function openServerPanelFromError() {
  controlsVisible.value = true;
  if (controlsTimer) { clearTimeout(controlsTimer); controlsTimer = null; }
  serverPanelOpen.value = true;
  subsOpen.value = false;
  partyOpen.value = false;
}
// The session token dies when the server restarts or the stream is reaped.
// Instead of polling a dead session forever (403 loop), recreate the stream
// in place at the current position once, then fail over to another server.
function recreateStreamSoon() {
  const now = Date.now();
  if (!playing.value || startingServer.value >= 0) return;
  if (now - lastRecreateAt < 10000) return;
  lastRecreateAt = now;
  recreateAttempts++;
  if (recreateAttempts >= 2) {
    recreateAttempts = 0;
    failoverToNextServer();
    return;
  }
  switchServer(activeServer.value).catch(() => {});
}
async function switchServer(i) {
  if (!servers.value[i]) return;
  retried429 = false;
  const pos = currentPosition();
  if (pos > 0) resumeTime.value = pos;
  if (session.value && playing.value) sendKeepAlive();
  // Every source change replaces the previous in-flight request. A late
  // response from the previous source can never attach to the new player.
  const generation = ++playbackGeneration;
  if (sourceRequestController) {
    try { sourceRequestController.abort(); } catch (_) {}
    sourceRequestController = null;
  }
  await startServer(i, pos, generation);
}

function fmtRuntime(min) {
  if (!min) return "";
  const h = Math.floor(min / 60), m = min % 60;
  return h ? `${h}h${m ? " " + m + "m" : ""}` : `${m}m`;
}
const runtimeLabel = computed(() => {
  const i = item.value;
  if (!i) return "";
  if (i.runtime) return fmtRuntime(i.runtime);
  if (i.duration) return fmtRuntime(i.duration);
  return "";
});
const expectedDurationSec = computed(() => {
  const i = item.value;
  if (!i) return 0;
  const minutes = Number(i.runtime || i.duration || 0);
  return minutes > 0 ? minutes * 60 : 0;
});
function clearIntroSegment() {
  if (introRequestController) {
    try { introRequestController.abort(); } catch (_) {}
    introRequestController = null;
  }
  introSegment.value = null;
}
async function loadIntroSegment() {
  clearIntroSegment();
  const media = item.value;
  const imdbId = String(media?.imdbId || "").trim();
  const season = Math.floor(Number(media?.season) || 0);
  const episode = Math.floor(Number(media?.episode) || 0);
  if (!/^tt\d{7,8}$/.test(imdbId) || !season || !episode || !["tv", "anime"].includes(media?.kind)) return;
  const controller = new AbortController();
  introRequestController = controller;
  const params = new URLSearchParams({ imdb_id: imdbId, season: String(season), episode: String(episode) });
  try {
    const response = await fetch(`https://api.introdb.app/segments?${params}`, { signal: controller.signal, cache: "no-store" });
    if (!response.ok) return;
    const data = await response.json();
    if (controller.signal.aborted || item.value?.publicId !== media.publicId) return;
    const segment = data && data.intro;
    if (!segment) return;
    const start = segment.start_ms == null ? Math.round((Number(segment.start_sec) || 0) * 1000) : Number(segment.start_ms);
    const end = segment.end_ms == null ? Math.round((Number(segment.end_sec) || 0) * 1000) : Number(segment.end_ms);
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end - start < 5000 || end - start > 300000) return;
    introSegment.value = { start: start / 1000, end: end / 1000 };
  } catch (error) {
    if (error?.name !== "AbortError") console.warn("Intro segment lookup unavailable:", error?.message || error);
  } finally {
    if (introRequestController === controller) introRequestController = null;
  }
}
function skipIntro() {
  const segment = introSegment.value;
  const player = video.value;
  if (!segment || !player || player.readyState < 1) return;
  try {
    player.currentTime = segment.end;
    playTime.value = segment.end;
    resumeTime.value = segment.end;
    sendKeepAlive();
  } catch (_) {}
  introSegment.value = null;
  showToast("Intro skipped");
}
async function loadCustom() {
  loading.value = true; error.value = ""; revealed.value = false; activeServer.value = 0; resumeTime.value = 0;
  stop();
  theatreManualOff = false;
  wasPlayingWhenAway = false;
  const id = customId.value;
  if (!/^[a-f0-9]{24}$/.test(id)) { error.value = "Invalid torrent"; loading.value = false; return; }
  try {
    const r = await fetch(`/api/custom/${encodeURIComponent(id)}`, { credentials: "include", cache: "no-store" });
    const j = await r.json();
    if (!r.ok || !j.source) throw new Error(j.error || "torrent expired");
    customMeta.value = j.source;
    item.value = {
      publicId: null,
      title: j.source.title,
      kind: j.source.kind || "movie",
      poster: null,
      backdrop: null,
      overview: "",
      genres: [],
      rating: null,
      ageRating: null,
      sources: [{ id: "custom", label: j.source.title || "Custom torrent", quality: "", seeds: 0 }],
    };
    if (isPlayPage.value && servers.value.length) {
      await startServer(0, 0);
    }
  } catch (e) {
    error.value = e.message || "torrent expired";
    loading.value = false;
  }
}

async function loadItem() {
  if (customId.value) return loadCustom();
  loading.value = true; error.value = ""; revealed.value = false; spoilerRevealed.value = false; activeServer.value = 0; resumeTime.value = 0;
  stop();
  theatreManualOff = false;
  wasPlayingWhenAway = false;
  let publicId = routePublicId();
  if (!publicId) { error.value = "Invalid item"; loading.value = false; return; }
  // Legacy bookmarks used internal kind:source:id keys in the URL. Resolve
  // those once (key sent in a POST body, not the URL) and immediately
  // replace the address-bar URL with the opaque public ID.
  if (publicId.includes(":")) {
    try {
      const rr = await fetch("/api/item/resolve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        cache: "no-store",
        body: JSON.stringify({ key: publicId }),
      });
      const rj = await rr.json().catch(() => ({}));
      if (!rr.ok || !rj.publicId) throw new Error("item not found");
      const suffix = route.name === "play" ? "/play" : "";
      await router.replace(`/watch/${encodeURIComponent(rj.publicId)}${suffix}`);
      return; // the route watcher will load the canonical URL
    } catch (e) {
      error.value = e.message || "item not found";
      loading.value = false;
      return;
    }
  }
  if (!/^[A-Za-z0-9_-]{16,80}$/.test(publicId)) { error.value = "Invalid item"; loading.value = false; return; }
  try {
    const r = await fetch(`/api/item/${encodeURIComponent(publicId)}${fileEpisode.value ? `?ep=${fileEpisode.value}` : ""}`, { credentials: "include", cache: "no-store" });
    const j = await r.json();
    if (!r.ok || !j.item) throw new Error(j.error || "item not found");
    item.value = j.item;
    void loadIntroSegment();
    // Resume position is only available to signed-in users. Anonymous
    // viewers simply start at the beginning and no history is written.
    try {
      if (!auth.user) await auth.fetchMe();
      if (auth.user && item.value.publicId) {
        const hr = await fetch("/api/history", { credentials: "include", cache: "no-store" });
        if (hr.ok) {
          const hj = await hr.json();
          const row = (hj.history || []).find((h) => h.item_key === item.value.publicId);
          const progress = Number(row?.progress) || 0;
          const duration = Number(row?.duration) || expectedDurationSec.value;
          if (progress > 5 && (!duration || progress < duration - 20)) resumeTime.value = progress;
        }
      }
    } catch (_) {}
    // Popout windows carry their own start position and preferred server via
    // the query string so they resume where the original window was, instead
    // of jumping to the last saved history position.
    if (popupMode.value) {
      const qResume = Math.max(0, Math.floor(Number(route.query.resume || 0) || 0));
      if (qResume > 0) resumeTime.value = qResume;
      const qServer = Math.max(0, Math.floor(Number(route.query.server || 0) || 0));
      if (servers.value[qServer]) activeServer.value = qServer;
      try { document.documentElement.setAttribute("data-popout", "1"); } catch (_) {}
    }
    // Navigating to a different title without a party link leaves the party;
    // the server sweep then hands control off or ends it.
    if (partyCode.value && !partyQuery.value && partyState.value && partyState.value.itemKey && partyState.value.itemKey !== item.value.publicId) {
      stopParty(false);
    }
    const canonical = `${window.location.origin}${isPlayPage.value ? playPath.value : detailPath.value}`;
    setPageMeta({
      title: item.value.title,
      description: item.value.overview,
      image: absoluteUrl(item.value.poster),
      url: canonical,
      type: item.value.kind === "movie" ? "video.movie" : "video.tv_show",
      jsonLd: itemJsonLd(item.value, canonical),
      robots: isPlayPage.value ? "noindex,follow" : undefined,
    });
    // Grouped shows/anime reached via their own /play URL have no direct
    // sources: hand off to the first episode's player instead of a dead page.
    if (isPlayPage.value && !servers.value.length && sortedEpisodes.value.length) {
      const first = sortedEpisodes.value[0];
      const qs = new URLSearchParams();
      if (partyQuery.value) qs.set("party", partyQuery.value);
      if (first.fileEpisode) qs.set("ep", String(first.fileEpisode));
      const suffix = qs.toString() ? `?${qs}` : "";
      await router.replace(`/watch/${encodeURIComponent(first.publicId)}/play${suffix}`);
      return;
    }
    // Detail page deliberately does not autoplay. Landing on /play means
    // the user already pressed Watch, so start immediately at the saved
    // timestamp on the saved/preferred server.
    if (isPlayPage.value && servers.value.length) {
      await startServer(activeServer.value, resumeTime.value);
      if (pendingParty.value) {
        pendingParty.value = false;
        partyOpen.value = true;
        await createParty();
      } else if (partyQuery.value) {
        await joinPartyByCode(partyQuery.value);
      }
    }
  } catch (e) {
    error.value = e.message;
  } finally {
    loading.value = false;
  }
}

function sendKeepAlive() {
  if (!session.value || !playing.value) return;
  const v = video.value;
  const position = Math.round(v && Number.isFinite(v.currentTime) ? v.currentTime : resumeTime.value || 0);
  const duration = Math.round(
    (v && Number.isFinite(v.duration) && v.duration > 0 ? v.duration : expectedDurationSec.value) || 0
  );
  const segmentTime = Number(session.value.segmentTime) || 2;
  const segmentIndex = Math.floor(position / segmentTime);
  lastSentSegment = segmentIndex;
  resumeTime.value = position;
  const paused = v ? !!v.paused : false;
  const streamToken = session.value.token;

  const wsAlive = ws && ws.readyState === WebSocket.OPEN && (!lastPongAt || Date.now() - lastPongAt < 20000);
  if (ws && ws.readyState === WebSocket.OPEN && !wsAlive) {
    // Half-open socket: no pong recently. Close it so the background
    // reconnect runs, and use HTTP for this heartbeat instead.
    try { ws.close(); } catch (_) {}
    ws = null;
  }
  let sentOverWs = false;
  if (wsAlive) {
    try {
      ws.send(JSON.stringify({ type: "ping", position, duration, segmentIndex, paused }));
      sentOverWs = true;
    } catch (_) {
      try { ws.close(); } catch (_) {}
      ws = null;
    }
  }
  if (!sentOverWs && session.value.sessionId && !httpHeartbeatInFlight) {
    // HTTP(S) is the independent keepalive fallback when WSS is unavailable,
    // blocked by a network, or half-open. Bound each request so one hung
    // heartbeat cannot suppress all later attempts.
    httpHeartbeatInFlight = true;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    fetch(`/api/stream/${session.value.sessionId}/heartbeat`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-stream-token": streamToken },
      credentials: "include",
      cache: "no-store",
      signal: controller.signal,
      body: JSON.stringify({ position, duration, segmentIndex, paused }),
    }).then((r) => {
      if (r.ok) lastHttpOkAt = Date.now();
      else if (r.status === 403) recreateStreamSoon();
    }).catch(() => {}).finally(() => {
      clearTimeout(timeout);
      httpHeartbeatInFlight = false;
    });
  }

  // History is deliberately only written for signed-in users. Anonymous
  // heartbeats still keep the stream session alive above.
  const itemKey = item.value?.publicId || "";
  if (itemKey && auth.user) {
    const body = {
      itemKey,
      kind: item.value?.kind || "movie",
      title: item.value?.title || "",
      poster: item.value?.poster || "",
      progress: position,
      duration,
    };
    if (watchAccum >= 5) {
      body.watchedDelta = Math.round(watchAccum);
      // Server only counts watch time with proof of a live, owned stream
      // session (token + fresh keepalive), so send the session along.
      if (session.value?.sessionId) {
        body.streamId = session.value.sessionId;
        body.streamToken = session.value.token || "";
      }
      watchAccum = 0;
    }
    fetch("/api/history", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify(body),
    }).catch(() => {});
  }
}

function connectKeepAliveSocket() {
  if (!session.value || !playing.value || wsIntentionalClose) return;
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;
  const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
  const url = `${proto}//${window.location.host}/api/stream/${session.value.sessionId}/ws?t=${encodeURIComponent(session.value.token)}`;
  let socket;
  try {
    socket = new WebSocket(url);
  } catch (_) {
    scheduleSocketRetry();
    return;
  }
  ws = socket;
  socket.onopen = () => { lastPongAt = Date.now(); };
  socket.onmessage = (event) => {
    try {
      const data = JSON.parse(event.data);
      if (data.type === "pong") {
        lastPongAt = Date.now();
        // The initial connection greeting is not proof of a round-trip. Reset
        // backoff only after the server answers an actual client heartbeat.
        if (data.serverTime) wsRetryAttempts = 0;
      }
    } catch (_) {}
  };
  socket.onerror = () => {};
  socket.onclose = () => {
    if (ws === socket) ws = null;
    if (!wsIntentionalClose && playing.value && session.value) scheduleSocketRetry();
  };
}

function scheduleSocketRetry() {
  if (wsRetryTimer || wsIntentionalClose || !playing.value || !session.value) return;
  const delayMs = Math.min(30000, 1500 * (2 ** Math.min(wsRetryAttempts++, 5)));
  wsRetryTimer = setTimeout(() => {
    wsRetryTimer = null;
    connectKeepAliveSocket();
  }, delayMs);
  if (wsRetryTimer.unref) wsRetryTimer.unref();
}

function onVisibilityChange() {
  // Fire a keepalive on either transition so the 30s window is fresh at the
  // exact moment the tab is left; the worker then carries it while hidden.
  sendKeepAlive();
  if (!document.hidden) acquireWakeLock();
}
function onPageHide() {
  sendKeepAlive();
}

function detachCurrentMediaTransport() {
  if (videoEventsController) { videoEventsController.abort(); videoEventsController = null; }
  if (hls) { try { hls.destroy(); } catch (_) {} hls = null; }
  if (mpegtsPlayer) {
    try { mpegtsPlayer.pause(); } catch (_) {}
    try { mpegtsPlayer.unload(); } catch (_) {}
    try { mpegtsPlayer.detachMediaElement(); } catch (_) {}
    try { mpegtsPlayer.destroy(); } catch (_) {}
    mpegtsPlayer = null;
  }
  const v = video.value;
  if (v) {
    try { v.pause(); } catch (_) {}
    try { v.removeAttribute("src"); } catch (_) {}
  }
}
function teardown() {
  wsIntentionalClose = true;
  detachCurrentMediaTransport();
  stopKeepaliveWorker();
  releaseWakeLock();
  try { document.documentElement.removeAttribute("data-popout"); } catch (_) {}
  if (wsRetryTimer) { clearTimeout(wsRetryTimer); wsRetryTimer = null; }
  if (ws) { try { ws.close(); } catch (_) {} ws = null; }
  document.removeEventListener("visibilitychange", onVisibilityChange);
  window.removeEventListener("pagehide", onPageHide);
  if (keepAliveTimer) { clearInterval(keepAliveTimer); keepAliveTimer = null; }
  if (videoEventsController) { videoEventsController.abort(); videoEventsController = null; }
  if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
  if (stallWatchTimer) { clearInterval(stallWatchTimer); stallWatchTimer = null; }
  if (sourceStartupTimer) { clearTimeout(sourceStartupTimer); sourceStartupTimer = null; }
  if (sourceRetryTimer) { clearTimeout(sourceRetryTimer); sourceRetryTimer = null; }
  if (hls) { try { hls.destroy(); } catch (_) {} hls = null; }
  lastSentSegment = -1;
  lastPlayPos = null;
  watchAccum = 0;
  lastSeekSentAt = 0;
  lastPongAt = 0;
  lastHttpOkAt = 0;
  httpHeartbeatInFlight = false;
  wsRetryAttempts = 0;
  isPaused.value = true;
  playTime.value = 0;
  playDuration.value = 0;
  bufferedEnd.value = 0;
  draggingSeek.value = false;
  subsOpen.value = false;
  subtitleResults.value = [];
  subsSearched.value = false;
  activeSubtitleId.value = "";
  serverPanelOpen.value = false;
  controlsVisible.value = true;
  if (controlsTimer) { clearTimeout(controlsTimer); controlsTimer = null; }
  subTrackObj = null;
  activeCueText.value = "";
  subsAutoLoaded.value = false;
  stopSubRenderer();
  if (theatre.value) setTheatre(false);
  // Release the server-side stream so the transcoder slot is freed.
  if (session.value) {
    const s = session.value;
    fetch(`/api/stream/${s.sessionId}`, {
      method: "DELETE",
      headers: { "x-stream-token": s.token },
      credentials: "include",
      cache: "no-store",
    }).catch(() => {});
  }
  session.value = null;
  streamState.value = "";
}
function stop() {
  playbackGeneration++;
  clearIntroSegment();
  if (sourceRequestController) {
    try { sourceRequestController.abort(); } catch (_) {}
    sourceRequestController = null;
  }
  teardown();
  playing.value = false;
  const v = video.value;
  if (v) {
    // Pause first and just drop the src: calling load() here starts a fresh
    // fetch against an empty source, which the browser aborts and Firefox
    // reports as ns_binding_fail.
    try { v.pause(); } catch (_) {}
    v.removeAttribute("src");
  }
}

function attemptWssFallback(index, generation, position, failureMessage) {
  if (transportPreference.value !== "auto" || wssFallbackTried || !session.value) return false;
  wssFallbackTried = true;
  switchToWss(position, generation).then((attached) => {
    if (!attached && generation === playbackGeneration) {
      failedServers.add(sourceKey(index));
      if (!failoverToNextServer()) setStreamError(failureMessage);
    }
  }).catch(() => {
    if (generation !== playbackGeneration) return;
    failedServers.add(sourceKey(index));
    if (!failoverToNextServer()) setStreamError(failureMessage);
  });
  return true;
}
function startSourceWatchdogs(index, generation, startPosition) {
  if (sourceStartupTimer) clearTimeout(sourceStartupTimer);
  sourceStartupTimer = setTimeout(() => {
    sourceStartupTimer = null;
    if (generation !== playbackGeneration || !playing.value) return;
    const v = video.value;
    if (v && (v.readyState >= 2 || (!v.paused && v.currentTime > startPosition + 0.5))) return;
    const message = `${sourceName(index)} did not start. Try another source.`;
    if (attemptWssFallback(index, generation, currentPosition(), message)) return;
    failedServers.add(sourceKey(index));
    if (!failoverToNextServer()) setStreamError(message);
  }, 75000);

  if (stallWatchTimer) clearInterval(stallWatchTimer);
  let lastTime = Number(startPosition) || 0;
  let lastAdvanceAt = Date.now();
  stallWatchTimer = setInterval(() => {
    if (generation !== playbackGeneration || !playing.value) return;
    const v = video.value;
    if (!v || v.paused || isPaused.value) {
      if (v) lastTime = Number(v.currentTime) || lastTime;
      lastAdvanceAt = Date.now();
      return;
    }
    const now = Number(v.currentTime) || 0;
    if (now > lastTime + 0.35) {
      lastTime = now;
      lastAdvanceAt = Date.now();
      return;
    }
    if (Date.now() - lastAdvanceAt >= 75000) {
      clearInterval(stallWatchTimer);
      stallWatchTimer = null;
      const message = `${sourceName(index)} stopped responding. Try another source.`;
      if (attemptWssFallback(index, generation, currentPosition(), message)) return;
      failedServers.add(sourceKey(index));
      if (!failoverToNextServer()) setStreamError(message);
    }
  }, 5000);
}

async function startServer(i, startAt, generation = playbackGeneration) {
  const m = servers.value[i];
  if (!m || generation !== playbackGeneration) return;
  autoAdvanceDone = false;
  startingServer.value = i;
  activeServer.value = i;
  const controller = new AbortController();
  sourceRequestController = controller;
  const capturedPosition = startAt !== undefined ? Math.max(0, Number(startAt) || 0) : currentPosition();
  if (capturedPosition > 0) resumeTime.value = capturedPosition;
  if (!playing.value) {
    playing.value = true;
    await nextTick();
    if (generation !== playbackGeneration) return;
  }
  teardown();
  wsIntentionalClose = false;
  clearStreamState(); streamState.value = "Finding a playable source…"; pollStartedAt = Date.now();
  try {
    const startPosition = capturedPosition;
    const body = {
      title: item.value.title,
      startPosition,
      durationSec: expectedDurationSec.value,
    };
    if (customId.value) {
      body.customId = customId.value;
    } else if (item.value?.publicId) {
      body.itemKey = item.value.publicId;
      if (m.id) body.sourceId = m.id;
      if (fileEpisode.value) body.fileEpisode = fileEpisode.value;
      if (partyCode.value) body.partyCode = partyCode.value;
    }
    const r = await fetch("/api/stream", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      cache: "no-store",
      signal: controller.signal,
      body: JSON.stringify(body),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      const err = new Error(j.error || "stream failed");
      err.status = r.status;
      err.retryAfter = Number(r.headers.get("retry-after")) || 0;
      throw err;
    }
    if (!playing.value || generation !== playbackGeneration || controller.signal.aborted) {
      fetch(`/api/stream/${j.sessionId}`, {
        method: "DELETE",
        headers: { "x-stream-token": j.token },
        credentials: "include",
        cache: "no-store",
      }).catch(() => {});
      return;
    }
    session.value = j;
    failedServers.delete(sourceKey(i));
    wssFallbackTried = false;
    webrtcAvailable.value = !!j.webrtcUrl;
    if (transportPreference.value === "wss") {
      const attached = await switchToWss(startPosition, generation);
      if (!attached) {
        showToast("WSS/MSE is unavailable here. Using HLS.");
        attachHls(j.playlistUrl, startPosition);
      }
    } else {
      attachHls(j.playlistUrl, startPosition);
    }
    pollStatus(j.statusUrl);
    startSourceWatchdogs(i, generation, startPosition);

    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("pagehide", onPageHide);
    if (keepAliveTimer) clearInterval(keepAliveTimer);
    keepAliveTimer = setInterval(sendKeepAlive, 10000);
    setTimeout(sendKeepAlive, 100);
    connectKeepAliveSocket();
    startKeepaliveWorker();
  } catch (e) {
    if (generation !== playbackGeneration || (e && e.name === "AbortError")) return;
    startingServer.value = -1;
    if (e && e.status === 429 && !retried429) {
      retried429 = true;
      const waitMs = Math.min(8000, Math.max(1500, (Number(e.retryAfter) || 3) * 1000));
      streamError.value = false;
      streamState.value = `${sourceName(i)} is busy. Retrying…`;
      if (sourceRetryTimer) clearTimeout(sourceRetryTimer);
      sourceRetryTimer = setTimeout(() => {
        sourceRetryTimer = null;
        if (playing.value && generation === playbackGeneration) switchServer(i).catch(() => {});
      }, waitMs);
      return;
    }
    failedServers.add(sourceKey(i));
    if (!failoverToNextServer()) setStreamError(`Playback failed on ${sourceName(i)}. Try another source.`);
  } finally {
    if (generation === playbackGeneration && startingServer.value === i) startingServer.value = -1;
    if (sourceRequestController === controller) sourceRequestController = null;
  }
}

async function switchToWss(startPosition = currentPosition(), generation = playbackGeneration) {
  const activeSession = session.value;
  const v = video.value;
  if (!activeSession || !v) return false;

  let mpegts;
  try {
    if (!mpegtsModulePromise) mpegtsModulePromise = import("mpegts.js");
    const imported = await mpegtsModulePromise;
    mpegts = imported.default || imported;
  } catch (_) {
    mpegtsModulePromise = null;
    return false;
  }
  if (generation !== playbackGeneration || !playing.value || !mpegts || !mpegts.isSupported()) return false;

  detachCurrentMediaTransport();
  activeTransport.value = "wss";
  videoEventsController = new AbortController();
  const eventOptions = { signal: videoEventsController.signal };
  const segmentTime = Number(activeSession.segmentTime) || 2;
  const startAt = Math.floor(Math.max(0, Number(startPosition) || 0) / segmentTime) * segmentTime;
  const mediaUrl = new URL("/api/stream/" + encodeURIComponent(activeSession.sessionId) + "/media-ws", window.location.href);
  mediaUrl.protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  mediaUrl.searchParams.set("t", activeSession.token);
  mediaUrl.searchParams.set("start", String(startAt));

  let player;
  try {
    player = mpegts.createPlayer({
      type: "mpegts",
      isLive: false,
      hasAudio: true,
      hasVideo: true,
      url: mediaUrl.toString(),
    }, {
      enableWorker: true,
      enableStashBuffer: true,
      stashInitialSize: 128 * 1024,
      lazyLoad: false,
    });
  } catch (_) {
    detachCurrentMediaTransport();
    return false;
  }
  mpegtsPlayer = player;

  const ensureAudible = () => {
    try {
      v.muted = false;
      v.defaultMuted = false;
      v.volume = volume.value || 1;
    } catch (_) {}
  };
  const tryPlay = () => {
    ensureAudible();
    const result = v.play();
    if (result && typeof result.then === "function") result.then(ensureAudible).catch(() => {});
  };
  let fallbackStarted = false;
  const fallbackToHls = () => {
    if (fallbackStarted || generation !== playbackGeneration || mpegtsPlayer !== player) return;
    if (v.ended || (playDuration.value > 0 && currentPosition() >= playDuration.value - 1.5)) {
      maybeAutoNext();
      return;
    }
    fallbackStarted = true;
    const position = currentPosition();
    detachCurrentMediaTransport();
    if (session.value && playing.value) {
      showToast("WSS playback failed. Switching to HLS.");
      attachHls(session.value.playlistUrl, position);
    }
  };
  player.on(mpegts.Events.ERROR, fallbackToHls);
  try { player.attachMediaElement(v); } catch (_) {
    try { player.destroy(); } catch (_) {}
    mpegtsPlayer = null;
    detachCurrentMediaTransport();
    return false;
  }

  const onPlayPause = (event) => {
    if (event.type === "play") { ensureAudible(); acquireWakeLock(); }
    if (event.type === "pause") releaseWakeLock();
    syncPlayerState();
    if (event.type === "play") pokeControls();
    if (event.type === "pause") {
      controlsVisible.value = true;
      if (controlsTimer) { clearTimeout(controlsTimer); controlsTimer = null; }
    }
    sendKeepAlive();
    if (partyIsHost.value) pushPartyState(true);
  };
  const onTimeUpdate = () => {
    syncPlayerState();
    updateActiveCue();
    if (!v.paused && Number.isFinite(v.currentTime)) {
      const kaFresh = Date.now() - Math.max(lastPongAt || 0, lastHttpOkAt || 0) < 20000;
      const actuallyWatching = kaFresh && document.visibilityState === "visible" && (v.readyState == null || v.readyState >= 2);
      if (lastPlayPos != null && actuallyWatching) {
        const delta = v.currentTime - lastPlayPos;
        if (delta > 0 && delta <= 2) watchAccum += delta;
      }
      lastPlayPos = v.currentTime;
    } else {
      lastPlayPos = null;
    }
    const segment = Math.floor((Number(v.currentTime) || 0) / segmentTime);
    if (segment !== lastSentSegment) sendKeepAlive();
    if (playDuration.value > 0 && playTime.value >= playDuration.value - 1.5) maybeAutoNext();
  };
  v.addEventListener("play", onPlayPause, eventOptions);
  v.addEventListener("pause", onPlayPause, eventOptions);
  v.addEventListener("playing", () => {
    if (sourceStartupTimer) { clearTimeout(sourceStartupTimer); sourceStartupTimer = null; }
    streamState.value = "";
  }, eventOptions);
  v.addEventListener("seeking", () => {
    sendKeepAlive();
    if (partyIsHost.value) pushPartyState(true);
  }, eventOptions);
  v.addEventListener("seeked", () => {
    sendKeepAlive();
    if (partyIsHost.value) pushPartyState(true);
  }, eventOptions);
  v.addEventListener("timeupdate", onTimeUpdate, eventOptions);
  v.addEventListener("ended", maybeAutoNext, eventOptions);
  v.addEventListener("loadedmetadata", () => {
    syncPlayerState();
    if (startPosition > 0.5) {
      try { v.currentTime = startPosition; } catch (_) {}
    }
    tryPlay();
  }, { once: true, signal: videoEventsController.signal });
  v.addEventListener("pointerdown", () => {
    if (v.paused) tryPlay();
    else v.pause();
  }, eventOptions);
  try { player.load(); } catch (_) { fallbackToHls(); }
  return true;
}

function attachHls(url, startPosition = 0) {
  detachCurrentMediaTransport();
  activeTransport.value = "hls";
  const v = video.value;
  if (!v) return;
  if (videoEventsController) videoEventsController.abort();
  videoEventsController = new AbortController();
  const eventOptions = { signal: videoEventsController.signal };
  const segmentTime = Number(session.value?.segmentTime) || 2;
  const generation = playbackGeneration;

  const ensureAudible = () => {
    try {
      v.muted = false;
      v.defaultMuted = false;
      v.volume = 1;
    } catch (_) {}
  };
  const tryPlay = () => {
    ensureAudible();
    const p = v.play();
    if (p && typeof p.then === "function") return p.then(() => ensureAudible()).catch(() => {});
    ensureAudible();
    return Promise.resolve();
  };

  const onPlayPause = (e) => {
    if (e && e.type === "play") { ensureAudible(); acquireWakeLock(); }
    if (e && e.type === "pause") releaseWakeLock();
    syncPlayerState();
    if (e && e.type === "play") pokeControls();
    if (e && e.type === "play" && playerWrap.value) { try { playerWrap.value.focus({ preventScroll: true }); } catch (_) {} }
    if (e && e.type === "pause") {
      controlsVisible.value = true;
      if (controlsTimer) { clearTimeout(controlsTimer); controlsTimer = null; }
    }
    sendKeepAlive();
    if (partyIsHost.value) pushPartyState(true);
  };
  const onSeeking = () => {
    const now = Date.now();
    if (now - lastSeekSentAt < 500) return;
    lastSeekSentAt = now;
    sendKeepAlive();
    if (partyIsHost.value) pushPartyState(true);
  };
  const onTimeUpdate = () => {
    syncPlayerState();
    updateActiveCue();
    if (v && !v.paused && Number.isFinite(v.currentTime)) {
      const kaFresh = Date.now() - Math.max(lastPongAt || 0, lastHttpOkAt || 0) < 20000;
      const actuallyWatching = kaFresh && document.visibilityState === "visible" && (v.readyState == null || v.readyState >= 2);
      if (lastPlayPos != null && actuallyWatching) {
        const d = v.currentTime - lastPlayPos;
        if (d > 0 && d <= 2) watchAccum += d;
      }
      lastPlayPos = v.currentTime;
    } else {
      lastPlayPos = null;
    }
    const seg = Math.floor((Number(v.currentTime) || 0) / segmentTime);
    if (seg !== lastSentSegment) sendKeepAlive();
    // Fallback end detection (some browsers/HLS combos are shy with 'ended').
    if (playDuration.value > 0 && playTime.value >= playDuration.value - 1.5) maybeAutoNext();
  };
  v.addEventListener("play", onPlayPause, eventOptions);
  v.addEventListener("pause", onPlayPause, eventOptions);
  v.addEventListener("playing", () => {
    if (sourceStartupTimer) { clearTimeout(sourceStartupTimer); sourceStartupTimer = null; }
    streamState.value = "";
  }, eventOptions);
  v.addEventListener("seeking", onSeeking, eventOptions);
  v.addEventListener("seeked", onSeeking, eventOptions);
  v.addEventListener("timeupdate", onTimeUpdate, eventOptions);
  v.addEventListener("ended", maybeAutoNext, eventOptions);
  v.addEventListener("loadedmetadata", () => syncPlayerState(), eventOptions);
  // Clicking the video surface toggles playback. Starting playback always
  // forces audible output; pausing from the surface does not mute anything.
  v.addEventListener("pointerdown", () => {
    if (v.paused) {
      ensureAudible();
      tryPlay();
    } else {
      v.pause();
    }
  }, eventOptions);

  if (Hls.isSupported()) {
    let netRecoveries = 0;
    let mediaRecoveries = 0;
    hls = new Hls({
      enableWorker: true,
      // Keep the client-side buffer small. The server generates/retains
      // only a short window, so buffering half the movie in the browser
      // would defeat the point.
      maxBufferLength: 30,
      maxMaxBufferLength: 45,
      backBufferLength: 12,
      manifestLoadingTimeOut: 30000,
      levelLoadingTimeOut: 30000,
      // A fragment the server is still encoding is held until ready; this
      // is only the ceiling for one stalled request. Kept comfortably
      // above normal generation time so slow starts do not abort (and
      // retry) the segment request, which Firefox logs as
      // NS_BINDING_ABORTED. Was 180s, which left a stuck segment looking
      // like a hard freeze.
      fragLoadingTimeOut: 60000,
      fragLoadingMaxRetry: 8,
      fragLoadingRetryDelay: 1500,
      fragLoadingMaxRetryTimeout: 30000,
      manifestLoadingMaxRetry: 4,
      levelLoadingMaxRetry: 4,
    });
    hls.loadSource(url);
    hls.attachMedia(v);
    hls.on(Hls.Events.MANIFEST_PARSED, () => {
      netRecoveries = 0;
      ensureAudible();
      if (startPosition > 5) {
        try { v.currentTime = startPosition; } catch (_) {}
      }
      tryPlay();
    });
    // Treat network recovery as consecutive failures, not a lifetime
    // counter: a source that has successfully delivered media has recovered.
    hls.on(Hls.Events.FRAG_LOADED, () => { netRecoveries = 0; mediaRecoveries = 0; });
    hls.on(Hls.Events.ERROR, (_ev, d) => {
      if (!d.fatal) return;
      if (d.type === Hls.ErrorTypes.NETWORK_ERROR) {
        // Re-request from the current position. The server de-dupes a segment
        // that is still encoding, so repeated retries do not pile up ffmpeg
        // processes; they just wait on the same job.
        netRecoveries += 1;
        if (netRecoveries >= 4) {
          if (attemptWssFallback(
            activeServer.value,
            generation,
            currentPosition(),
            `${sourceName(activeServer.value)} could not load the stream.`
          )) return;
          failedServers.add(sourceKey(activeServer.value));
          if (!failoverToNextServer()) setStreamError(`${sourceName(activeServer.value)} could not load the stream.`);
          return;
        }
        streamState.value = "Loading…";
        try { hls.startLoad(); } catch (_) {}
      } else if (d.type === Hls.ErrorTypes.MEDIA_ERROR) {
        mediaRecoveries += 1;
        if (mediaRecoveries >= 3 && attemptWssFallback(
          activeServer.value,
          generation,
          currentPosition(),
          `${sourceName(activeServer.value)} could not decode the stream.`
        )) return;
        streamState.value = "Loading…";
        hls.recoverMediaError();
      } else {
        failedServers.add(sourceKey(activeServer.value));
        if (!failoverToNextServer()) setStreamError(`Playback failed on ${sourceName(activeServer.value)}. Try another source.`);
      }
    });
    // Watchdog: if playback is meant to be running but the clock has not
    // advanced for a while, nudge the loader instead of waiting on a silently
    // dead request.
    let lastProgressAt = Date.now();
    let lastProgressTime = 0;
    const onProgress = () => { lastProgressAt = Date.now(); lastProgressTime = v.currentTime || 0; };
    v.addEventListener("timeupdate", onProgress, eventOptions);
    v.addEventListener("playing", onProgress, eventOptions);
    // No startLoad watchdog: hls.js already times out a fragment request
    // itself (fragLoadingTimeOut) and our ERROR handler retries/fails
    // over. Calling startLoad() here aborted the still-pending segment
    // request, which Firefox logs as NS_BINDING_ABORTED on every slow
    // start. lastProgressAt/lastProgressTime above are kept for sync.
  } else if (v.canPlayType("application/vnd.apple.mpegurl")) {
    ensureAudible();
    v.src = url;
    if (startPosition > 5) {
      v.addEventListener("loadedmetadata", () => {
        ensureAudible();
        try { v.currentTime = startPosition; } catch (_) {}
      }, { once: true, signal: videoEventsController.signal });
    }
    tryPlay();
  } else {
    setStreamError("This browser can’t play this video.");
  }
}

function pollStatus(url) {
  pollTimer = setInterval(async () => {
    try {
      const r = await fetch(url, { credentials: "include", cache: "no-store" });
      if (r.status === 403) { recreateStreamSoon(); return; }
      const j = await r.json();
      if (j.status === "ready" || j.status === "ended") { clearStreamState(); recreateAttempts = 0; failedServers.clear(); retried429 = false; }
      else if (j.status === "error") {
        if (startingServer.value < 0) {
          failedServers.add(sourceKey(activeServer.value));
          if (!failoverToNextServer()) setStreamError(`Playback failed on ${sourceName(activeServer.value)}. Try another source.`);
        }
      }
      else streamState.value = (pollStartedAt && Date.now() - pollStartedAt > 8000) ? t("stillLoading") : t("homeLoading");
    } catch (_) {}
  }, 2000);
}

async function createParty() {
  if (partyBusy.value) return;
  if (!isPlayPage.value) {
    openParty();
    return;
  }
  if (!auth.user) {
    showToast("Sign in to start a watch party");
    return;
  }
  const m = servers.value[activeServer.value] || servers.value[0];
  if (!m) {
    showToast("No sources to share");
    return;
  }
  partyBusy.value = true;
  partyOpen.value = true;
  try {
    const partyBody = customId.value
      ? { customId: customId.value, kind: item.value.kind, title: item.value.title }
      : { itemKey: item.value.publicId, sourceId: m.id || undefined, kind: item.value.kind, title: item.value.title, poster: item.value.poster };
    const j = await apiCreateParty(partyBody);
    await enterParty(j.party.code, j.you, j.party);
    showToast("Party created. Share the link to invite friends.");
  } catch (e) {
    showToast(e.message || "party failed");
  } finally {
    partyBusy.value = false;
  }
}

document.addEventListener("visibilitychange", onVisibilityChangeAway);
window.addEventListener("blur", onAwayStart);
window.addEventListener("focus", onAwayEnd);
try { document.addEventListener("capturestatuschange", onCaptureStatus); } catch (_) {}

watch(() => [route.params.id, route.name], () => loadItem());
onMounted(loadItem);
onBeforeUnmount(() => {
  document.removeEventListener("visibilitychange", onVisibilityChangeAway);
  window.removeEventListener("blur", onAwayStart);
  window.removeEventListener("focus", onAwayEnd);
  try { document.removeEventListener("capturestatuschange", onCaptureStatus); } catch (_) {}
  stopParty(false);
  stop();
});
</script>
<style scoped>
/* banner */
.w-banner { position: relative; height: 46vh; min-height: 300px; overflow: hidden; }
.w-banner-bg { position: absolute; inset: 0; background-size: cover; background-position: center top; filter: brightness(0.6); }
.w-banner-scrim { position: absolute; inset: 0; background: linear-gradient(180deg, rgba(0,0,0,0.15) 0%, rgba(0,0,0,0.35) 55%, #000 100%); }

/* body */
.watch.play-mode { background: #000; }
.w-body { position: relative; z-index: 2; max-width: 1080px; margin: -120px auto 0; width: 100%; padding: 0 24px 70px; }
.w-body.play-body { max-width: none; margin: 0 auto; padding: 14px 16px 44px; }
.play-top { display: flex; align-items: center; gap: 14px; max-width: 1460px; margin: 0 auto 10px; }
.play-back { display: inline-flex; align-items: center; gap: 8px; background: rgba(255,255,255,0.08); border: 1px solid rgba(255,255,255,0.18); color: #fff; font-weight: 700; font-size: 13px; padding: 9px 14px; border-radius: 999px; flex: 0 0 auto; }
.play-back:hover { border-color: #05d9e8; color: #05d9e8; }
.play-title { font-weight: 800; font-size: 15px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.play-mode .w-player { max-width: 1460px; margin: 0 auto; max-height: calc(100vh - 170px); }
.play-mode .w-placeholder, .play-mode .w-desc { max-width: 1460px; margin-left: auto; margin-right: auto; }
.w-head { display: flex; gap: 26px; align-items: flex-start; }
.w-poster { width: 170px; aspect-ratio: 2/3; border-radius: 12px; object-fit: cover; box-shadow: 0 14px 44px rgba(0,0,0,0.6); flex: 0 0 auto; }
.w-head-text { flex: 1; min-width: 0; padding-top: 6px; }
.w-title { font-size: clamp(28px, 4vw, 44px); font-weight: 900; margin: 0 0 10px; letter-spacing: 0.5px; }
.w-meta { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; font-size: 14px; color: rgba(255,255,255,0.7); font-weight: 600; margin-bottom: 14px; }
.w-meta .w-rate { color: #ffd24a; font-weight: 800; }
.w-meta .m-dot { opacity: 0.45; }

/* description (detail page replaces the old server scroll area with this) */
.w-desc { margin-top: 28px; max-width: 760px; }
.w-desc h2 { font-size: 18px; font-weight: 800; margin: 0 0 8px; }
.w-desc p { font-size: 15px; line-height: 1.65; color: rgba(255,255,255,0.85); margin: 0; transition: filter .35s ease; }
.w-desc p.blurred { filter: blur(10px); user-select: none; color: rgba(255,255,255,0.4); }
.w-desc.play-desc { margin-top: 22px; }
.w-spoiler { margin-top: 10px; background: rgba(255,255,255,0.07); border: 1px solid rgba(255,255,255,0.18); color: #fff; font: inherit; font-size: 13px; font-weight: 700; padding: 7px 15px; border-radius: 999px; cursor: pointer; transition: all .15s; }
.w-spoiler:hover { border-color: #05d9e8; color: #05d9e8; }

/* buttons */
.w-actions { display: flex; gap: 12px; flex-wrap: wrap; margin-bottom: 6px; }
.btn-play { display: inline-flex; align-items: center; gap: 10px; padding: 12px 28px; border-radius: 8px; background: #fff; color: #000; font-weight: 800; font-size: 15px; border: none; cursor: pointer; transition: transform .15s; }
.btn-play:hover:not(:disabled) { transform: scale(1.04); }
.btn-play:disabled { opacity: 0.45; cursor: not-allowed; }
.btn-ghost { background: rgba(255,255,255,0.08); border: 1px solid rgba(255,255,255,0.2); color: #fff; font: inherit; font-weight: 700; font-size: 14px; padding: 12px 20px; border-radius: 8px; cursor: pointer; transition: all .15s; }
.btn-ghost:hover { border-color: #05d9e8; color: #05d9e8; }

/* servers */
.w-servers { margin-top: 26px; }
.w-servers-title { font-size: 15px; font-weight: 800; letter-spacing: 0.5px; margin: 0 0 12px; }
.w-servers-sub { font-size: 12px; font-weight: 500; color: rgba(255,255,255,0.45); margin-left: 8px; }
.server-row { display: flex; gap: 10px; flex-wrap: wrap; }
.server { display: flex; align-items: center; gap: 10px; background: rgba(255,255,255,0.05); border: 1px solid rgba(255,255,255,0.14); color: #fff; font: inherit; font-weight: 700; font-size: 14px; padding: 10px 18px; border-radius: 10px; cursor: pointer; transition: all .15s; }
.server:hover:not(:disabled) { border-color: rgba(5,217,232,0.6); }
.server.active { border-color: #05d9e8; background: rgba(5,217,232,0.12); }
.server.busy { border-color: #05d9e8; cursor: progress; }
.server:disabled { opacity: 0.75; cursor: progress; }
.s-spin { width: 14px; height: 14px; border: 2px solid rgba(255,255,255,0.2); border-top-color: #05d9e8; border-radius: 50%; animation: jetsam-spin 0.8s linear infinite; flex: 0 0 auto; }
.w-none { color: rgba(255,255,255,0.6); margin-top: 22px; }
.ep-more { margin-top: 12px; background: rgba(255,255,255,0.08); border: 1px solid rgba(255,255,255,0.2); color: #fff; font: inherit; font-size: 13px; font-weight: 700; border-radius: 999px; padding: 10px 18px; min-height: 44px; cursor: pointer; }
.ep-more:hover { border-color: #05d9e8; color: #05d9e8; }

/* custom player: the box sizes to the video itself (no fixed-ratio bars) */
.w-player { margin-top: 24px; position: relative; background: #000; border-radius: 12px; overflow: hidden; outline: none; }
.w-player:fullscreen { border-radius: 0; display: flex; align-items: center; justify-content: center; }
.w-player:fullscreen .player-el { width: 100%; height: 100%; object-fit: contain; }
.player-el { width: 100%; height: auto; max-height: calc(100vh - 170px); object-fit: contain; display: block; background: #000; }
::cue { background: rgba(0,0,0,0.75); color: #fff; font-size: 1.05em; line-height: 1.35; }
.center-play { position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%); width: 76px; height: 76px; border-radius: 50%; border: none; background: rgba(255,255,255,0.94); color: #000; font-size: 28px; cursor: pointer; z-index: 6; box-shadow: 0 10px 36px rgba(0,0,0,0.55); }
.center-play:hover { transform: translate(-50%, -50%) scale(1.06); }
.skip-intro-btn { position: absolute; right: 22px; bottom: 82px; z-index: 8; display: inline-flex; align-items: center; gap: 9px; min-height: 42px; padding: 0 16px; border: 1px solid rgba(255,255,255,0.22); border-radius: 999px; background: rgba(12,10,20,0.88); color: #fff; font: inherit; font-size: 13px; font-weight: 850; cursor: pointer; box-shadow: 0 10px 32px rgba(0,0,0,0.4); backdrop-filter: blur(10px); animation: skipIntroIn .18s ease both; }
.skip-intro-btn i { color: #05d9e8; }
.skip-intro-btn:hover { border-color: #05d9e8; background: rgba(5,217,232,0.16); }
@keyframes skipIntroIn { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: translateY(0); } }
.player-status { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 16px; padding: 24px; background: radial-gradient(ellipse at 50% 42%, rgba(181,23,158,0.16), transparent 48%), linear-gradient(145deg, rgba(11,9,19,0.94), rgba(3,6,13,0.96)); z-index: 4; pointer-events: none; }
.player-status.is-error { pointer-events: none; }
.loading-orbit { position: relative; display: grid; place-items: center; width: 78px; height: 78px; border: 1px solid rgba(255,255,255,0.12); border-radius: 50%; box-shadow: 0 0 45px rgba(181,23,158,0.16), inset 0 0 28px rgba(5,217,232,0.07); }
.loading-orbit::before, .loading-orbit::after { content: ""; position: absolute; inset: 7px; border: 2px solid transparent; border-top-color: #ff2a6e; border-right-color: rgba(5,217,232,0.8); border-radius: 50%; animation: jetsamOrbit 1.35s linear infinite; }
.loading-orbit::after { inset: 16px; border-top-color: #05d9e8; border-right-color: rgba(181,23,158,0.65); animation-duration: 1.9s; animation-direction: reverse; }
.loading-orbit span { width: 9px; height: 9px; border-radius: 50%; background: #fff; box-shadow: 0 0 16px #05d9e8, 0 0 28px rgba(255,42,110,0.8); }
.loading-orbit i { position: absolute; width: 4px; height: 4px; top: 6px; left: 36px; border-radius: 50%; background: #05d9e8; box-shadow: 0 0 12px #05d9e8; }
@keyframes jetsamOrbit { to { transform: rotate(360deg); } }
.loading-copy { display: flex; flex-direction: column; align-items: center; gap: 7px; text-align: center; }
.loading-eyebrow { color: rgba(255,255,255,0.43); font-size: 9px; font-weight: 900; letter-spacing: 2.8px; }
.loading-copy strong { color: #fff; font-size: clamp(16px,2vw,20px); font-weight: 800; letter-spacing: -.3px; }
.loading-source { color: rgba(255,255,255,0.58); font-size: 12px; }
.status-actions { display: flex; gap: 10px; flex-wrap: wrap; justify-content: center; pointer-events: auto; padding: 0 12px; }
.status-btn { display: inline-flex; align-items: center; gap: 8px; background: rgba(255,255,255,0.1); border: 1px solid rgba(255,255,255,0.25); color: #fff; font: inherit; font-size: 13px; font-weight: 800; border-radius: 999px; padding: 10px 16px; cursor: pointer; min-height: 44px; }
.status-btn:hover { border-color: #05d9e8; color: #05d9e8; }
.status-btn-primary { background: #ff2a6e; border-color: #ff2a6e; color: #fff; }
.status-btn-primary:hover { color: #fff; filter: brightness(1.12); }
.status-text { color: rgba(255,255,255,0.82); font-size: 14px; font-weight: 650; text-align: center; max-width: 520px; }
.load-bar { width: min(340px, 72%); height: 5px; border-radius: 999px; background: rgba(255,255,255,0.16); overflow: hidden; }
.load-bar span { display: block; height: 100%; width: 38%; border-radius: inherit; background: linear-gradient(90deg, #ff2a6e, #05d9e8); animation: loadSlide 1.1s ease-in-out infinite alternate; }
@keyframes loadSlide { from { transform: translateX(-70%); } to { transform: translateX(230%); } }
.player-toast { position: absolute; left: 50%; bottom: 86px; transform: translateX(-50%); z-index: 9; display: flex; align-items: center; gap: 8px; background: rgba(9,9,16,0.94); border: 1px solid rgba(255,255,255,0.18); color: #fff; padding: 10px 18px; border-radius: 999px; font-size: 13px; font-weight: 700; white-space: nowrap; max-width: calc(100% - 24px); overflow: hidden; text-overflow: ellipsis; box-shadow: 0 14px 40px rgba(0,0,0,0.55); animation: toastIn .25s ease both; }
@keyframes toastIn { from { opacity: 0; transform: translate(-50%, 8px); } to { opacity: 1; transform: translate(-50%, 0); } }
@keyframes shakeX { 0%,100% { transform: translateX(0); } 20% { transform: translateX(-7px); } 40% { transform: translateX(6px); } 60% { transform: translateX(-4px); } 80% { transform: translateX(3px); } }
.player-status.is-error { animation: shakeX .45s ease both; }
.subs-note.subs-error { animation: shakeX .4s ease both; }
.controls { position: absolute; left: 0; right: 0; bottom: 0; z-index: 5; display: flex; align-items: center; gap: 10px; padding: 10px 14px 12px; background: linear-gradient(to top, rgba(0,0,0,0.88), rgba(0,0,0,0.35) 70%, transparent); }
.ctl-btn { background: rgba(255,255,255,0.1); border: 1px solid rgba(255,255,255,0.18); color: #fff; font: inherit; font-size: 13px; font-weight: 800; min-width: 40px; height: 40px; padding: 0 10px; border-radius: 999px; cursor: pointer; display: inline-flex; align-items: center; justify-content: center; flex: 0 0 auto; }
.ctl-btn:hover { border-color: rgba(5,217,232,0.7); }
.ctl-btn.active { background: rgba(5,217,232,0.2); border-color: #05d9e8; color: #05d9e8; }
.controls .ctl-btn { position: relative; }
.ctl-btn .tip { position: absolute; bottom: calc(100% + 10px); left: 50%; transform: translate(-50%, 4px); background: rgba(0,0,0,0.88); border: 1px solid rgba(255,255,255,0.16); color: #fff; font-size: 11px; font-weight: 700; line-height: 1; padding: 6px 9px; border-radius: 8px; opacity: 0; pointer-events: none; transition: opacity .18s, transform .18s; white-space: nowrap; z-index: 3; }
.ctl-btn:hover .tip, .ctl-btn:focus-visible .tip { opacity: 1; transform: translate(-50%, 0); }
.party-btn .party-label { max-width: 0; opacity: 0; overflow: hidden; white-space: nowrap; transition: max-width .32s ease, opacity .25s ease, margin .32s ease; }
.party-btn:hover .party-label, .party-btn:focus-visible .party-label { max-width: 130px; opacity: 1; margin-left: 8px; }
.party-btn:hover { border-color: #ff2a6e; color: #ff2a6e; box-shadow: 0 0 18px rgba(255,42,110,0.35); }
.ctime { font-size: 12px; font-variant-numeric: tabular-nums; color: rgba(255,255,255,0.85); white-space: nowrap; flex: 0 0 auto; }
.progress { position: relative; flex: 1; height: 24px; cursor: pointer; touch-action: none; }
.progress::before { content: ""; position: absolute; left: 0; right: 0; top: 50%; height: 6px; transform: translateY(-50%); border-radius: 999px; background: rgba(255,255,255,0.25); }
.progress-buffered { position: absolute; left: 0; top: 50%; height: 6px; transform: translateY(-50%); border-radius: 999px; background: rgba(255,255,255,0.42); }
.progress-played { position: absolute; left: 0; top: 50%; height: 6px; transform: translateY(-50%); border-radius: 999px; background: linear-gradient(90deg, #ff2a6e, #05d9e8); }
.progress-thumb { position: absolute; top: 50%; width: 15px; height: 15px; border-radius: 50%; background: #fff; border: 2px solid #05d9e8; transform: translate(-50%, -50%); box-shadow: 0 2px 10px rgba(0,0,0,0.5); pointer-events: none; }
.vol { width: 84px; accent-color: #05d9e8; flex: 0 0 auto; }
.subs-panel { position: absolute; right: 12px; bottom: 72px; z-index: 7; width: min(380px, calc(100% - 24px)); max-height: 52%; overflow: auto; background: rgba(9,9,16,0.94); border: 1px solid rgba(255,255,255,0.16); border-radius: 14px; padding: 12px; box-shadow: 0 18px 50px rgba(0,0,0,0.6); }
.subs-head { display: flex; align-items: center; justify-content: space-between; font-weight: 800; font-size: 14px; margin-bottom: 10px; }
.subs-head button { background: transparent; border: none; color: #fff; font-size: 22px; line-height: 1; cursor: pointer; padding: 4px 8px; }
.subs-row { display: flex; gap: 8px; margin-bottom: 8px; }
.transport-row { display: flex; flex-direction: column; gap: 6px; margin: 10px 0 14px; }
.transport-row label { display: flex; align-items: center; justify-content: space-between; gap: 8px; color: rgba(255,255,255,0.72); font-size: 11px; font-weight: 800; letter-spacing: .4px; }
.transport-active { color: #ff7aa0; font-size: 10px; letter-spacing: .7px; }
.transport-row select { width: 100%; min-height: 42px; padding: 9px 11px; border: 1px solid rgba(255,255,255,0.18); border-radius: 8px; background: rgba(255,255,255,0.08); color: #fff; font: inherit; font-size: 13px; }
.transport-row select option { color: #111; }
.langdd { position: relative; flex: 1; min-width: 0; }
.langdd-btn { width: 100%; display: flex; align-items: center; gap: 9px; background: rgba(255,255,255,0.08); border: 1px solid rgba(255,255,255,0.18); color: #fff; border-radius: 8px; padding: 9px 11px; font: inherit; font-size: 13.5px; font-weight: 700; min-height: 44px; cursor: pointer; text-align: left; }
.langdd-btn:hover, .langdd.open .langdd-btn { border-color: #05d9e8; }
.langdd-label { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.langdd-chev { font-size: 11px; opacity: 0.7; transition: transform .18s; flex: 0 0 auto; }
.langdd.open .langdd-chev { transform: rotate(180deg); }
.langdd-list { position: absolute; left: 0; right: 0; top: calc(100% + 6px); z-index: 40; background: rgba(9,9,16,0.97); border: 1px solid rgba(255,255,255,0.16); border-radius: 12px; padding: 6px; max-height: 264px; overflow-y: auto; box-shadow: 0 18px 50px rgba(0,0,0,0.6); animation: langddIn .15s ease both; }
@keyframes langddIn { from { opacity: 0; transform: translateY(-4px); } to { opacity: 1; transform: none; } }
.langdd-opt { display: flex; align-items: center; gap: 10px; width: 100%; background: transparent; border: none; color: #fff; font: inherit; font-size: 13.5px; font-weight: 600; padding: 9px 10px; border-radius: 8px; cursor: pointer; text-align: left; min-height: 40px; }
.langdd-opt:hover { background: rgba(255,255,255,0.08); }
.langdd-opt.active { background: rgba(5,217,232,0.16); color: #05d9e8; }
.flag { display: inline-flex; align-items: center; justify-content: center; flex: 0 0 auto; width: 24px; font-size: 15px; }
.flag svg { display: block; border-radius: 3px; box-shadow: 0 0 0 1px rgba(255,255,255,0.22); }
.sub-flag svg { vertical-align: middle; }
.subs-row select { flex: 1; min-width: 0; background: rgba(255,255,255,0.08); border: 1px solid rgba(255,255,255,0.18); color: #fff; border-radius: 8px; padding: 9px; font: inherit; font-size: 13px; }
.subs-row select option { color: #000; }
.subs-row button, .sub-off { background: #fff; color: #000; border: none; font: inherit; font-size: 13px; font-weight: 800; border-radius: 8px; padding: 9px 14px; cursor: pointer; }
.subs-row button:disabled { opacity: 0.55; cursor: progress; }
.sub-off { background: rgba(255,255,255,0.1); color: #fff; border: 1px solid rgba(255,255,255,0.18); width: 100%; margin-bottom: 8px; }
.subs-note { font-size: 13px; color: rgba(255,255,255,0.65); margin: 8px 0; }
.subs-note.subs-error { color: #ff8fa3; }
.sub-item button, .server-item button { width: 100%; display: flex; align-items: center; gap: 8px; text-align: left; background: rgba(255,255,255,0.05); border: 1px solid rgba(255,255,255,0.1); color: #fff; border-radius: 10px; padding: 9px 10px; margin-top: 6px; cursor: pointer; font: inherit; font-size: 12px; }
.sub-item.active button, .server-item.active button { border-color: #05d9e8; background: rgba(5,217,232,0.14); }
.server-item button:disabled { opacity: 0.75; cursor: progress; }
.server-item .sub-lang { color: rgba(255,255,255,0.94); font-size: 13px; text-transform: none; letter-spacing: 0; }
.sub-seeds { color: rgba(255,255,255,0.55); font-size: 11px; margin-left: auto; flex: 0 0 auto; }
.party-code { font-size: 26px; font-weight: 900; letter-spacing: 6px; text-align: center; background: rgba(255,255,255,0.07); border: 1px dashed rgba(255,255,255,0.3); border-radius: 12px; padding: 14px 8px; margin: 6px 0 12px; }
.party-copy { width: 100%; background: #fff; color: #000; border: none; font: inherit; font-size: 13px; font-weight: 800; border-radius: 10px; padding: 11px 14px; cursor: pointer; display: inline-flex; align-items: center; justify-content: center; gap: 8px; }
.party-copy:disabled { opacity: 0.6; cursor: progress; }
.sub-lang { font-weight: 900; text-transform: uppercase; color: #05d9e8; flex: 0 0 auto; }
.sub-source { font-size: 10px; font-weight: 800; letter-spacing: 0.4px; color: rgba(255,255,255,0.85); background: rgba(255,255,255,0.12); border-radius: 999px; padding: 2px 7px; flex: 0 0 auto; }
.sub-file { flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.sub-rating { color: #ffd24a; flex: 0 0 auto; }
.sub-flag { font-size: 15px; line-height: 1; flex: 0 0 auto; }
.sub-settings { display: grid; grid-template-columns: 1fr 1fr; gap: 8px 14px; margin: 10px 0 4px; font-size: 12px; color: rgba(255,255,255,0.75); }
.sub-settings label { display: flex; flex-direction: column; gap: 4px; }
.sub-settings input[type="range"] { width: 100%; accent-color: #05d9e8; }
.sub-settings input[type="color"] { width: 100%; height: 30px; background: transparent; border: 1px solid rgba(255,255,255,0.2); border-radius: 8px; padding: 2px; cursor: pointer; }
.sub-settings .sub-check { flex-direction: row; align-items: center; gap: 8px; }
.sub-overlay { position: absolute; left: 50%; transform: translateX(-50%); z-index: 4; max-width: 84%; text-align: center; white-space: pre-line; padding: 6px 14px; border-radius: 8px; pointer-events: none; line-height: 1.35; transition: bottom .25s ease; text-shadow: 0 1px 3px rgba(0,0,0,0.9); }
.controls { transition: opacity .3s ease; }
.w-player.controls-hidden { cursor: none; }
.w-player.controls-hidden .controls { opacity: 0; pointer-events: none; }
.w-player.controls-hidden .subs-panel { opacity: 0; pointer-events: none; }
.subs-panel { transition: opacity .25s ease; }
.watch.theatre .w-body.play-body { padding: 0; }
.watch.theatre .w-player { max-width: none; margin: 4px auto; border-radius: 0; background: transparent; overflow: visible; }
.watch.theatre .player-el { width: auto; max-width: 100%; height: calc(100vh - 8px); height: calc(100dvh - 8px); margin: 0 auto; border-radius: 0; }
.watch.theatre .play-top, .watch.theatre .play-desc { display: none; }

/* placeholder (before Watch is clicked) */
.w-placeholder { margin-top: 24px; position: relative; border-radius: 12px; overflow: hidden; aspect-ratio: 16/9; background: #111; }
.w-placeholder img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; filter: brightness(0.5); }
.ph-scrim { position: absolute; inset: 0; background: radial-gradient(circle at center, transparent 0%, rgba(0,0,0,0.5) 100%); }
.big-play { position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%); width: 84px; height: 84px; border-radius: 50%; background: rgba(255,255,255,0.95); color: #000; font-size: 30px; border: none; cursor: pointer; display: flex; align-items: center; justify-content: center; z-index: 2; transition: transform .15s; box-shadow: 0 10px 40px rgba(0,0,0,0.5); }
.big-play:hover:not(:disabled) { transform: translate(-50%, -50%) scale(1.08); }
.big-play:disabled { opacity: 0.4; cursor: not-allowed; }
.ph-hint { position: absolute; bottom: 16px; left: 0; right: 0; text-align: center; font-size: 13px; color: rgba(255,255,255,0.7); z-index: 2; }
.home-error { color: #ff5a7a; }

@media (max-width: 900px) {
  .w-body { max-width: 100%; }
  .w-banner { height: 38vh; min-height: 240px; }
}
@media (max-width: 768px) {
  .w-body { margin-top: -80px; padding: 0 16px 50px; }
  .w-head { flex-direction: column; align-items: flex-start; gap: 16px; }
  .w-poster { width: 120px; }
  .w-actions .btn-play, .w-actions .btn-ghost { min-height: 44px; }
  .server { min-height: 44px; }
}
@media (max-width: 520px) {
  .w-banner { height: 32vh; min-height: 210px; }
  .w-body { margin-top: -64px; padding: 0 14px 44px; }
  .w-poster { width: 96px; }
  .w-title { font-size: 26px; }
  .w-actions { width: 100%; }
  .w-actions .btn-play, .w-actions .btn-ghost { flex: 1 1 140px; justify-content: center; padding-left: 14px; padding-right: 14px; }
  .server-row { display: grid; grid-template-columns: 1fr 1fr; }
  .server { justify-content: center; width: 100%; }
  .w-player, .w-placeholder { margin-top: 18px; border-radius: 10px; }
  .big-play { width: 68px; height: 68px; font-size: 24px; }
  .center-play { width: 62px; height: 62px; font-size: 22px; }
  .skip-intro-btn { right: 12px; bottom: 66px; min-height: 40px; }
  .controls { gap: 6px; padding: 8px 8px 10px; }
  .ctl-btn { min-width: 36px; height: 36px; padding: 0 8px; font-size: 12px; }
  .ctime { font-size: 11px; }
  .vol { display: none; }
  .subs-panel { left: 12px; right: 12px; width: auto; }
  .party-btn .party-label { display: none; }
  .play-mode .w-player { max-height: 62vh; }
  .play-mode .player-el { max-height: 62vh; }
}
.party-role { font-size: 12px; line-height: 1.45; margin: 10px 0 6px; padding: 8px 10px; border-radius: 9px; background: rgba(255,42,110,0.12); color: #ffd7e3; }
.party-role i { color: #ff2a6e; }
.party-share-btn { margin-top: 6px; }
.party-members { margin: 12px 0; }
.party-members-label { display: block; font-size: 11px; text-transform: uppercase; letter-spacing: 1px; opacity: 0.55; margin-bottom: 6px; }
.party-members ul { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
.party-members li { display: flex; align-items: center; gap: 7px; font-size: 13px; }
.party-members li.me { font-weight: 800; }
.party-members .dot { width: 7px; height: 7px; border-radius: 50%; background: #888; }
.party-members .dot-live { background: #3ddc84; }
.party-members .dot-off { background: #666; }
.party-members em { font-style: normal; font-size: 9px; text-transform: uppercase; letter-spacing: .5px; background: #ff2a6e; color: #fff; padding: 1px 5px; border-radius: 5px; }
.party-chat { margin-top: 10px; border: 1px solid rgba(255,255,255,0.12); border-radius: 10px; overflow: hidden; }
.party-chat-log { max-height: 180px; overflow-y: auto; padding: 10px; display: flex; flex-direction: column; gap: 6px; font-size: 13px; }
.party-chat-log p { margin: 0; line-height: 1.35; word-break: break-word; }
.party-chat-log p strong { color: #ff7aa0; margin-right: 4px; }
.party-chat-log p.sys { font-style: italic; opacity: 0.6; font-size: 12px; }
.party-chat-empty { opacity: 0.5; }
.party-chat-form { display: flex; border-top: 1px solid rgba(255,255,255,0.12); }
.party-chat-form input { flex: 1; background: rgba(0,0,0,0.25); border: none; color: inherit; font: inherit; font-size: 13px; padding: 10px 12px; outline: none; }
.party-chat-form button { background: #ff2a6e; color: #fff; border: none; width: 46px; cursor: pointer; font-size: 14px; }
.party-chat-form button:disabled { opacity: 0.4; cursor: default; }
.party-claim, .party-end, .party-leave { margin-top: 12px; }
.party-end { background: #2a2a2e; color: #ffb3c2; }
.party-leave { background: transparent; color: inherit; border: 1px solid rgba(255,255,255,0.2); }
.party-join-label { display: block; font-size: 12px; opacity: 0.8; margin: 14px 0 6px; }
.party-name { width: 100%; margin-top: 6px; padding: 9px 11px; border-radius: 9px; border: 1px solid rgba(255,255,255,0.2); background: rgba(0,0,0,0.3); color: inherit; font: inherit; box-sizing: border-box; }
.party-guest-note { margin-bottom: 4px; }
.party-invite-btn { margin-left: auto; background: rgba(5,217,232,0.14); border: 1px solid rgba(5,217,232,0.4); color: #05d9e8; border-radius: 999px; padding: 4px 12px; font: inherit; font-size: 12px; font-weight: 700; cursor: pointer; }
.party-invite-btn:hover { background: rgba(5,217,232,0.25); }
/* episode index on grouped detail pages */
.w-eps { margin-top: 26px; }
.w-eps h2 { font-size: 18px; font-weight: 800; margin: 0 0 12px; }
.w-eps .ep-list { display: flex; flex-direction: column; gap: 8px; }
.w-eps .ep-row { display: flex; align-items: center; gap: 14px; background: rgba(255,255,255,0.04); border: 1px solid rgba(255,255,255,0.09); border-radius: 12px; padding: 10px 12px; }
.w-eps .ep-thumb { width: 42px; height: 62px; object-fit: cover; border-radius: 8px; flex: 0 0 auto; background: #15151f; }
.w-eps .ep-fallback { display: flex; align-items: center; justify-content: center; font-size: 9px; font-weight: 800; letter-spacing: 0.5px; color: rgba(255,255,255,0.75); background: linear-gradient(135deg, #141e30, #302b63); text-align: center; padding: 4px; }
.w-eps .ep-main { flex: 1; min-width: 0; }
.w-eps .ep-code { font-size: 11px; font-weight: 800; letter-spacing: 1px; color: #05d9e8; }
.w-eps .ep-tag-special { background: #16a34a; color: #fff; border-radius: 6px; padding: 2px 7px; font-size: 10px; letter-spacing: 0.6px; margin-left: 6px; vertical-align: 1px; }
.w-eps .ep-title { font-size: 14px; font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.w-eps .ep-btns { display: flex; gap: 8px; flex: 0 0 auto; }
.w-eps .ep-play { background: #fff; color: #000; font-weight: 800; font-size: 13px; padding: 9px 14px; border-radius: 8px; text-decoration: none; }
.w-eps .ep-info { background: rgba(255,255,255,0.08); border: 1px solid rgba(255,255,255,0.16); color: #fff; font-weight: 700; font-size: 13px; padding: 9px 14px; border-radius: 8px; text-decoration: none; }
@media (max-width: 640px) {
  .w-eps .ep-row { flex-wrap: wrap; align-items: center; }
  .w-eps .ep-main { flex: 1 1 160px; }
  .w-eps .ep-btns { flex-basis: 100%; display: flex; flex-direction: row; gap: 8px; }
  .w-eps .ep-play, .w-eps .ep-info { flex: 1; display: inline-flex; align-items: center; justify-content: center; min-height: 44px; text-align: center; }
  .w-eps .ep-title { white-space: normal; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
}
</style>
