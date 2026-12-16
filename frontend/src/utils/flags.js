/* SPDX-License-Identifier: GPL-3.0-or-later */
// Language metadata for the subtitle picker: native (endonym) names and
// our own small inline SVG flags (24x18, simplified but recognizable).
// Emoji flags render as letter pairs on Windows, so the picker draws
// these instead and only falls back to emoji for unmapped codes.
export const LANG_NATIVE = {
  en: "English", es: "Español", fr: "Français", de: "Deutsch", ar: "العربية",
  pt: "Português", hi: "हिन्दी", it: "Italiano", ru: "Русский", ko: "한국어",
  ja: "日本語", zh: "中文", nl: "Nederlands", sv: "Svenska", no: "Norsk",
  da: "Dansk", fi: "Suomi", pl: "Polski", tr: "Türkçe", uk: "Українська",
  id: "Bahasa Indonesia", vi: "Tiếng Việt", th: "ไทย", he: "עברית", fa: "فارسی",
  ur: "اردو", bn: "বাংলা", el: "Ελληνικά", cs: "Čeština", sk: "Slovenčina",
  sl: "Slovenščina", hu: "Magyar", ro: "Română", bg: "Български", hr: "Hrvatski",
  sr: "Српски", sq: "Shqip", et: "Eesti", lv: "Latviešu", lt: "Lietuvių",
  am: "አማርኛ", kk: "Қазақша", uz: "Oʻzbekcha", mn: "Монгол", is: "Íslenska",
  ga: "Gaeilge", cy: "Cymraeg", ca: "Català", eu: "Euskara", gl: "Galego",
  ms: "Bahasa Melayu", tl: "Filipino", sw: "Kiswahili", af: "Afrikaans",
  ne: "नेपाली", si: "සිංහල", km: "ខ្មែរ", lo: "ລາວ", my: "မြန်မာ", ka: "ქართული",
  hy: "Հայերեն", az: "Azərbaycanca", ta: "தமிழ்", te: "తెలుగు", ml: "മലയാളം",
  mr: "मराठी", kn: "ಕನ್ನಡ", gu: "ગુજરાતી", pa: "ਪੰਜਾਬੀ", mk: "Македонски",
  bs: "Bosanski",
};

const star = (cx, cy, r, fill) => {
  const pts = [];
  for (let i = 0; i < 10; i++) {
    const rad = i % 2 === 0 ? r : r * 0.45;
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    pts.push(`${(cx + rad * Math.cos(a)).toFixed(1)},${(cy + rad * Math.sin(a)).toFixed(1)}`);
  }
  return `<polygon points="${pts.join(" ")}" fill="${fill}"/>`;
};
const stripesH = (colors) => {
  const h = 18 / colors.length;
  return colors.map((c, i) => `<rect width="24" height="${h.toFixed(2)}" y="${(i * h).toFixed(2)}" fill="${c}"/>`).join("");
};
const stripesV = (colors) => {
  const w = 24 / colors.length;
  return colors.map((c, i) => `<rect width="${w.toFixed(2)}" height="18" x="${(i * w).toFixed(2)}" fill="${c}"/>`).join("");
};
const disc = (cx, cy, r, fill) => `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${fill}"/>`;
const crossV = (color, wide, thin) => {
  // Nordic cross: vertical bar offset to hoist + horizontal bar.
  const vx = 7;
  return `<rect x="${vx}" width="${wide}" height="18" fill="${color}"/>` +
    `<rect y="${9 - wide / 2}" width="24" height="${wide}" fill="${color}"/>` +
    (thin ? `<rect x="${vx + (wide - thin) / 2}" width="${thin}" height="18" fill="${thin.c || "#fff"}"/>` : "");
};

const IN = stripesH(["#FF9933", "#FFFFFF", "#138808"]) +
  `<circle cx="12" cy="9" r="2.4" fill="none" stroke="#000080" stroke-width="0.9"/><circle cx="12" cy="9" r="0.7" fill="#000080"/>`;

