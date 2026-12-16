<!-- SPDX-License-Identifier: GPL-3.0-or-later -->
<template>
  <div class="legal">
    <div class="legal-inner">
      <p class="legal-eyebrow">Jetsam</p>
      <h1>{{ heading }}</h1>

      <div class="legal-warn" role="note">
        <strong>Impostor warning:</strong> Jetsam has nothing to do with any site, message, or listing claiming Jetsam subscriptions, payments, paid plans, or crypto withdrawals. This site is free: it has no subscriptions, charges nothing, and runs no ads. We will never ask for payment details, gift cards, or your password by email or message. The only official domains are <strong>jetsam.of.to</strong> and <strong>legacy.jetsam.of.to</strong>. If anything using the Jetsam name asks you for money or personal details, it is a scam. Do not use it, and report it to <a href="mailto:legal@jetsam.of.to">legal@jetsam.of.to</a>.
      </div>

      <template v-if="page === 'terms'">
        <p>By using Jetsam you agree to these Terms of Service. If you do not agree, do not use the service.</p>

        <h2>Service</h2>
        <p>Jetsam is an index of torrent metadata available on public BitTorrent networks. It does not permanently host media files. Playback is assembled on demand from peers in the swarm and discarded when the session ends, so availability depends on third-party sources and network conditions and may change or fail without notice.</p>

        <h2>Accounts</h2>
        <p>You are responsible for activity under your account and for keeping your credentials secure. You must provide accurate registration information and be legally able to enter this agreement.</p>

        <h2>Acceptable use</h2>
        <ul>
          <li>Do not abuse, overload, probe, or attempt to disrupt the service or its infrastructure.</li>
          <li>Do not attempt to bypass access controls, stream-session protections, or rate limits.</li>
          <li>Do not use the service in a way that infringes intellectual-property or other legal rights.</li>
        </ul>

        <h2>No warranty</h2>
        <p>The service is provided “as is” and “as available”, without warranties of any kind. We do not guarantee uninterrupted playback, catalog completeness, subtitle accuracy, or that any particular title will remain available.</p>

        <h2>Limitation of liability</h2>
        <p>To the maximum extent permitted by law, Jetsam is not liable for indirect, incidental, or consequential damages arising from use of, or inability to use, the service.</p>

        <h2>Changes and termination</h2>
        <p>We may modify these terms or discontinue features at any time. Continued use after changes take effect constitutes acceptance of the updated terms. We may suspend accounts that violate these terms.</p>

        <h2>Contact</h2>
        <p>Legal contact: <a href="mailto:legal@jetsam.of.to">legal@jetsam.of.to</a></p>
      </template>

      <template v-else-if="page === 'privacy'">
        <p>This page explains what Jetsam stores and why.</p>

        <h2>Information we collect</h2>
        <ul>
          <li>Account details you provide, such as your username and email address.</li>
          <li>A session cookie that keeps you signed in.</li>
          <li>If you are signed in, watch history and playback progress so you can resume where you left off.</li>
          <li>Basic technical logs (for example IP address, user agent, and request timestamps) needed to operate and protect the service.</li>
        </ul>

        <h2>How we use it</h2>
        <p>We use this information to provide accounts, save watch progress, keep streams alive while you watch, prevent abuse, and operate the catalogue.</p>

        <h2>Sharing</h2>
        <p>We do not sell account data. Playback and metadata features rely on third-party source, subtitle, and artwork services; requests to those services are made by our server where possible.</p>

        <h2>Cookies</h2>
        <p>Jetsam uses a single session cookie for sign-in. It is not used for advertising.</p>

        <h2>Your choices</h2>
        <p>You may sign out at any time. To request deletion or correction of your account data, contact <a href="mailto:legal@jetsam.of.to">legal@jetsam.of.to</a>.</p>
      </template>

      <template v-else-if="page === 'dmca'">
        <p>Jetsam respects the intellectual-property rights of others. This page explains how to report material you believe infringes your rights.</p>

        <h2>What Jetsam is</h2>
        <p>Jetsam is an index of torrent metadata gathered automatically from public BitTorrent networks. We do not permanently host or store media files; streams are assembled on demand from peers and discarded when the session ends. Listings are generated automatically, so we rely on specific, valid notices to identify exactly what should be suppressed.</p>

        <h2>How to send a notice</h2>
        <p>Email <a href="mailto:dmca@jetsam.of.to">dmca@jetsam.of.to</a> with all of the following:</p>
        <ul>
          <li>Identification of the copyrighted work claimed to have been infringed.</li>
          <li>The exact Jetsam item URL(s) where the material appears. Search-result, category-wide, or whole-site demands do not identify a listing and cannot be processed.</li>
          <li>Your full name, postal address, telephone number, and email address.</li>
          <li>A statement that you have a good-faith belief the use is not authorized by the copyright owner, its agent, or the law.</li>
          <li>A statement, under penalty of perjury, that the information in your notice is accurate and that you are authorized to act on behalf of the rights holder.</li>
          <li>Your physical or electronic signature.</li>
        </ul>

        <h2>What happens next</h2>
        <p>Valid notices are reviewed promptly, normally within 72 hours. Accepted listings are suppressed: they are removed from search and browse results and playback for them is disabled. Notices with missing required information may be delayed or rejected.</p>

        <h2>Counter-notice</h2>
        <p>If material you posted was removed in error, you may send a counter-notice identifying the material, your contact information, a good-faith statement that it was removed by mistake or misidentification, and consent to the jurisdiction of the appropriate court.</p>

        <h2>Repeat infringers</h2>
        <p>Accounts associated with repeated infringement may be terminated.</p>

        <p class="legal-note">This page is an operational contact process, not legal advice.</p>
      </template>

      <template v-else>
        <p>Choose a policy:</p>
        <div class="legal-links">
          <router-link to="/terms">Terms of Service</router-link>
          <router-link to="/privacy">Privacy</router-link>
          <router-link to="/dmca">DMCA</router-link>
          <a href="/llms.txt">llms.txt</a>
          <a href="/sitemap.xml">Sitemap</a>
        </div>
        <p>Questions about these terms or rights requests can be sent to <a href="mailto:legal@jetsam.of.to">legal@jetsam.of.to</a>. Copyright notices should follow the <router-link to="/dmca">DMCA page</router-link>.</p>
      </template>
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted } from "vue";
import { useRoute } from "vue-router";
import { setPageMeta } from "../utils/meta";
import { t } from "../utils/i18n";

