/* SPDX-License-Identifier: GPL-3.0-or-later */

import zlib from "node:zlib";
import config from "../config/index.js";


const UA = config.integrations.openSubtitlesUserAgent;
const RPC_URL = "https://api.opensubtitles.org/xml-rpc";
let token = "";
let tokenAt = 0;
const vttCache = new Map();

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}
function decodeXml(s) {
  return String(s || "")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}
function encodeValue(v) {
  if (Array.isArray(v)) return `<value><array><data>${v.map(encodeValue).join("")}</data></array></value>`;
  if (v && typeof v === "object") {
    return `<value><struct>${Object.entries(v).map(([k, val]) => `<member><name>${esc(k)}</name>${encodeValue(val)}</member>`).join("")}</struct></value>`;
  }
  if (typeof v === "number") return Number.isInteger(v) ? `<value><int>${v}</int></value>` : `<value><double>${v}</double></value>`;
  return `<value><string>${esc(v ?? "")}</string></value>`;
}
function parseXml(s) {
  let i = 0;
  function parseNodes(endTag) {
    const nodes = [];
    while (i < s.length) {
      if (s.startsWith("<?", i)) {
        const j = s.indexOf("?>", i);
        i = j < 0 ? s.length : j + 2;
        continue;
      }
      if (s.startsWith("<!", i)) {
        const j = s.indexOf(">", i);
        i = j < 0 ? s.length : j + 1;
        continue;
      }
      if (s[i] === "<") {
        if (s.startsWith("</", i)) {
          const j = s.indexOf(">", i);
          const tag = s.slice(i + 2, j).trim();
          i = j < 0 ? s.length : j + 1;
          if (tag === endTag) return nodes;
          continue;
        }
        const j = s.indexOf(">", i);
        if (j < 0) break;
        let inside = s.slice(i + 1, j).trim();
        const selfClose = inside.endsWith("/");
        if (selfClose) inside = inside.slice(0, -1).trim();
        const tag = inside.split(/\s+/)[0];
        i = j + 1;
        const node = { tag, children: [], text: "" };
        if (!selfClose) {
          const child = parseNodes(tag);
          node.children = child.filter((n) => typeof n === "object");
          node.text = child.filter((n) => typeof n === "string").join("");
        }
        nodes.push(node);
      } else {
        const j = s.indexOf("<", i);
        const text = s.slice(i, j < 0 ? s.length : j);
        if (text) nodes.push(decodeXml(text));
        i = j < 0 ? s.length : j;
      }
    }
    return nodes;
  }
  return parseNodes(null);
}
function collect(nodes, out = []) {
  for (const n of nodes || []) {
    if (n && typeof n === "object") {
      out.push(n);
      collect(n.children, out);
    }
  }
  return out;
}
function valueToJs(valueNode) {
  if (!valueNode) return null;
  const child = (valueNode.children || []).find((n) => typeof n === "object");
  if (!child) return valueNode.text ? decodeXml(valueNode.text) : "";
  if (child.tag === "struct") {
    const obj = {};
    for (const member of child.children.filter((n) => n.tag === "member")) {
      const nameNode = member.children.find((n) => n.tag === "name");
      const valNode = member.children.find((n) => n.tag === "value");
      const name = nameNode ? decodeXml(nameNode.text) : "";
      if (name) obj[name] = valueToJs(valNode);
    }
    return obj;
  }
  if (child.tag === "array") {
    const data = child.children.find((n) => n.tag === "data");
    return data ? data.children.filter((n) => n.tag === "value").map(valueToJs) : [];
  }
  if (child.tag === "int" || child.tag === "i4") return parseInt(child.text, 10);
  if (child.tag === "double") return parseFloat(child.text);
  if (child.tag === "boolean") return child.text.trim() === "1";
  return decodeXml(child.text || "");
}
function parseResponse(text) {
  const roots = parseXml(text);
  const all = collect(roots);
  if (all.some((n) => n.tag === "fault")) {
    const val = all.find((n) => n.tag === "value");
    const v = val ? valueToJs(val) : null;
    throw new Error((v && v.faultString) || "OpenSubtitles fault");
  }
  const param = all.find((n) => n.tag === "param");
  const val = param && param.children.find((n) => n.tag === "value");
  if (!val) throw new Error("Bad OpenSubtitles response");
  return valueToJs(val);
}
async function rpc(method, params) {
  const body = `<?xml version="1.0" encoding="UTF-8"?><methodCall><methodName>${esc(method)}</methodName><params>${params.map((p) => `<param>${encodeValue(p)}</param>`).join("")}</params></methodCall>`;
  const res = await fetch(RPC_URL, {
    method: "POST",
    headers: { "Content-Type": "text/xml", "User-Agent": UA },
    body,
    signal: AbortSignal.timeout(20000),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`OpenSubtitles HTTP ${res.status}`);
  return parseResponse(text);
}
async function login(force = false) {
  if (token && !force && Date.now() - tokenAt < 50 * 60 * 1000) return token;
  // Anonymous OpenSubtitles logins can search, but downloads are replaced
  // with a promo file. If the operator configured a free account, use it:
  // OPENSUBTITLES_USERNAME / OPENSUBTITLES_PASSWORD.
  const user = config.integrations.openSubtitlesUsername || "";
  const pass = config.integrations.openSubtitlesPassword || "";
  const res = await rpc("LogIn", [user, pass, "eng", UA]);
  if (!res || !res.token) throw new Error("OpenSubtitles login failed");
  token = res.token;
  tokenAt = Date.now();
  return token;
}
async function call(method, args) {
  let tok = await login();
  let res = await rpc(method, [tok, ...args]);
  if (res && res.status && /^40[16]\b/.test(String(res.status))) {
    tok = await login(true);
    res = await rpc(method, [tok, ...args]);
  }
  return res;
}
const REST_BASE = "https://api.opensubtitles.com/api/v1";
let restToken = "";
let restTokenAt = 0;
let restBase = REST_BASE;
let restLoginFailAt = 0;
async function restLogin() {
  const user = config.integrations.openSubtitlesUsername || "";
  const pass = config.integrations.openSubtitlesPassword || "";
  const key = config.integrations.openSubtitlesApiKey || "";
  if (!key || !user || !pass) throw new Error("OpenSubtitles REST credentials not configured");
  if (restToken && Date.now() - restTokenAt < 12 * 3600000) return restToken;
  // Docs: login is expensive (1 req/sec) and a 401 means stop retrying the
  // same credentials. Back off briefly after a failure instead of hammering.
  if (restLoginFailAt && Date.now() - restLoginFailAt < 60000) throw new Error("OpenSubtitles login recently failed");
  const res = await fetch(`${REST_BASE}/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "Api-Key": key, "User-Agent": UA },
    body: JSON.stringify({ username: user, password: pass }),
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) { restLoginFailAt = Date.now(); throw new Error(`OpenSubtitles REST login HTTP ${res.status}`); }
  const j = await res.json();
  if (!j.token) { restLoginFailAt = Date.now(); throw new Error("OpenSubtitles REST login failed"); }
  restToken = j.token;
  restTokenAt = Date.now();
  restLoginFailAt = 0;
  // Docs: subsequent requests must use the returned base_url host.
  if (j.base_url && /^[a-z0-9.-]+$/i.test(String(j.base_url)) && String(j.base_url).includes(".")) {
    restBase = `https://${j.base_url}/api/v1`;
  }
  return restToken;
}
async function restSearch({ title, imdbId, year, season, episode, language }) {
  const key = config.integrations.openSubtitlesApiKey || "";
  if (!key) return [];
  const showTitle = String(title || "").split(" — ")[0].trim();
  const qs = new URLSearchParams();
  const q = season && episode ? `${showTitle} S${String(season).padStart(2, "0")}E${String(episode).padStart(2, "0")}` : (year ? `${title} ${year}` : title);
  if (q) qs.set("query", q);
  if (imdbId) qs.set("imdb_id", imdbId);
  if (language && language !== "all") qs.set("languages", lang3to2(language));
  if (season) qs.set("season_number", String(season));
  if (episode) qs.set("episode_number", String(episode));
  const res = await fetch(`${REST_BASE}/subtitles?${qs}`, {
    headers: { "Api-Key": key, "User-Agent": UA },
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) return [];
  const j = await res.json();
  const out = [];
  for (const d of j.data || []) {
    const a = d.attributes || {};
    const file = (a.files || [])[0] || {};
    if (!file.file_id) continue;
    out.push({
      id: `rest:${file.file_id}`,
      source: "OpenSubtitles",
      language: a.language || "",
      fileName: a.release || file.file_name || "subtitle.srt",
      format: "srt",
      releaseName: a.release || "",
      rating: Number(a.ratings) || 0,
      downloads: Number(a.download_count) || 0,
      trackUrl: `/api/subtitles/rest:${file.file_id}.vtt`,
    });
  }
  return out;
}
function unzipFirst(buf) {
  // Minimal single-entry ZIP reader (OpenSubtitles REST links may be .zip).
  if (buf.length < 30 || buf[0] !== 0x50 || buf[1] !== 0x4b) throw new Error("not a zip");
  const method = buf.readUInt16LE(8);
  const compSize = buf.readUInt32LE(18);
  const nameLen = buf.readUInt16LE(26);
  const extraLen = buf.readUInt16LE(28);
  const start = 30 + nameLen + extraLen;
  const data = buf.subarray(start, start + compSize);
  if (method === 8) return zlib.inflateRawSync(data);
  if (method === 0) return Buffer.from(data);
  throw new Error("unsupported zip compression");
}
async function restDownloadText(fileId) {
  const key = config.integrations.openSubtitlesApiKey || "";
  if (!key) throw new Error("OpenSubtitles REST not configured");
  const tok = await restLogin();
  const res = await fetch(`${restBase}/download`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "Api-Key": key, "User-Agent": UA, Authorization: `Bearer ${tok}` },
    body: JSON.stringify({ file_id: Number(fileId) }),
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`OpenSubtitles REST download HTTP ${res.status}`);
  const j = await res.json();
  if (!j.link) throw new Error("subtitle link missing");
  const fr = await fetch(j.link, { signal: AbortSignal.timeout(30000) });
  if (!fr.ok) throw new Error("subtitle fetch failed");
  const buf = Buffer.from(await fr.arrayBuffer());
  try {
    return unzipFirst(buf).toString("utf8");
  } catch (_) {
    try { return zlib.gunzipSync(buf).toString("utf8"); } catch (_) { return buf.toString("utf8"); }
  }
}
const SUBCAT_BASE = "https://www.subtitlecat.com";
async function subcatFetch(url) {
  const res = await fetch(url, {
    headers: { "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36", "Accept-Language": "en" },
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`SubtitleCat HTTP ${res.status}`);
  return res.text();
}
function lang3to2(code) {
  const map = {
    eng: "en", spa: "es", fre: "fr", ger: "de", ara: "ar", por: "pt", hin: "hi", ita: "it", rus: "ru", kor: "ko", jpn: "ja", chi: "zh", zho: "zh",
    dut: "nl", swe: "sv", nor: "no", dan: "da", fin: "fi", pol: "pl", tur: "tr", ukr: "uk", ind: "id", vie: "vi", tha: "th", heb: "he", per: "fa", urd: "ur",
    ben: "bn", ell: "el", ces: "cs", slk: "sk", slv: "sl", hun: "hu", ron: "ro", bul: "bg", hrv: "hr", srp: "sr", sqi: "sq", est: "et", lav: "lv", lit: "lt",
    amh: "am", kaz: "kk", uzb: "uz", mkd: "mk", cat: "ca", eus: "eu", glg: "gl", fil: "tl", tgl: "tl", msa: "ms", may: "ms", swa: "sw", afr: "af",
    nep: "ne", sin: "si", khm: "km", lao: "lo", mya: "my", kat: "ka", hye: "hy", aze: "az", mon: "mn", isl: "is", gle: "ga", cym: "cy", yor: "yo", ibo: "ig",
    som: "so", tam: "ta", tel: "te", mal: "ml", mar: "mr", kan: "kn", guj: "gu", pan: "pa",
  };
  const c = String(code || "").toLowerCase();
  return map[c] || c;
}
async function subtitleCatSearch({ title, year, season, episode, language }) {
  const cleanTitle = String(title || "").trim();
  const showTitle = cleanTitle.split(" — ")[0].trim();
  const queries = [];
  if (season && episode) {
    queries.push(`${showTitle} S${pad2(season)}E${pad2(episode)}`);
    queries.push(showTitle);
  } else if (cleanTitle) {
    queries.push(year ? `${cleanTitle} ${year}` : cleanTitle);
  }
  const wanted = language && language !== "all" ? lang3to2(language) : null;
  const seenPages = new Set();
  const results = [];
  for (const q of queries) {
    if (results.length >= 30) break;
    let html = "";
    try { html = await subcatFetch(`${SUBCAT_BASE}/index.php?search=${encodeURIComponent(q)}`); } catch (_) { continue; }
    const hrefs = [...new Set([...html.matchAll(/href="(subs\/\d+\/[^"]+\.html)"/g)].map((m) => m[1]))].slice(0, 4);
    for (const href of hrefs) {
      if (results.length >= 30 || seenPages.has(href)) continue;
      seenPages.add(href);
      let detail = "";
      try { detail = await subcatFetch(`${SUBCAT_BASE}/${href}`); } catch (_) { continue; }
      const links = [...detail.matchAll(/href="(\/subs\/\d+\/[^"]+\.srt)"/g)].map((m) => m[1]);
      for (const link of links) {
        const fileName = link.split("/").pop() || "subtitle.srt";
        const lm = fileName.match(/-([a-z]{2,3})\.srt$/i);
        const code = lm ? lm[1].toLowerCase() : "";
        if (wanted && code !== wanted) continue;
        results.push({
          id: `cat:${link}`,
          source: "SubtitleCat",
          language: code,
          fileName,
          format: "srt",
          releaseName: decodeURIComponent(href.split("/").pop() || ""),
          rating: 0,
          downloads: 0,
          trackUrl: `/api/subtitles/cat:${encodeURIComponent(link)}.vtt`,
        });
        if (results.length >= 30) break;
      }
    }
  }
  return results;
}
async function subtitleCatDownloadText(link) {
  const path = String(link || "").trim();
  if (!path.startsWith("/subs/")) throw new Error("invalid SubtitleCat path");
  const url = SUBCAT_BASE + encodeURI(path);
  const res = await fetch(url, {
    headers: { "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36" },
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) throw new Error("SubtitleCat download failed");
  return res.text();
}
function pad2(n) { return String(Number(n) || 0).padStart(2, "0"); }
function bufferToSubtitleText(buf) {
  try { return unzipFirst(buf).toString("utf8"); } catch (_) {}
  try { return zlib.gunzipSync(buf).toString("utf8"); } catch (_) {}
  return buf.toString("utf8");
}
async function httpGetBuffer(url, timeoutMs = 30000) {
  const res = await fetch(url, {
    headers: { "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36", "Accept-Language": "en" },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}
const subdlUrls = new Map();
async function subdlSearch({ title, imdbId, year, season, episode, language }) {
  const key = config.integrations.subdlApiKey || "";
  if (!key) return [];
  const qs = new URLSearchParams({ api_key: key });
  const showTitle = String(title || "").split(" — ")[0].trim();
  if (imdbId) qs.set("imdb_id", imdbId);
  if (showTitle) qs.set("film_name", showTitle);
  if (season) qs.set("season_number", String(season));
  if (episode) qs.set("episode_number", String(episode));
  if (language && language !== "all") qs.set("languages", lang3to2(language));
  if (!season && !episode) qs.set("type", "movie");
  const res = await fetch(`https://api.subdl.com/api/v1/subtitles?${qs}`, {
    headers: { "User-Agent": UA },
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) return [];
  const j = await res.json();
  const rows = j.subtitles || j.results || j.data || [];
  const out = [];
  for (const d of rows) {
    const urlMatch = String(d.url || "").match(/\/subtitle\/(\d+-\d+)\.zip/i);
    const sid = d._id || d.id || (urlMatch ? urlMatch[1] : "");
    if (!sid) continue;
    // Remember the direct dl.subdl.com path from the search response;
    // the documented download is that path plus ?api_key=.
    if (d.url) {
      subdlUrls.set(String(sid), String(d.url));
      if (subdlUrls.size > 500) subdlUrls.delete(subdlUrls.keys().next().value);
    }
    out.push({
      id: `subdl:${sid}`,
      source: "SubDL",
      language: lang3to2(d.language || d.lang || ""),
      fileName: d.name || d.release_name || "subtitle.srt",
      format: "srt",
      releaseName: d.release_name || "",
      rating: Number(d.rating) || 0,
      downloads: Number(d.download_count) || 0,
      trackUrl: `/api/subtitles/subdl:${encodeURIComponent(String(sid))}.vtt`,
    });
  }
  return out;
}
async function subdlDownloadText(id) {
  const key = config.integrations.subdlApiKey || "";
  if (!key) throw new Error("SubDL not configured");
  const rel = subdlUrls.get(String(id));
  if (rel) {
    const base = /^https?:\/\//i.test(rel) ? rel : `https://dl.subdl.com${rel.startsWith("/") ? "" : "/"}${rel}`;
    // Search responses may already embed ?api_key= in the url; only
    // append ours when it is not already there.
    const url = /[?&]api_key=/.test(base) ? base : `${base}${base.includes("?") ? "&" : "?"}api_key=${encodeURIComponent(key)}`;
    return bufferToSubtitleText(await httpGetBuffer(url));
  }
  const buf = await httpGetBuffer(`https://dl.subdl.com/api/v1/download?api_key=${encodeURIComponent(key)}&subtitle_id=${encodeURIComponent(String(id))}`);
  return bufferToSubtitleText(buf);
}
async function podnapisiSearch({ title, year, season, episode, language }) {
  const cleanTitle = String(title || "").trim();
  const showTitle = cleanTitle.split(" — ")[0].trim();
  const q = season && episode ? `${showTitle} S${pad2(season)}E${pad2(episode)}` : (year ? `${cleanTitle} ${year}` : cleanTitle);
  if (!q) return [];
  let html = "";
  try {
    const buf = await httpGetBuffer(`https://www.podnapisi.net/en/subtitles/search?query=${encodeURIComponent(q)}`, 15000);
    html = buf.toString("utf8");
  } catch (_) {
    return [];
  }
  const wanted = language && language !== "all" ? lang3to2(language) : null;
  const out = [];
  const seen = new Set();
  for (const m of html.matchAll(/href="([^"]*download[^"]*)"/gi)) {
    const href = m[1];
    const idm = href.match(/(\d+)/g);
    const pid = idm && idm.length ? idm[idm.length - 1] : "";
    if (!pid || seen.has(pid)) continue;
    seen.add(pid);
    const around = html.slice(Math.max(0, m.index - 400), m.index + 400);
    const lm = around.match(/\b(en|eng|es|spa|fr|fre|de|ger|ar|ara|pt|por|hi|hin|it|ita|ru|rus|ko|ja|zh|nl|sv|no|da|fi|pl|tr)\b/i);
    const code = lm ? lang3to2(lm[1]) : "";
    if (wanted && code && code !== wanted) continue;
    out.push({
      id: `pod:${pid}`,
      source: "Podnapisi",
      language: code,
      fileName: `podnapisi-${pid}.srt`,
      format: "srt",
      releaseName: showTitle,
      rating: 0,
      downloads: 0,
      trackUrl: `/api/subtitles/pod:${encodeURIComponent(pid)}.vtt`,
    });
    if (out.length >= 15) break;
  }
  return out;
}
async function podnapisiDownloadText(id) {
  const buf = await httpGetBuffer(`https://www.podnapisi.net/en/subtitles/download/${encodeURIComponent(String(id))}`, 30000);
  return bufferToSubtitleText(buf);
}
async function searchSubtitles({ title, imdbId, year, season, episode, language, pref } = {}) {
  const cleanTitle = String(title || "").trim();
  const showTitle = cleanTitle.split(" — ")[0].trim();
  const lang = String(language || "").trim().toLowerCase();
  const base = {};
  if (lang && lang !== "all") base.sublanguageid = lang;
  const queries = [];
  if (imdbId) {
    const num = Number(String(imdbId).replace(/^tt/i, ""));
    if (Number.isFinite(num) && num > 0) queries.push({ ...base, imdbid: num });
  }
  if (season && episode) {
    queries.push({ ...base, query: showTitle, season: String(season), episode: String(episode) });
    queries.push({ ...base, query: `${showTitle} S${pad2(season)}E${pad2(episode)}` });
  }
  if (cleanTitle) queries.push({ ...base, query: year ? `${cleanTitle} ${year}` : cleanTitle });
  if (showTitle && showTitle !== cleanTitle) queries.push({ ...base, query: showTitle });
  const byId = new Map();
  for (const q of queries) {
    try {
      const res = await call("SearchSubtitles", [[q]]);
      const data = Array.isArray(res && res.data) ? res.data : [];
      for (const d of data) {
        const id = String(d.IDSubtitleFile || d.IDSubMovieFile || "").trim();
        if (!id || byId.has(id)) continue;
        const rating = Number(d.SubRating) || 0;
        const downloads = Number(d.SubDownloads) || 0;
        byId.set(`legacy:${id}`, {
          id: `legacy:${id}`,
          source: "OpenSubtitles",
          language: d.SubLanguageID || "",
          fileName: d.SubFileName || "subtitle.srt",
          format: String(d.SubFormat || "srt").toLowerCase(),
          releaseName: d.MovieReleaseName || "",
          rating,
          downloads,
          trackUrl: `/api/subtitles/legacy:${encodeURIComponent(id)}.vtt`,
        });
      }
      if (byId.size >= (lang && lang !== "all" ? 30 : 90)) break;
    } catch (_) {}
  }
  const extra = await Promise.allSettled([
    restSearch({ title: cleanTitle, imdbId, year, season, episode, language: lang }),
    subtitleCatSearch({ title: cleanTitle, year, season, episode, language: lang }),
    subdlSearch({ title: cleanTitle, imdbId, year, season, episode, language: lang }),
    podnapisiSearch({ title: cleanTitle, year, season, episode, language: lang }),
  ]);
  for (const settled of extra) {
    if (settled.status !== "fulfilled") continue;
    for (const r of settled.value || []) if (!byId.has(r.id)) byId.set(r.id, r);
  }
  // In all-languages mode, rescue major languages that never made the
  // pool (unfiltered provider searches skew heavily to English): top up
  // with up to three targeted REST searches for missing watchlist langs.
  if (!lang || lang === "all") {
    if (hasApiKey()) {
      const poolLangs = new Set([...byId.values()].map((r) => lang3to2(r.language)));
      const watchlist = ["hi", "es", "fr", "de", "pt", "ru", "ja", "ko", "zh", "ar", "it", "tr", "pl", "uk", "id", "vi", "th", "fa", "ur", "bn"];
      const missing = watchlist.filter((c) => !poolLangs.has(c)).slice(0, 3);
      if (missing.length) {
        const rescue = await Promise.allSettled(missing.map((c) => restSearch({ title: cleanTitle, imdbId, year, season, episode, language: c })));
        for (const s of rescue) {
          if (s.status !== "fulfilled") continue;
          for (const r of s.value || []) if (!byId.has(r.id)) byId.set(r.id, r);
        }
      }
    }
  }
  let all = [...byId.values()];
  // Credential priority: the working authenticated download path ranks
  // first (see authTier below), the other OpenSubtitles path is backup.
  // When both return the same file (same language + release name), keep
  // only the primary copy.
  const creds = hasAccountCreds();
  const keyed = hasApiKey();
  // Working authenticated path first. With key + account, REST login is
  // the reliable download route (XML-RPC returns anonymous tokens for
  // opensubtitles.com accounts, whose downloads are promo files), so
  // rest: is primary and legacy: is backup. With account only, XML-RPC
  // may still authenticate (.org accounts), so legacy: stays primary.
  let primaryPrefix = null;
  let secondaryPrefix = null;
  if (creds && keyed) { primaryPrefix = "rest:"; secondaryPrefix = "legacy:"; }
  else if (creds) { primaryPrefix = "legacy:"; secondaryPrefix = "rest:"; }
  if (primaryPrefix) {
    const keyOf = (r) => `${String(r.language || "").toLowerCase()}|${String(r.releaseName || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()}`;
    const primaryKeys = new Set(all.filter((r) => String(r.id).startsWith(primaryPrefix) && r.releaseName).map(keyOf));
    if (primaryKeys.size) {
      all = all.filter((r) => !(String(r.id).startsWith(secondaryPrefix) && r.releaseName && primaryKeys.has(keyOf(r))));
    }
  }
  function authTier(r) {
    const isLegacy = String(r.id || "").startsWith("legacy:");
    const isRest = String(r.id || "").startsWith("rest:");
    if (creds && keyed) return isRest ? 0 : isLegacy ? 1 : 2;
    if (creds) return isLegacy ? 0 : 1;
    if (keyed) return isRest ? 1 : isLegacy ? 2 : 0;
    return isLegacy ? 1 : 0;
  }
  // Prefer the viewer's language first (browser pref wins over the panel
  // filter), then the credential tier above, then rating/downloads.
  // Guarantee source diversity in the visible window so unrated providers
  // are not sorted off the end.
  const prefCode = lang3to2(pref || lang || "");
  const scored = all
    .map((r) => ({ r, prefMatch: prefCode && lang3to2(r.language) === prefCode ? 1 : 0, tier: authTier(r) }))
    .sort((a, b) => b.prefMatch - a.prefMatch || a.tier - b.tier || b.r.rating - a.r.rating || b.r.downloads - a.r.downloads)
    .map((x) => x.r);
  const picked = scored.slice(0, 28);
  const pickedIds = new Set(picked.map((r) => r.id));
  // Language diversity: guarantee the best few subtitles of every other
  // language present in the pool a slot, instead of letting the top
  // language(s) fill the whole window (Hindi used to vanish entirely).
  const langsInPicked = new Set(picked.map((r) => lang3to2(r.language)));
  for (const r of scored) {
    const lc = lang3to2(r.language);
    if (!lc || langsInPicked.has(lc)) continue;
    let added = 0;
    for (const cand of scored) {
      if (lang3to2(cand.language) === lc && !pickedIds.has(cand.id)) {
        picked.push(cand);
        pickedIds.add(cand.id);
        if (++added >= 1) break;
      }
    }
    langsInPicked.add(lc);
    if (picked.length >= 44) break;
  }
  for (const src of ["SubtitleCat", "SubDL", "Podnapisi"]) {
    for (const r of scored.filter((x) => x.source === src && !pickedIds.has(x.id)).slice(0, 3)) {
      picked.push(r);
      pickedIds.add(r.id);
    }
  }
  return picked.slice(0, 48);
}
function srtToVtt(srt) {
  const text = String(srt || "").replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const blocks = text.split(/\n{2,}/);
  const out = ["WEBVTT", ""];
  for (const block of blocks) {
    const lines = block.split("\n").filter((l) => l.trim() !== "" || false);
    const timeIdx = lines.findIndex((l) => l.includes("-->"));
    if (timeIdx < 0) continue;
    const timing = lines[timeIdx].replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, "$1.$2").replace(/(\d{2}:\d{2}),(\d{3})/g, "00:$1.$2");
    const payload = lines.slice(timeIdx + 1).map((line) => line.replace(/<font[^>]*>/gi, "").replace(/<\/font>/gi, ""));
    const joined = payload.join(" ");
    // Drop service promo cues some uploads carry as an hours-long first cue.
    if (/opensubtitles\.org vip|osdb\.link/i.test(joined)) continue;
    const secs = (t) => {
      const m = String(t).trim().match(/(?:(\d+):)?(\d{2}):(\d{2})(?:[.,](\d{1,3}))?/);
      if (!m) return 0;
      return (Number(m[1] || 0) * 3600) + (Number(m[2]) * 60) + Number(m[3]) + (m[4] ? Number(m[4]) / 1000 : 0);
    };
    const [a, b] = timing.split("-->").map((s) => s.trim().split(/\s+/)[0]);
    if (b && secs(b) - secs(a) > 300) continue;
    out.push(timing.trim());
    for (const line of payload) out.push(line);
    out.push("");
  }
  return out.join("\n");
}
function hasAccountCreds() {
  return !!(config.integrations.openSubtitlesUsername && config.integrations.openSubtitlesPassword);
}
function hasApiKey() { return !!config.integrations.openSubtitlesApiKey; }
async function legacyDownloadText(subId) {
  const res = await call("DownloadSubtitles", [[subId]]);
  const data = Array.isArray(res && res.data) ? res.data[0] : null;
  if (!data || !data.data) throw new Error("subtitle not found");
  let buf = Buffer.from(String(data.data), "base64");
  try { buf = zlib.gunzipSync(buf); } catch (_) {}
  return buf.toString("utf8");
}
function looksLikePromo(text) {
  // Anonymous XML-RPC downloads are replaced with a promo file.
  return /opensubtitles\.org vip|osdb\.link/i.test(String(text || "").slice(0, 6000));
}
async function getSubtitleVtt(id) {
  const raw = String(id || "").trim();
  const colon = raw.indexOf(":");
  const provider = colon >= 0 ? raw.slice(0, colon) : "legacy";
  const subId = colon >= 0 ? raw.slice(colon + 1) : raw;
  if (provider === "cat") {
    if (!/^\/subs\/\d+\/[^]+\.srt$/i.test(subId)) throw new Error("invalid subtitle id");
  } else if (provider === "subdl") {
    if (!/^[A-Za-z0-9_-]+$/.test(subId)) throw new Error("invalid subtitle id");
  } else if (provider === "pod") {
    if (!/^\d+$/.test(subId)) throw new Error("invalid subtitle id");
  } else if (!/^\d+$/.test(subId)) {
    throw new Error("invalid subtitle id");
  }
  const hit = vttCache.get(raw);
  if (hit && Date.now() - hit.at < 3600000) return hit.vtt;
  let text;
  if (provider === "rest") {
    try {
      text = await restDownloadText(subId);
    } catch (e) {
      // The API-key REST path is the backup. If its login/download fails,
      // fall back to the primary username/password XML-RPC download for
      // the same file id.
      if (!hasAccountCreds()) throw e;
      text = await legacyDownloadText(subId);
    }
  } else if (provider === "cat") {
    text = await subtitleCatDownloadText(subId);
  } else if (provider === "subdl") {
    text = await subdlDownloadText(subId);
  } else if (provider === "pod") {
    text = await podnapisiDownloadText(subId);
  } else {
    try {
      text = await legacyDownloadText(subId);
    } catch (e) {
      if (!(hasApiKey() && hasAccountCreds())) throw e;
      text = await restDownloadText(subId);
    }
    // Promo replacement means the account login did not take effect;
    // retry once through the REST backup before giving up.
    if (hasApiKey() && hasAccountCreds() && looksLikePromo(text)) {
      try {
        const alt = await restDownloadText(subId);
        if (alt && !looksLikePromo(alt)) text = alt;
      } catch (_) {}
    }
  }
  const vtt = srtToVtt(text);
  if (!/^.*-->.*$/m.test(vtt)) throw new Error("subtitle unavailable");
  vttCache.set(raw, { at: Date.now(), vtt });
  if (vttCache.size > 100) vttCache.delete(vttCache.keys().next().value);
  return vtt;
}
export default { searchSubtitles, getSubtitleVtt, srtToVtt, subtitleCatSearch };