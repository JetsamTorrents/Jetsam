/* SPDX-License-Identifier: GPL-3.0-or-later */
import { ref } from "vue";
import KIDS_MODE_OVERRIDES from "../i18n/overrides/kidsMode.mjs";

// Site UI language. Auto-detects from the browser, persists the choice, and
// falls back to English for any missing string. Subtitle languages are a
// separate, much larger list handled in the player.
const RTL = new Set(["ar", "he", "fa", "ur"]);

import en from "../i18n/locales/en.js";
import es from "../i18n/locales/es.js";
import fr from "../i18n/locales/fr.js";
import de from "../i18n/locales/de.js";
import pt from "../i18n/locales/pt.js";
import it from "../i18n/locales/it.js";
import ru from "../i18n/locales/ru.js";
import ja from "../i18n/locales/ja.js";
import ko from "../i18n/locales/ko.js";
import zh from "../i18n/locales/zh.js";
import ar from "../i18n/locales/ar.js";
import hi from "../i18n/locales/hi.js";
import nl from "../i18n/locales/nl.js";
import pl from "../i18n/locales/pl.js";
import tr from "../i18n/locales/tr.js";
import uk from "../i18n/locales/uk.js";
import id from "../i18n/locales/id.js";
import vi from "../i18n/locales/vi.js";
import th from "../i18n/locales/th.js";
import he from "../i18n/locales/he.js";
import fa from "../i18n/locales/fa.js";
import ur from "../i18n/locales/ur.js";
import bn from "../i18n/locales/bn.js";
import el from "../i18n/locales/el.js";
import cs from "../i18n/locales/cs.js";
import hu from "../i18n/locales/hu.js";
import ro from "../i18n/locales/ro.js";
import bg from "../i18n/locales/bg.js";

const BASE_DICTS = { en, es, fr, de, pt, it, ru, ja, ko, zh, ar, hi, nl, pl, tr, uk, id, vi, th, he, fa, ur, bn, el, cs, hu, ro, bg };
const DICTS = Object.fromEntries(Object.entries(BASE_DICTS).map(([code, dictionary]) => [
  code,
  { ...dictionary, ...(KIDS_MODE_OVERRIDES[code] || {}) },
]));






export const UI_LANGS = [
  { code: "en", name: "English", flag: "🇬🇧" }, { code: "es", name: "Español", flag: "🇪🇸" },
  { code: "fr", name: "Français", flag: "🇫🇷" }, { code: "de", name: "Deutsch", flag: "🇩🇪" },
  { code: "pt", name: "Português", flag: "🇵🇹" }, { code: "it", name: "Italiano", flag: "🇮🇹" },
  { code: "ru", name: "Русский", flag: "🇷🇺" }, { code: "ja", name: "日本語", flag: "🇯🇵" },
  { code: "ko", name: "한국어", flag: "🇰🇷" }, { code: "zh", name: "中文", flag: "🇨🇳" },
  { code: "ar", name: "العربية", flag: "🇸🇦" }, { code: "hi", name: "हिन्दी", flag: "🇮🇳" },
  { code: "nl", name: "Nederlands", flag: "🇳🇱" }, { code: "pl", name: "Polski", flag: "🇵🇱" },
  { code: "tr", name: "Türkçe", flag: "🇹🇷" }, { code: "uk", name: "Українська", flag: "🇺🇦" },
  { code: "id", name: "Bahasa Indonesia", flag: "🇮🇩" }, { code: "vi", name: "Tiếng Việt", flag: "🇻🇳" },
  { code: "th", name: "ไทย", flag: "🇹🇭" }, { code: "he", name: "עברית", flag: "🇮🇱" },
  { code: "fa", name: "فارسی", flag: "🇮🇷" }, { code: "ur", name: "اردو", flag: "🇵🇰" },
  { code: "bn", name: "বাংলা", flag: "🇧🇩" }, { code: "el", name: "Ελληνικά", flag: "🇬🇷" },
  { code: "cs", name: "Čeština", flag: "🇨🇿" }, { code: "hu", name: "Magyar", flag: "🇭🇺" },
  { code: "ro", name: "Română", flag: "🇷🇴" }, { code: "bg", name: "Български", flag: "🇧🇬" },
];

function detectLocale() {
  try {
    const saved = localStorage.getItem("jetsam-lang");
    if (saved && DICTS[saved]) return saved;
  } catch (_) {}
  const b = (navigator.language || "en").slice(0, 2).toLowerCase();
  return DICTS[b] ? b : "en";
}

export const locale = ref(detectLocale());

export function setLocale(code) {
  const c = DICTS[code] ? code : "en";
  locale.value = c;
  try { localStorage.setItem("jetsam-lang", c); } catch (_) {}
  document.documentElement.lang = c;
  document.documentElement.dir = RTL.has(c) ? "rtl" : "ltr";
}

export function t(key, vars) {
  let s = (DICTS[locale.value] && DICTS[locale.value][key]) || en[key] || key;
  if (vars) {
    for (const [k, v] of Object.entries(vars)) s = s.split(`{${k}}`).join(String(v));
  }
  return s;
}

setLocale(locale.value);
