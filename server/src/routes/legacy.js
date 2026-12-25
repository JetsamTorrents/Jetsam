/* SPDX-License-Identifier: GPL-3.0-or-later */
"use strict";

module.exports = function registerLegacyRoutes(app, context) {
  const {
    catalog,
    config,
    db,
    isKidsSafeItem,
    kidsModeGuard,
    normalizeAgeRating,
    publicItem,
    streams,
  } = context;

  function httpBanner(req) {
    const secure = (req.headers["x-forwarded-proto"] || req.protocol || "http").startsWith("https");
    if (secure) return "";
    return `<div style="background:#b91c1c;color:#fff;padding:12px 16px;border-radius:8px;margin-bottom:18px;font-size:14px;line-height:1.5">
<strong>Unsecure connection.</strong> You are using HTTP, so anyone on your network may be able to see what you watch and your session can be tracked. Login and signup are disabled over HTTP. If your device supports it, use the secure version: <a href="${config.publicUrl}" style="color:#fff;text-decoration:underline">${config.publicUrl}</a></div>`;
  }

  function legacyEsc(s) {
    return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }
  function legacyPage(req, title, inner) {
    const css = [
      "body{font-family:Verdana,Arial,sans-serif;font-size:13px;background:#101014;color:#e8e8e8;margin:0;padding:0}",
      "a{color:#7dd3fc}",
      ".wrap{width:760px;margin:0 auto;padding:12px 10px 40px}",
      "table.hdr{width:100%;border-collapse:collapse;border-bottom:2px solid #ff2a6e;margin-bottom:14px}",
      "table.hdr td{padding:6px 4px;vertical-align:middle}",
      ".logo{font-size:22px;font-weight:bold;letter-spacing:3px;color:#fff;text-decoration:none}",
      ".nav a{margin-right:14px;font-weight:bold;text-decoration:none}",
      ".nav a.on{color:#ff2a6e;text-decoration:underline}",
      "input,button,select{font-size:14px;padding:5px 8px;background:#1c1c22;color:#eee;border:1px solid #555}",
      "button{cursor:pointer}",
      "h2{font-size:17px;border-bottom:1px solid #333;padding-bottom:5px;margin:26px 0 12px}",
      "table.grid{width:100%;border-collapse:collapse}",
      "table.grid td{width:25%;padding:8px 6px;vertical-align:top;text-align:center}",
      "table.grid .t{font-weight:bold}",
      "table.grid img{border:1px solid #333}",
      ".meta{color:#9a9aa5;font-size:11px}",
      "table.info{border-collapse:collapse;margin:10px 0 16px}",
      "table.info th{text-align:left;color:#9a9aa5;font-weight:bold;padding:3px 14px 3px 0;vertical-align:top}",
      "table.info td{padding:3px 0}",
      ".box{border:1px solid #333;background:#16161c;padding:12px;margin:14px 0}",
      "video{background:#000;border:1px solid #333}",
      "#legacy-player video{display:block}",
      "#legacy-controls{margin-top:8px}",
      "#lseek{width:280px;vertical-align:middle}",
      "#lstatus{color:#ffd24a;min-height:16px}",
      ".foot{margin-top:36px;border-top:1px solid #333;padding-top:10px;color:#9a9aa5;font-size:11px}",
      ".foot a{margin-right:16px}",
    ].join("\n");
    const q = legacyEsc(String(req.query.q || "").slice(0, 80));
    const kind = ["", "movie", "tv", "anime"].includes(String(req.query.kind || "")) ? String(req.query.kind || "") : "";
    const on = (k) => (kind === k && !q ? ' class="on"' : "");
    return `<!DOCTYPE html>
  <html lang="en"><head><meta charset="utf-8"><meta http-equiv="X-UA-Compatible" content="IE=edge"><meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${legacyEsc(title)} - Jetsam (text version)</title>
  <style>${css}</style>
  </head><body>
  <div class="wrap">
  <table class="hdr" role="presentation"><tr>
  <td><a class="logo" href="/legacy">JETSAM</a></td>
  <td class="nav"><a href="/legacy"${on("")}>All</a><a href="/legacy?kind=movie"${on("movie")}>Movies</a><a href="/legacy?kind=tv"${on("tv")}>TV Shows</a><a href="/legacy?kind=anime"${on("anime")}>Anime</a></td>
  <td align="right"><form method="get" action="/legacy"><input type="text" name="q" value="${q}" size="16" aria-label="Search title"><button type="submit">Search</button></form></td>
  </tr></table>
  ${httpBanner(req)}
  ${inner}
  <div class="foot"><a href="/legacy">Catalogue</a><a href="/">Modern site</a><a href="/terms">Terms</a><a href="/privacy">Privacy</a><a href="/dmca">DMCA</a><span>Text version for older browsers. No account needed to browse.</span></div>
  </div>
  </body></html>`;
  }
  function legacyGrid(title, rows, kidsMode = false) {
    if (!rows.length) return `<h2>${legacyEsc(title)}</h2><p>No titles found here yet.</p>`;
    let cells = "";
    rows.forEach((r, i) => {
      let meta = {};
      try { meta = JSON.parse(r.meta || "{}"); } catch (_) {}
      const rating = r.rating != null ? ` &middot; &#9733; ${Number(r.rating) <= 1 ? (Number(r.rating) * 10).toFixed(1) : Number(r.rating).toFixed(1)}` : "";
      const age = meta.ageRating ? ` &middot; ${legacyEsc(meta.ageRating)}` : "";
      const year = r.year ? ` (${legacyEsc(r.year)})` : "";
      const poster = r.poster && r.public_id
        ? `<a href="/legacy/watch/${encodeURIComponent(r.public_id)}"><img src="/api/image?id=${encodeURIComponent(r.public_id)}&amp;format=jpg${kidsMode ? "&amp;kids=1" : ""}" width="90" height="135" alt=""></a><br>`
        : "";
      cells += `<td>${poster}<a class="t" href="/legacy/watch/${encodeURIComponent(r.public_id)}">${legacyEsc(r.title)}</a><br><span class="meta">${legacyEsc(year.replace(/[()]/g, ""))}${rating}${age}</span></td>`;
      if (i % 4 === 3) cells += "</tr><tr>";
    });
    return `<h2>${legacyEsc(title)}</h2><table class="grid" role="presentation"><tr>${cells}</tr></table>`;
  }
  app.get("/legacy", kidsModeGuard, async (req, res) => {
    const esc = legacyEsc;
    const q = String(req.query.q || "").trim().slice(0, 80);
    const kind = ["movie", "tv", "anime"].includes(String(req.query.kind || "")) ? String(req.query.kind) : "";
    const page = Math.min(50, Math.max(1, parseInt(req.query.page || "1", 10) || 1));
    const cols = "title,year,rating,poster,public_id,meta";
    let inner = "";
    try {
      if (q) {
        const like = `%${q.replace(/[%_]/g, "")}%`;
        const rows = await db.prepare(`SELECT ${cols} FROM catalog_cache WHERE public_id IS NOT NULL AND title LIKE ? ORDER BY updated_at DESC LIMIT 40`).all(like);
        inner = `<h1>Results for &quot;${esc(q)}&quot;</h1><p>Text version of the catalogue for older browsers. Pick a title to watch.</p>` + legacyGrid("Titles", await filterKidsRows(rows, req, "public_id"), req.kidsModeEnabled);
      } else if (kind) {
        const names = { movie: "Movies", tv: "TV Shows", anime: "Anime" };
        const where = kind === "tv" ? "kind='tv' AND source='show'" : `kind='${kind}'`;
        const rows = await db.prepare(`SELECT ${cols} FROM catalog_cache WHERE ${where} AND public_id IS NOT NULL ORDER BY updated_at DESC LIMIT 25 OFFSET ?`).all((page - 1) * 24);
        const hasNext = rows.length > 24;
        const safeRows = await filterKidsRows(rows, req, "public_id");
        const shown = safeRows.slice(0, 24);
        let pager = "";
        if (page > 1) pager += `<a href="/legacy?kind=${kind}&amp;page=${page - 1}">&larr; Newer titles</a> `;
        if (hasNext) pager += `<a href="/legacy?kind=${kind}&amp;page=${page + 1}">Older titles &rarr;</a>`;
        inner = `<h1>${names[kind]}</h1>` + legacyGrid(names[kind], shown, req.kidsModeEnabled) + (pager ? `<p class="box">${pager}</p>` : "");
      } else {
        const movies = await db.prepare(`SELECT ${cols} FROM catalog_cache WHERE kind='movie' AND public_id IS NOT NULL ORDER BY updated_at DESC LIMIT 24`).all();
        const shows = await db.prepare(`SELECT ${cols} FROM catalog_cache WHERE kind='tv' AND source='show' AND public_id IS NOT NULL ORDER BY updated_at DESC LIMIT 24`).all();
        const anime = await db.prepare(`SELECT ${cols} FROM catalog_cache WHERE kind='anime' AND public_id IS NOT NULL ORDER BY updated_at DESC LIMIT 24`).all();
        inner = `<h1>Catalogue</h1><p>Text version of Jetsam for older browsers (IE, game console browsers, text browsers). Video plays inline where the browser supports it; otherwise the MP4 file link opens it in your usual player.</p>`
          + legacyGrid("Movies", await filterKidsRows(movies, req, "public_id"), req.kidsModeEnabled)
          + legacyGrid("TV Shows", await filterKidsRows(shows, req, "public_id"), req.kidsModeEnabled)
          + legacyGrid("Anime", await filterKidsRows(anime, req, "public_id"), req.kidsModeEnabled)
          + `<p><a href="/legacy?kind=movie">All movies &rarr;</a> &middot; <a href="/legacy?kind=tv">All TV shows &rarr;</a> &middot; <a href="/legacy?kind=anime">All anime &rarr;</a></p>`;
      }
    } catch (_) {
      inner = `<h1>Catalogue</h1><p>The catalogue could not be loaded right now. Please try again in a moment.</p>`;
    }
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.send(legacyPage(req, "Catalogue", inner));
  });
  // Legacy (IE-era) watch page: server-rendered HTML + native <video> fed by
  // a transcoded fragmented-MP4 stream, plus a direct MP4 link for browsers
  // with no HTML5 video at all. No app JS required. ?src=N picks the Nth
  // source (best seeds first) so a dead source can be skipped.
  app.get("/legacy/watch/:publicId", kidsModeGuard, async (req, res) => {
    const escH = legacyEsc;
    const publicId = String(req.params.publicId || "").trim();
    const page = (title, inner) => legacyPage(req, title, inner);
    const back = `<p><a href="/legacy">&larr; Back to catalogue</a></p>`;
    if (!/^[A-Za-z0-9_-]{16,80}$/.test(publicId)) {
      return res.status(400).send(page("Jetsam", `<h1>Jetsam</h1><p>Invalid title link.</p>${back}`));
    }
    let item = null;
    try { item = await catalog.getItemByPublicId(db, publicId); } catch (_) {}
    if (!item || (req.kidsModeEnabled && !isKidsSafeItem(item, normalizeAgeRating))) return res.status(404).send(page("Title not found", `<h1>Jetsam</h1><p>Title not found.</p>${back}`));
    const pub = publicItem(item, false);
    const magnets = [...(item.magnets || [])]
      .filter((m) => m && /^magnet:\?/i.test(String(m.magnet || "")))
      .sort((a, b) => (b.seeds || 0) - (a.seeds || 0));
    const srcIdx = Math.min(Math.max(0, parseInt(req.query.src || "0", 10) || 0), Math.max(0, magnets.length - 1));
    const magnet = magnets[srcIdx];
    const fmtRating = (r) => (r != null && Number(r) > 0 ? (Number(r) <= 1 ? (Number(r) * 10).toFixed(1) : Number(r).toFixed(1)) : "");
    const infoRows = [];
    if (pub.year) infoRows.push(["Year", escH(pub.year)]);
    const rating = fmtRating(pub.rating);
    if (rating) infoRows.push(["Rating", `&#9733; ${rating} / 10`]);
    if (pub.ageRating) infoRows.push(["Age rating", escH(pub.ageRating)]);
    if (Array.isArray(pub.genres) && pub.genres.length) infoRows.push(["Genre", escH(pub.genres.join(", "))]);
    const runtimeMin = Number(pub.runtime || pub.duration || 0);
    if (runtimeMin > 0) infoRows.push(["Runtime", `${runtimeMin} min`]);
    if (magnets.length > 1) infoRows.push(["Source", `${srcIdx + 1} of ${magnets.length} &middot; ordered by seeds`]);
    const infoTable = infoRows.length
      ? `<table class="info" role="presentation">${infoRows.map(([k, v]) => `<tr><th>${escH(k)}</th><td>${v}</td></tr>`).join("")}</table>`
      : "";
    const head = `<h1>${escH(pub.title)}</h1>${pub.overview ? `<p>${escH(pub.overview)}</p>` : ""}`;
    const posterCell = pub.poster ? `<img src="/api/image?id=${encodeURIComponent(publicId)}&amp;format=jpg${req.kidsModeEnabled ? "&amp;kids=1" : ""}" width="120" alt="">` : "";
    const lay = (right) => `<table role="presentation"><tr><td valign="top" style="padding-right:16px">${posterCell}</td><td valign="top">${right}</td></tr></table>`;
    if (!magnet || !magnet.magnet) {
      return res.send(page(pub.title, `${head}${lay(infoTable)}<p>No playable sources found for this title right now. Please try again later.</p>${back}`));
    }
    const start = Math.max(0, Math.floor(Number(req.query.start) || 0));
    const endSid = String(req.query.end || "");
    const endToken = String(req.query.endToken || "");
    if (endSid && endToken && (await streams.validateToken(db, endSid, endToken))) {
      await streams.destroyStream(db, endSid);
    }
    let created = null;
    try {
      created = await streams.createStream(db, {
        magnet: magnet.magnet,
        title: pub.title,
        userId: null,
        itemKey: publicId,
        startPosition: start,
        durationSec: runtimeMin * 60,
      });
    } catch (e) {
      return res.status(503).send(page(pub.title, `${head}${lay(`${infoTable}<p>Playback is busy right now (server full). <a href="/legacy/watch/${encodeURIComponent(publicId)}?src=${srcIdx}">Try again</a></p>`)}${back}`));
    }
    let st = null;
    for (let i = 0; i < 30; i++) {
      st = await streams.statusOf(db, created.id);
      if (!st || st.ready || st.status === "error") break;
      await new Promise((r) => setTimeout(r, 500));
    }
    const endForm = `<input type="hidden" name="end" value="${escH(created.id)}"><input type="hidden" name="endToken" value="${escH(created.token)}"><input type="hidden" name="src" value="${srcIdx}">`;
    const nextSrcUrl = `/legacy/watch/${encodeURIComponent(publicId)}?src=${(srcIdx + 1) % magnets.length}&amp;start=${start}&amp;end=${escH(created.id)}&amp;endToken=${escH(created.token)}`;
    // Failure wording only on the failure branch below; the playing view
    // gets the neutral sourceLine so it never claims a working source is
    // "not playing well".
    const otherSource = magnets.length > 1
      ? `<p>Source ${srcIdx + 1} of ${magnets.length} failed to play. <a href="${nextSrcUrl}">Try another source &rarr;</a></p>`
      : "";
    const sourceLine = magnets.length > 1
      ? `<p>Playing source ${srcIdx + 1} of ${magnets.length}. If this one is slow or stops, <a href="${nextSrcUrl}">try another source</a>.</p>`
      : "";
    if (st && st.status === "error") {
      return res.send(page(pub.title, `${head}${lay(`${infoTable}<p>This source failed to start.</p>${otherSource}<p><a href="/legacy/watch/${encodeURIComponent(publicId)}?src=${srcIdx}&amp;start=${start}">Retry this source</a></p>`)}${back}`));
    }
    const totalDur = Math.max(0, Math.floor(Number((st && st.duration) || runtimeMin * 60 || 0)));
    const segTime = streams.SEG_TIME;
    const startChunk = totalDur > 0
      ? Math.min(Math.floor(start / segTime), Math.ceil(totalDur / segTime) - 1)
      : Math.floor(start / segTime);
    const partName = (i) => `part-${String(i).padStart(5, "0")}.mp4`;
    const firstPartUrl = `/legacy-stream/${created.id}/${partName(startChunk)}?t=${encodeURIComponent(created.token)}`;
    const partLabel = totalDur > 0 ? `Part ${startChunk + 1} of ${Math.ceil(totalDur / segTime)}` : `Part ${startChunk + 1}`;
    const posterAttr = pub.poster ? ` poster="/api/image?id=${encodeURIComponent(publicId)}&amp;format=jpg${req.kidsModeEnabled ? "&amp;kids=1" : ""}"` : "";
    const inner = `${head}
  ${lay(infoTable)}
  <div id="legacy-player">
  <video id="lv1" controls preload="auto" width="640"${posterAttr} src="${firstPartUrl}">
  <p>Your browser could not play this video inline. Use the direct part link below.</p>
  </video>
  <video id="lv2" preload="auto" width="640" style="display:none"></video>
  <div class="box" id="legacy-controls">
  <button id="lplay" type="button">Play</button>
  <span id="ltime">0:00 / 0:00</span>
  <input id="lseek" type="range" min="0" max="${totalDur}" step="1" value="${start}" aria-label="Seek">
  <button id="lfs" type="button">Fullscreen</button>
  <label>Volume <input id="lvol" type="range" min="0" max="1" step="0.05" value="1"></label>
  </div>
  <p id="lstatus">Loading the first MP4 part...</p>
  </div>
  <p>Plays as short MP4 parts (about 6 seconds each) so older browsers without HLS can play it. <a href="${firstPartUrl}">Open ${partLabel.toLowerCase()} directly</a> (external player or download).</p>
  <script>
  (function () {
    var streamId = ${JSON.stringify(created.id)};
    var token = ${JSON.stringify(created.token)};
    var chunkTime = ${segTime};
    var totalDur = ${totalDur};
    var startSec = ${start};
    var lastChunk = totalDur > 0 ? Math.ceil(totalDur / chunkTime) - 1 : 0;
    var idx = Math.floor(startSec / chunkTime);
    if (idx > lastChunk) idx = lastChunk;
    if (idx < 0) idx = 0;
    var pendingOffset = startSec - idx * chunkTime;
    var active = document.getElementById("lv1");
    var standby = document.getElementById("lv2");
    var standbyIdx = -1;
    var seeking = false;
    var playBtn = document.getElementById("lplay");
    var seekEl = document.getElementById("lseek");
    var volEl = document.getElementById("lvol");
    var timeEl = document.getElementById("ltime");
    var statusEl = document.getElementById("lstatus");
    function partUrl(i) {
      var s = "" + i;
      while (s.length < 5) s = "0" + s;
      return "/legacy-stream/" + streamId + "/part-" + s + ".mp4?t=" + encodeURIComponent(token);
    }
    function fmt(sec) {
      sec = Math.max(0, Math.floor(sec || 0));
      var h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), x = sec % 60;
      if (x < 10) x = "0" + x;
      if (h > 0) { if (m < 10) m = "0" + m; return h + ":" + m + ":" + x; }
      return m + ":" + x;
    }
    function msg(t) { if (statusEl) statusEl.innerHTML = t; }
    function pos() { return idx * chunkTime + (active.currentTime || 0); }
    function updateTime() {
      var p = pos();
      if (timeEl) timeEl.innerHTML = fmt(p) + " / " + fmt(totalDur);
      if (seekEl && !seeking) seekEl.value = Math.floor(p);
    }
    function setLabel() { if (playBtn) playBtn.innerHTML = active.paused ? "Play" : "Pause"; }
    function applyVol(el) { try { el.volume = parseFloat(volEl.value); } catch (e) {} }
    function tryPlay(el) {
      try { var pr = el.play(); if (pr && pr.catch) pr.catch(function () {}); } catch (e) {}
    }
    function loadStandby() {
      if (totalDur <= 0 || idx >= lastChunk || standbyIdx === idx + 1) return;
      standbyIdx = idx + 1;
      standby.muted = true;
      standby.src = partUrl(standbyIdx);
      standby.load();
    }
    function swap() {
      if (standbyIdx !== idx + 1) return false;
      var old = active;
      active = standby;
      standby = old;
      idx = standbyIdx;
      standbyIdx = -1;
      active.muted = false;
      applyVol(active);
      active.style.display = "block";
      standby.style.display = "none";
      active.removeAttribute("controls");
      try { standby.pause(); } catch (e) {}
      if (active.currentTime > 0.05) { try { active.currentTime = 0; } catch (e) {} }
      tryPlay(active);
      loadStandby();
      updateTime();
      setLabel();
      return true;
    }
    function bind(el) {
      el.addEventListener("loadedmetadata", function () {
        if (el !== active) return;
        if (pendingOffset > 0) { try { el.currentTime = pendingOffset; } catch (e) {} pendingOffset = 0; }
        msg("Ready. Press Play.");
        updateTime();
        loadStandby();
      });
      el.addEventListener("canplay", function () {
        if (el === standby && standbyIdx === idx + 1 && active.ended) { swap(); return; }
        if (el === active) { updateTime(); loadStandby(); }
      });
      el.addEventListener("play", function () { if (el === active) { setLabel(); msg("Playing part " + (idx + 1) + " of " + (lastChunk + 1) + "."); } });
      el.addEventListener("pause", function () { if (el === active) setLabel(); });
      el.addEventListener("click", function () {
        if (el !== active) return;
        if (active.paused) tryPlay(active); else { try { active.pause(); } catch (e) {} }
        setLabel();
      });
      el.addEventListener("waiting", function () { if (el === active) msg("Buffering part " + (idx + 1) + "..."); });
      el.addEventListener("playing", function () { if (el === active) msg("Playing part " + (idx + 1) + " of " + (lastChunk + 1) + "."); });
      el.addEventListener("error", function () {
        if (el === standby) { standbyIdx = -1; return; }
        if (el !== active) return;
        msg("This MP4 part could not be loaded. Use the direct part link below, or try another source.");
      }, true);
      el.addEventListener("timeupdate", function () {
        if (el !== active) return;
        updateTime();
        var d = el.duration || chunkTime;
        if (idx < lastChunk && standbyIdx === idx + 1 && standby.readyState >= 2 && el.currentTime >= d - 0.35) swap();
      });
      el.addEventListener("ended", function () {
        if (el !== active) return;
        if (idx < lastChunk) {
          if (!swap()) { loadStandby(); msg("Loading next part..."); }
        } else { setLabel(); msg("Finished. Use Play from to watch again."); }
      });
    }
    function jumpTo(sec) {
      seeking = false;
      if (sec < 0) sec = 0;
      if (totalDur > 0 && sec > totalDur) sec = totalDur;
      var target = Math.floor(sec / chunkTime);
      if (target > lastChunk) target = lastChunk;
      var off = sec - target * chunkTime;
      if (target === idx) {
        try { active.currentTime = off; } catch (e) {}
        if (active.paused) tryPlay(active);
        updateTime();
        return;
      }
      idx = target;
      standbyIdx = -1;
      pendingOffset = off;
      try { standby.pause(); } catch (e) {}
      standby.removeAttribute("src");
      standby.load();
      active.src = partUrl(idx);
      active.load();
      tryPlay(active);
      loadStandby();
      msg("Loading part " + (idx + 1) + "...");
      updateTime();
    }
    bind(active);
    bind(standby);
    active.removeAttribute("controls");
    applyVol(active);
    playBtn.onclick = function () {
      if (active.paused) tryPlay(active); else { try { active.pause(); } catch (e) {} }
      setLabel();
    };
    seekEl.oninput = function () { seeking = true; if (timeEl) timeEl.innerHTML = fmt(parseFloat(seekEl.value) || 0) + " / " + fmt(totalDur); };
    seekEl.onchange = function () { jumpTo(parseFloat(seekEl.value) || 0); };
    volEl.onchange = function () { applyVol(active); applyVol(standby); };
    document.getElementById("lfs").onclick = function () {
      var wrap = document.getElementById("legacy-player");
      var fn = wrap.requestFullscreen || wrap.msRequestFullscreen || wrap.webkitRequestFullscreen;
      if (fn) { try { fn.call(wrap); } catch (e) { msg("Fullscreen is not available in this browser."); } }
      else msg("Fullscreen is not available in this browser.");
    };
    updateTime();
    setLabel();
  })();
  </script>
  <form method="get" action="/legacy/watch/${encodeURIComponent(publicId)}">
  ${endForm}
  <label>Play from (seconds) <input name="start" type="number" min="0" value="${start}"></label>
  <button type="submit">Restart from here</button>
  </form>
  ${sourceLine}
  <p><a href="/legacy">Back to catalogue</a> &middot; <a href="/watch/${encodeURIComponent(publicId)}">Modern player page</a></p>`;
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.send(page(pub.title, inner));
  });
  // Legacy MP4 parts: short standalone files (H.264 Baseline + AAC-LC,
  // faststart moov) served as ordinary files, so Express/sendFile answers
  // Range requests with 206 and IE9-11 can play them like any hosted MP4.
  // The chunk request waits while the part is cut from the source, exactly
  // like an HLS segment request does.
  async function serveLegacyChunk(req, res, idxRaw) {
    const token = String(req.query.t || req.headers["x-stream-token"] || "");
    const row = await streams.validateToken(db, req.params.id, token);
    if (!row) return res.status(403).send("invalid or expired stream token");
    if (await kidsModeEnabled(req) && (!row.item_key || !(await isKidsSafePublicId(row.item_key)))) {
      await streams.destroyStream(db, req.params.id);
      return res.status(403).send("stream unavailable in Kids Mode");
    }
    const idx = parseInt(String(idxRaw || ""), 10);
    try {
      const info = await streams.ensureLegacyChunk(db, req.params.id, idx);
      res.setHeader("Content-Type", "video/mp4");
      res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0");
      res.sendFile(info.path, (err) => {
        if (err && !res.headersSent) res.status(404).json({ error: "part not ready" });
      });
    } catch (e) {
      res.status(e.status || 503).json({ error: e.code === "STREAM_CANCELLED" ? "stream ended" : "part not ready" });
    }
  }
  app.get("/legacy-stream/:id/part-:idx.mp4", async (req, res) => await serveLegacyChunk(req, res, req.params.idx));
  // Back-compat: the old single-file URL now serves the requested part
  // (?chunk=N, or the part containing ?start=seconds).
  app.get("/legacy-stream/:id/movie.mp4", async (req, res) => {
    const start = Math.max(0, Number(req.query.start) || 0);
    const idx = req.query.chunk != null ? String(req.query.chunk) : String(Math.floor(start / streams.SEG_TIME));
    await serveLegacyChunk(req, res, idx);
  });
  
};