const route = useRoute();
const page = computed(() => (["terms", "dmca", "privacy"].includes(route.name) ? route.name : "legal"));
const heading = computed(() => (page.value === "terms" ? t("footTerms") : page.value === "dmca" ? t("footDmca") : page.value === "privacy" ? t("footPrivacy") : t("footLegal")));

onMounted(() => {
  setPageMeta({
    title: heading.value,
    description: page.value === "dmca" ? "How to send a DMCA notice to Jetsam." : page.value === "privacy" ? "How Jetsam handles account data, cookies and watch history." : "Jetsam legal information and terms of service.",
    url: window.location.href,
  });
});
</script>

<style scoped>
.legal { min-height: 100vh; background: radial-gradient(ellipse at 50% 0%, #1b0f3b 0%, #000 55%); padding: 56px 20px 90px; }
.legal-inner { max-width: 780px; margin: 0 auto; }
.legal-eyebrow { font-size: 12px; font-weight: 800; letter-spacing: 4px; color: #ff2a6e; text-transform: uppercase; margin: 0 0 10px; }
.legal h1 { font-size: clamp(32px, 6vw, 52px); font-weight: 900; margin: 0 0 22px; }
.legal h2 { font-size: 19px; margin: 30px 0 8px; }
.legal p, .legal li { font-size: 15px; line-height: 1.65; color: rgba(255,255,255,0.82); }
.legal ul { padding-left: 22px; }
.legal a { color: #05d9e8; text-decoration: underline; text-underline-offset: 3px; }
.legal-links { display: flex; flex-wrap: wrap; gap: 12px; margin: 18px 0 22px; }
.legal-links a { text-decoration: none; border: 1px solid rgba(255,255,255,0.2); border-radius: 999px; padding: 10px 18px; color: #fff; font-weight: 700; }
.legal-links a:hover { border-color: #05d9e8; color: #05d9e8; }
.legal-note { font-size: 13px; color: rgba(255,255,255,0.5); }
.legal-warn { border: 1px solid rgba(255,210,74,0.55); background: rgba(255,210,74,0.1); color: #ffe9a8; border-radius: 12px; padding: 14px 16px; font-size: 14px; line-height: 1.6; margin: 0 0 26px; }
.legal-warn a { color: #ffd24a; }
@media (max-width: 520px) {
  .legal { padding: 32px 16px 60px; }
  .legal-links a { display: inline-flex; align-items: center; min-height: 44px; padding: 10px 16px; }
}
</style>