const FLAGS = {
  en: stripesH(["#B22234", "#FFFFFF", "#B22234", "#FFFFFF", "#B22234", "#FFFFFF", "#B22234"]) +
    `<rect width="10.5" height="9.5" fill="#3C3B6E"/>` +
    [[2, 2], [5, 2], [8, 2], [2, 4.5], [5, 4.5], [8, 4.5], [2, 7], [5, 7], [8, 7]].map(([x, y]) => disc(x, y, 0.75, "#FFFFFF")).join(""),
  es: stripesH(["#AA151B", "#F1BF00", "#F1BF00", "#AA151B"]) + `<rect x="6" y="7" width="3" height="4" fill="#AA151B"/>`,
  fr: stripesV(["#0055A4", "#FFFFFF", "#EF4135"]),
  de: stripesH(["#000000", "#DD0000", "#FFCC00"]),
  it: stripesV(["#009246", "#FFFFFF", "#CE2B37"]),
  pt: `<rect width="9.6" height="18" fill="#046A38"/><rect x="9.6" width="14.4" height="18" fill="#DA291C"/>` + disc(9.6, 9, 3, "#FFE900") + disc(9.6, 9, 1.8, "#DA291C"),
  nl: stripesH(["#AE1C28", "#FFFFFF", "#21468B"]),
  ru: stripesH(["#FFFFFF", "#0039A6", "#D52B1E"]),
  uk: stripesH(["#005BBB", "#FFD500"]),
  pl: stripesH(["#FFFFFF", "#DC143C"]),
  tr: disc(10.5, 9, 5, "#FFFFFF") + disc(12, 9, 4.1, "#E30A17") + star(16.5, 9, 1.9, "#FFFFFF"),
  hi: IN, ta: IN, te: IN, ml: IN, mr: IN, kn: IN, gu: IN, pa: IN,
  ja: disc(12, 9, 3.4, "#BC002D"),
  ko: `<path d="M8 9a4 4 0 0 1 8 0z" fill="#CD2E3A"/><path d="M8 9a4 4 0 0 0 8 0z" fill="#0047A0"/>` + disc(10, 9, 1, "#0047A0") + disc(14, 9, 1, "#CD2E3A"),
  zh: star(4.5, 4, 1.8, "#FFDE00") + disc(8.5, 2.4, 0.7, "#FFDE00") + disc(9.3, 4.6, 0.7, "#FFDE00") + disc(8.9, 6.8, 0.7, "#FFDE00") + disc(7.6, 8.4, 0.7, "#FFDE00"),
  id: stripesH(["#E70011", "#FFFFFF"]),
  vi: star(12, 9, 3.2, "#FFFF00"),
  th: stripesH(["#A51931", "#FFFFFF", "#2D2A4A", "#2D2A4A", "#FFFFFF", "#A51931"]),
  ar: `<rect width="24" height="18" fill="#006C35"/>` + disc(12, 8, 3.4, "#FFFFFF") + disc(13.4, 8, 2.8, "#006C35") + `<rect x="5" y="13.2" width="14" height="1.1" fill="#FFFFFF"/>`,
  he: `<rect width="24" height="18" fill="#FFFFFF"/><rect y="2" width="24" height="2.4" fill="#0038B8"/><rect y="13.6" width="24" height="2.4" fill="#0038B8"/>` +
    `<polygon points="12,5.2 14.6,9.7 9.4,9.7" fill="none" stroke="#0038B8" stroke-width="0.9"/><polygon points="12,12.8 9.4,8.3 14.6,8.3" fill="none" stroke="#0038B8" stroke-width="0.9"/>`,
  fa: stripesH(["#239F40", "#FFFFFF", "#DA0000"]) + `<rect x="10.8" y="7.2" width="2.4" height="3.6" fill="#DA0000"/>`,
  ur: `<rect width="6" height="18" fill="#FFFFFF"/>` + disc(15, 9, 3.6, "#FFFFFF") + disc(16.2, 9, 3, "#01411C") + star(19, 6.2, 1.2, "#FFFFFF"),
  bn: `<rect width="24" height="18" fill="#006A4E"/>` + disc(10.5, 9, 4.4, "#F42A41"),
  el: stripesH(["#0D5EAF", "#FFFFFF", "#0D5EAF", "#FFFFFF", "#0D5EAF", "#FFFFFF", "#0D5EAF", "#FFFFFF", "#0D5EAF"]) +
    `<rect width="10" height="10" fill="#0D5EAF"/><rect x="4" width="2" height="10" fill="#FFFFFF"/><rect y="4" width="10" height="2" fill="#FFFFFF"/>`,
  cs: stripesH(["#FFFFFF", "#D7141A"]) + `<polygon points="0,0 12,9 0,18" fill="#11457E"/>`,
  hu: stripesH(["#CE2939", "#FFFFFF", "#477050"]),
  ro: stripesV(["#002B7F", "#FCD116", "#CE1126"]),
  bg: stripesH(["#FFFFFF", "#00966E", "#D62612"]),
  sv: `<rect width="24" height="18" fill="#006AA7"/><rect x="6.5" width="3.5" height="18" fill="#FECC00"/><rect y="7.25" width="24" height="3.5" fill="#FECC00"/>`,
  no: `<rect width="24" height="18" fill="#BA0C2F"/><rect x="6" width="5.5" height="18" fill="#FFFFFF"/><rect y="6.25" width="24" height="5.5" fill="#FFFFFF"/><rect x="7.3" width="3" height="18" fill="#00205B"/><rect y="7.6" width="24" height="3" fill="#00205B"/>`,
  da: `<rect width="24" height="18" fill="#C8102E"/><rect x="7" width="3.5" height="18" fill="#FFFFFF"/><rect y="7.25" width="24" height="3.5" fill="#FFFFFF"/>`,
  fi: `<rect width="24" height="18" fill="#FFFFFF"/><rect x="6.5" width="3.5" height="18" fill="#002F6C"/><rect y="7.25" width="24" height="3.5" fill="#002F6C"/>`,
  et: stripesH(["#0072CE", "#000000", "#FFFFFF"]),
  lv: `<rect width="24" height="18" fill="#9E3039"/><rect y="7.5" width="24" height="3" fill="#FFFFFF"/>`,
  lt: stripesH(["#FDB913", "#006A44", "#C1272D"]),
  hr: stripesH(["#FF0000", "#FFFFFF", "#171796"]),
  sr: stripesH(["#C6363C", "#0C4076", "#FFFFFF"]),
  sl: stripesH(["#FFFFFF", "#003DA5", "#ED1C24"]),
  sk: stripesH(["#FFFFFF", "#0B4EA2", "#EE1C25"]),
  sq: `<rect width="24" height="18" fill="#E41E20"/>` + disc(12, 9, 3.2, "#111111"),
  ms: stripesH(["#CC0001", "#FFFFFF", "#CC0001", "#FFFFFF", "#CC0001", "#FFFFFF", "#CC0001"]) +
    `<rect width="11" height="9" fill="#010066"/>` + disc(5, 4.5, 2.6, "#FFCC00") + disc(6.3, 4.5, 2.1, "#010066"),
  tl: `<rect width="24" height="9" fill="#0038A8"/><rect y="9" width="24" height="9" fill="#CE1126"/><polygon points="0,0 9,9 0,18" fill="#FFFFFF"/>` + disc(3.4, 9, 1.6, "#FCD116"),
  sw: stripesH(["#111111", "#111111", "#922529", "#922529", "#1A/orange".slice(0, 0) || "#1F8A4C", "#1F8A4C"]) + `<ellipse cx="12" cy="9" rx="4" ry="2.6" fill="#FFFFFF"/>`,
  af: `<rect width="24" height="18" fill="#E03C31"/><rect y="9" width="24" height="9" fill="#001489"/><polygon points="0,4 10,9 0,14" fill="#007749"/><polygon points="0,6.2 7.5,9 0,11.8" fill="#FFB612"/>`,
  si: `<rect width="5" height="18" fill="#8D153A"/><rect x="5" width="6.3" height="18" fill="#FFBE29"/><rect x="11.3" width="6.3" height="18" fill="#00534E"/><rect x="17.6" width="6.4" height="18" fill="#EB7400"/>`,
  km: `<rect width="24" height="18" fill="#032EA1"/><rect y="5" width="24" height="8" fill="#E00025"/><polygon points="9,5 12,8.2 15,5" fill="#FFFFFF"/>`,
  lo: `<rect width="24" height="18" fill="#CE1126"/><rect y="4.5" width="24" height="9" fill="#002868"/>` + disc(12, 9, 3, "#FFFFFF"),
  my: stripesH(["#CC0001", "#FFCC00", "#010066", "#FFCC00", "#CC0001"]) + star(12, 9, 2.4, "#FFFFFF"),
  ka: `<rect width="24" height="18" fill="#FFFFFF"/><rect x="10.6" y="5" width="2.8" height="8" fill="#D80027"/><rect x="8" y="7.6" width="8" height="2.8" fill="#D80027"/>` +
    [[4, 4], [20, 4], [4, 14], [20, 14]].map(([x, y]) => `<rect x="${x - 0.6}" y="${y - 0.6}" width="1.2" height="1.2" fill="#D80027"/>`).join(""),
  hy: stripesH(["#D90012", "#0033A0", "#F2A800"]),
  az: stripesH(["#00B5CE", "#EF3340", "#509E2F"]) + disc(12, 9, 2.2, "#FFFFFF") + disc(13, 9, 1.8, "#EF3340"),
  kk: `<rect width="24" height="18" fill="#00AFCA"/>` + disc(11, 9, 3.2, "#FEC50C") + disc(11, 9, 1.6, "#00AFCA"),
  uz: `<rect width="24" height="18" fill="#0099B5"/><rect y="6.4" width="24" height="0.9" fill="#FF0013"/><rect y="7.3" width="24" height="3.4" fill="#FFFFFF"/><rect y="10.7" width="24" height="0.9" fill="#FF0013"/><rect y="11.6" width="24" height="6.4" fill="#1EB53A"/>`,
  mn: stripesV(["#DA2032", "#0066B3", "#DA2032"]) + `<rect x="1.6" y="4" width="2.2" height="3.4" fill="#F9CF02"/>`,
  is: `<rect width="24" height="18" fill="#02529C"/><rect x="6" width="5" height="18" fill="#FFFFFF"/><rect y="6.5" width="24" height="5" fill="#FFFFFF"/><rect x="7.3" width="2.4" height="18" fill="#D72825"/><rect y="7.8" width="24" height="2.4" fill="#D72825"/>`,
  ga: stripesV(["#169B62", "#FFFFFF", "#FF883E"]),
  cy: stripesH(["#16803C", "#FFFFFF"]),
  ca: `<rect width="24" height="18" fill="#FCDD09"/><rect x="5" width="2.4" height="18" fill="#DA121A"/><rect x="11" width="2.4" height="18" fill="#DA121A"/><rect x="17" width="2.4" height="18" fill="#DA121A"/>`,
  gl: `<rect width="24" height="18" fill="#FFFFFF"/><polygon points="0,18 24,0 24,5 0,18" fill="#009EE0" opacity="0"/>` + `<polygon points="0,14 24,4 24,9 0,18" fill="#009EE0"/>`,
  mk: `<rect width="24" height="18" fill="#D20000"/>` + disc(12, 9, 3.4, "#FFE600") +
    [0, 45, 90, 135, 180, 225, 270, 315].map((a) => {
      const r = (a * Math.PI) / 180;
      return `<line x1="${(12 + 3.6 * Math.cos(r)).toFixed(1)}" y1="${(9 + 3.6 * Math.sin(r)).toFixed(1)}" x2="${(12 + 5.2 * Math.cos(r)).toFixed(1)}" y2="${(9 + 5.2 * Math.sin(r)).toFixed(1)}" stroke="#FFE600" stroke-width="1"/>`;
    }).join(""),
  am: stripesH(["#078930", "#FCDD09", "#DA121A"]) + disc(12, 9, 2.6, "#0033A0"),
  bs: `<rect width="24" height="18" fill="#00A9CE"/><rect y="6.5" width="24" height="5" fill="#FFC72C"/><polygon points="0,0 10,9 0,18" fill="#111111"/>`,
  eu: `<rect width="24" height="18" fill="#009B4D"/><polygon points="0,0 13,9 0,18" fill="#D21034"/><rect x="4.6" y="7.2" width="3.6" height="3.6" fill="#FFFFFF" transform="rotate(45 6.4 9)"/>`,
  ne: `<polygon points="2,1 22,9 2,17" fill="#DC143C"/><polygon points="4.5,5.5 12,9 4.5,12.5" fill="#003893"/>` + disc(7, 9, 1.6, "#FFFFFF"),
};

export function flagSvg(code2) {
  const inner = FLAGS[String(code2 || "").toLowerCase()];
  if (!inner) return "";
  return `<svg viewBox="0 0 24 18" width="22" height="17" aria-hidden="true" focusable="false" style="display:block;border-radius:3px;box-shadow:0 0 0 1px rgba(255,255,255,0.25)">${inner}</svg>`;
}
