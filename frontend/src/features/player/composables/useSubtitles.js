/* SPDX-License-Identifier: GPL-3.0-or-later */
import { ref, computed, watch, onBeforeUnmount } from "vue";
import { flagSvg, LANG_NATIVE } from "../../../utils/flags";
import { t } from "../../../utils/i18n";

export function useSubtitles({ video, item, controlsVisible, serverPanelOpen, partyOpen }) {
  const subsOpen = ref(false);
  const subsLoading = ref(false);
  const subsSearched = ref(false);
  let subTrackObj = null;
  let subRenderTimer = null;
  let closeLanguageMenu = null;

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
    if (closeLanguageMenu) {
      document.removeEventListener("click", closeLanguageMenu);
      closeLanguageMenu = null;
    }
    if (!open) return;
    closeLanguageMenu = (event) => {
      if (!event.target.closest || !event.target.closest(".langdd")) {
        langMenuOpen.value = false;
      }
    };
    document.addEventListener("click", closeLanguageMenu);
  });
  const subLang = ref(PREF3[preferredLang2] || "all");
  const subtitleResults = ref([]);
  const activeSubtitleId = ref("");
  const subsError = ref("");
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

  function toggleSubs() {
    subsOpen.value = !subsOpen.value;
    if (subsOpen.value) {
      serverPanelOpen.value = false;
      partyOpen.value = false;
      if (!subsSearched.value) searchSubtitles();
    }
  }

  onBeforeUnmount(() => {
    if (closeLanguageMenu) {
      document.removeEventListener("click", closeLanguageMenu);
      closeLanguageMenu = null;
    }
    stopSubRenderer();
    clearSubtitleTracks(video.value);
  });

  return {
    subsOpen,
    subsLoading,
    subsSearched,
    subLang,
    subLangOptions,
    langMenuOpen,
    currentLangOpt,
    currentLangLabel,
    currentLangFlag,
    pickLang,
    subtitleResults,
    activeSubtitleId,
    subsError,
    activeCueText,
    subsAutoLoaded,
    subSettings,
    subOverlayStyle,
    flagHtml,
    langName,
    searchSubtitles,
    loadSubtitle,
    clearSubtitles,
    toggleSubs,
    updateActiveCue,
    startSubRenderer,
    stopSubRenderer,
  };
}
