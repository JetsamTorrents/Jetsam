/* SPDX-License-Identifier: GPL-3.0-or-later */

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { safeFetchHttp } from "../utils/networkSafety.js";

function sha256(value) {
  return crypto.createHash("sha256").update(String(value)).digest("hex");
}

export default function registerCatalogRoutes(app, context) {
  const {
    IMG_DIR,
    buildHomeGenreRows,
    catalog,
    config,
    db,
    filterKidsItems,
    filterKidsRows,
    isKidsSafePublicId,
    kidsModeAllowsPublicId,
    kidsModeEnabled,
    kidsModeGuard,
    normalizeAgeRating,
    normalizeHomeGenre,
    normalizeRating,
    publicItem,
    publicItems,
    reactionTotals,
    recommendIds,
    resolvePublicItemKey,
  } = context;
  function seoEscape(value) {
    return String(value ?? "").replace(/[&<>"']/g, function (char) {
      return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char];
    });
  }
  
  function seoDocument(options) {
    const safeLd = JSON.stringify(options.jsonLd || {}).replace(/</g, "\\u003c");
    const imageMeta = options.image
      ? '<meta property="og:image" content="' + seoEscape(options.image) + '">' +
        '<meta name="twitter:image" content="' + seoEscape(options.image) + '">'
      : "";
    const html = '<!doctype html><html lang="en"><head>' +
      '<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
      '<meta name="robots" content="' + seoEscape(options.robots || "index,follow") + '">' +
      '<title>' + seoEscape(options.title) + '</title>' +
      '<meta name="description" content="' + seoEscape(options.description) + '">' +
      '<link rel="canonical" href="' + seoEscape(options.canonical) + '">' +
      '<meta property="og:type" content="' + seoEscape(options.type || "website") + '">' +
      '<meta property="og:title" content="' + seoEscape(options.title) + '">' +
      '<meta property="og:description" content="' + seoEscape(options.description) + '">' +
      '<meta property="og:url" content="' + seoEscape(options.canonical) + '">' +
      imageMeta +
      '<meta name="twitter:card" content="' + (options.image ? "summary_large_image" : "summary") + '">' +
      '<meta name="twitter:title" content="' + seoEscape(options.title) + '">' +
      '<meta name="twitter:description" content="' + seoEscape(options.description) + '">' +
      '<script type="application/ld+json">' + safeLd + '</script>' +
      '<style>body{margin:0;background:#0b0c12;color:#f4f5f8;font:16px/1.65 system-ui,sans-serif}main{max-width:980px;margin:0 auto;padding:32px 20px}h1{font-size:clamp(2rem,5vw,3.2rem);line-height:1.12}h2{margin-top:2rem}a{color:#5dddf0}li{margin:.55rem 0}.meta{color:#aeb3c0}.poster{max-width:180px;border-radius:10px}</style>' +
      '</head><body><main>' + options.body +
      '<footer><p>Jetsam is a public torrent metadata index. Playback is assembled from peers on demand and is not permanently hosted.</p>' +
      '<nav><a href="/">Home</a> <a href="/browse/movie">Movies</a> <a href="/browse/tv">TV</a> <a href="/browse/anime">Anime</a> <a href="/terms">Terms</a> <a href="/privacy">Privacy</a> <a href="/dmca">DMCA</a> <a href="/llms.txt">LLM summary</a></nav>' +
      '</footer></main></body></html>';
    return html;
  }
  
  app.get("/api/seo-page/home", kidsModeGuard, async (req, res) => {
    try {
      const home = await catalog.getHome(db);
      const sections = [
        { kind: "movie", title: "Movies", items: filterKidsItems(home.movies, req) },
        { kind: "tv", title: "TV shows", items: filterKidsItems(home.tv, req) },
        { kind: "anime", title: "Anime", items: filterKidsItems(home.anime, req) },
      ];
      const listElements = [];
      const htmlSections = sections.map(function (section) {
        const items = section.items.filter(function (item) { return item.publicId; }).slice(0, 40);
        const links = items.map(function (item) {
          const path = item.kind === "movie" ? "watch" : "show";
          const href = "/" + path + "/" + encodeURIComponent(item.publicId);
          const year = item.year ? " (" + seoEscape(item.year) + ")" : "";
          const overview = item.overview ? "<p>" + seoEscape(String(item.overview).slice(0, 360)) + "</p>" : "";
          listElements.push({
            "@type": "ListItem",
            position: listElements.length + 1,
            name: String(item.title || ""),
            url: "https://jetsam.of.to" + href,
          });
          return '<li><a href="' + seoEscape(href) + '">' + seoEscape(item.title) + year + '</a>' + overview + '</li>';
        }).join("");
        return '<section><h2>' + section.title + '</h2>' + (links ? "<ul>" + links + "</ul>" : "<p>Catalogue refreshing.</p>") + "</section>";
      }).join("");
      const body = '<header><h1>Jetsam: Movies, TV and Anime Index</h1>' +
        '<p>Browse a searchable index of movies, television series and anime with metadata, episode guides and on-demand peer-assembled playback.</p></header>' +
        '<nav><a href="/browse/movie">Browse movies</a> <a href="/browse/tv">Browse TV</a> <a href="/browse/anime">Browse anime</a></nav>' +
        htmlSections;
      const document = seoDocument({
        title: "Jetsam: Movies, TV and Anime Index",
        description: "Browse movies, TV shows and anime with metadata, episode guides and on-demand playback assembled from public peers.",
        canonical: "https://jetsam.of.to/",
        body,
        robots: home.warming ? "noindex,follow" : "index,follow",
        jsonLd: [
          { "@context": "https://schema.org", "@type": "WebSite", name: "Jetsam", url: "https://jetsam.of.to/" },
          { "@context": "https://schema.org", "@type": "ItemList", itemListElement: listElements },
        ],
      });
      res.setHeader("Cache-Control", "public, max-age=60, s-maxage=180, stale-while-revalidate=600");
      if (home.warming) res.setHeader("Retry-After", "5");
      res.status(home.warming ? 503 : 200).type("html").send(document);
    } catch (error) {
      const document = seoDocument({
        title: "Jetsam catalogue is refreshing",
        description: "The Jetsam catalogue is temporarily refreshing. Please retry shortly.",
        canonical: "https://jetsam.of.to/",
        body: '<h1>Jetsam catalogue is refreshing</h1><p>The catalogue is temporarily unavailable. Please retry shortly.</p><p><a href="/">Retry Jetsam</a></p>',
        robots: "noindex,follow",
      });
      res.setHeader("Retry-After", "5");
      res.status(503).type("html").send(document);
    }
  });
  
  app.get("/api/seo-page/item/:publicId", kidsModeGuard, async (req, res) => {
    const publicId = String(req.params.publicId || "").trim();
    if (!/^[A-Za-z0-9_-]{16,80}$/.test(publicId)) {
      return res.status(400).type("text/plain").send("Invalid item identifier.");
    }
    try {
      const item = await catalog.getItemByPublicId(db, publicId);
      if (!item || (req.kidsModeEnabled && !(await isKidsSafePublicId(publicId)))) {
        const missing = seoDocument({
          title: "Title not found · Jetsam",
          description: "This title is not present in the current Jetsam catalogue.",
          canonical: "https://jetsam.of.to/",
          body: '<h1>Title not found</h1><p>This title is not present in the current Jetsam catalogue.</p><p><a href="/">Browse Jetsam</a></p>',
          robots: "noindex,follow",
        });
        return res.status(404).type("html").send(missing);
      }
      const pub = publicItem(item, false);
      const path = pub.kind === "movie" ? "watch" : "show";
      const canonical = "https://jetsam.of.to/" + path + "/" + encodeURIComponent(publicId);
      const title = String(pub.title || "Title") + (pub.year ? " (" + pub.year + ")" : "") + " · Jetsam";
      const description = String(pub.overview || "Browse details, episode information and playback sources for " + pub.title + " on Jetsam.").slice(0, 300);
      const image = pub.poster ? "https://jetsam.of.to" + pub.poster + (req.kidsModeEnabled ? "&kids=1" : "") : "";
      const metadata = [pub.year, pub.kind ? pub.kind.toUpperCase() : "", ...(pub.genres || [])].filter(Boolean).map(seoEscape).join(" · ");
      const episodes = (pub.episodeList || []).slice(0, 100).map(function (episode) {
        return "<li>" + seoEscape(episode.label || episode.title || "Episode") + ": " + seoEscape(episode.title || "") + "</li>";
      }).join("");
      const body = '<article><h1>' + seoEscape(pub.title) + '</h1><p class="meta">' + metadata + '</p>' +
        (image ? '<p><img class="poster" src="' + seoEscape(image) + '" alt="' + seoEscape(pub.title) + ' poster"></p>' : "") +
        '<p>' + seoEscape(description) + '</p>' +
        (episodes ? '<h2>Episodes</h2><ul>' + episodes + '</ul>' : "") +
        '<p><a href="' + seoEscape("/" + path + "/" + encodeURIComponent(publicId)) + '">Open ' + seoEscape(pub.title) + ' on Jetsam</a></p></article>';
      const document = seoDocument({
        title,
        description,
        canonical,
        image,
        body,
        type: pub.kind === "movie" ? "video.movie" : "video.tv_show",
        jsonLd: {
          "@context": "https://schema.org",
          "@type": pub.kind === "movie" ? "Movie" : "TVSeries",
          name: pub.title,
          description: pub.overview || undefined,
          image: image || undefined,
          url: canonical,
          genre: pub.genres && pub.genres.length ? pub.genres : undefined,
          datePublished: pub.year ? String(pub.year) : undefined,
        },
      });
      res.setHeader("Cache-Control", "public, max-age=300, s-maxage=600, stale-while-revalidate=3600");
      res.type("html").send(document);
    } catch (error) {
      res.status(503).setHeader("Retry-After", "5");
      res.type("text/plain").send("Catalogue temporarily unavailable.");
    }
  });
  
  app.get("/api/seo/sitemap", kidsModeGuard, async (req, res) => {
    try {
      const rows = await db.prepare(
        "SELECT DISTINCT public_id, kind, updated_at, meta FROM catalog_cache WHERE public_id IS NOT NULL AND public_id<>'' ORDER BY updated_at DESC LIMIT 5000",
      ).all();
      const filteredRows = await filterKidsRows(rows, req, "public_id");
      const seen = new Set();
      const entries = [];
      for (const row of filteredRows) {
        const id = String(row.public_id || "");
        if (!/^[A-Za-z0-9_-]{16,80}$/.test(id) || seen.has(id)) continue;
        seen.add(id);
        const path = row.kind === "movie" ? "watch" : "show";
        const loc = "https://jetsam.of.to/" + path + "/" + encodeURIComponent(id);
        const updated = Number(row.updated_at);
        const lastmod = Number.isFinite(updated) && updated > 0
          ? "<lastmod>" + new Date(updated).toISOString() + "</lastmod>" : "";
        entries.push("<url><loc>" + seoEscape(loc) + "</loc>" + lastmod + "</url>");
      }
      const xml = '<?xml version="1.0" encoding="UTF-8"?>' +
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
        '<url><loc>https://jetsam.of.to/</loc></url>' + entries.join("") + "</urlset>";
      res.setHeader("Cache-Control", "public, max-age=300, s-maxage=900");
      res.type("application/xml").send(xml);
    } catch (error) {
      res.status(503).type("text/plain").send("Sitemap temporarily unavailable.");
    }
  });
  
  app.get("/api/catalog/home", kidsModeGuard, async (req, res) => {
    const deadline = setTimeout(() => {
      if (res.headersSent) return;
      res.setHeader("Retry-After", "5");
      res.status(503).json({
        error: "catalog warming",
        warming: true,
        movies: [],
        genreRows: [],
        tv: [],
        anime: [],
        generatedAt: Date.now(),
      });
    }, 8000);
  
    const homeApiStarted = Date.now();
    try {
      const home = await catalog.getHome(db);
      const homeDataReady = Date.now();
      if (res.headersSent) return;
      // Deliberately do not forward upstream error strings: they can contain
      // internal/blocked host names. The client only needs the three rails.
      const movies = filterKidsItems(home.movies, req);
      const genreMovies = filterKidsItems(home.genreMovies || home.movies, req);
      const tv = filterKidsItems(home.tv, req);
      const anime = filterKidsItems(home.anime, req);
      const payload = {
        // Home only needs a small trending strip plus bounded genre shelves.
        // Full results stay available through the paginated browse endpoint.
        movies: publicItems((movies || []).slice(0, 20)),
        genreRows: buildHomeGenreRows(genreMovies, movies).map((row) => ({ title: row.title, genre: row.genre, more: row.more, items: publicItems(row.items) })),
        tv: publicItems((tv || []).slice(0, 20)),
        anime: publicItems((anime || []).slice(0, 20)),
        generatedAt: home.generatedAt,
        warming: !!home.warming,
        stale: !!home.stale,
      };
      const homePayloadReady = Date.now();
      res.once("finish", () => console.info(`[HomeAPI] getHome=${homeDataReady-homeApiStarted}ms map=${homePayloadReady-homeDataReady}ms finish=${Date.now()-homeApiStarted}ms bytes=${Buffer.byteLength(JSON.stringify(payload))} movies=${payload.movies.length} tv=${payload.tv.length} anime=${payload.anime.length}`));
      res.once("close", () => { if (!res.writableFinished) console.warn(`[HomeAPI] client closed after ${Date.now()-homeApiStarted}ms`); });
      res.json(payload);
      // Poster warming spawns multiple FFmpeg WebP encoders. It must never run
      // on the critical path of the public catalogue API. Keep it opt-in until
      // a bounded background worker is implemented.
      if (process.env.JETSAM_HOME_IMAGE_WARMING === "true") {
        setTimeout(() => { void warmHomeImages(home); }, 15000).unref();
      }
    } catch (e) {
      if (!res.headersSent) {
        res.status(503).json({
          error: "catalog unavailable",
          warming: true,
          movies: [],
          tv: [],
          anime: [],
          generatedAt: Date.now(),
        });
      }
    } finally {
      clearTimeout(deadline);
    }
  });
  // Browse-all pages behind Home's "View all" links: one upstream page per call.
  app.get("/api/catalog/browse", kidsModeGuard, async (req, res) => {
    const kindRaw = String(req.query.kind || "").toLowerCase();
    const kind = kindRaw === "movies" || kindRaw === "movie" ? "movie" : kindRaw === "tv" ? "tv" : kindRaw === "anime" ? "anime" : "";
    if (!kind) return res.status(400).json({ error: "kind movie|tv|anime required" });
    try {
      const filters = {
        genre: String(req.query.genre || "").slice(0, 40),
        decade: req.query.decade,
        minRating: req.query.rating,
        sort: String(req.query.sort || "updated"),
      };
      const r = await catalog.browseCatalog(db, kind, req.query.page, req.query.limit, filters);
      const items = filterKidsItems(r.items, req);
      res.json({ kind: r.kind, page: r.page, hasMore: r.hasMore, items: publicItems(items) });
    } catch (e) {
      res.status(502).json({ error: "catalog unavailable", items: [], hasMore: false });
    }
  });
  app.get("/api/search", kidsModeGuard, async (req, res) => {
    const q = String(req.query.q || "").trim();
    const kind = String(req.query.kind || "all").toLowerCase();
    if (!q) return res.status(400).json({ error: "q required" });
    try {
      const found = await catalog.searchAll(db, q, kind);
      res.json({ q, kind, movie: publicItems(filterKidsItems(found.movie, req)), tv: publicItems(filterKidsItems(found.tv, req)), anime: publicItems(filterKidsItems(found.anime, req)) });
    } catch (e) { res.status(502).json({ error: "search unavailable" }); }
  });
  // Legacy-bookmark redirect helper: accepts an old internal key in the JSON
  // body (never in the URL) and returns only the opaque public ID.
  app.post("/api/item/resolve", kidsModeGuard, async (req, res) => {
    const publicId = await catalog.resolveKeyToPublicId(db, (req.body || {}).key || (req.body || {}).itemKey || "");
    if (!publicId || !(await kidsModeAllowsPublicId(req, publicId))) return res.status(404).json({ error: "Title not found" });
    res.json({ publicId });
  });
  app.get("/api/seo/:publicId", kidsModeGuard, async (req, res) => {
    const publicId = String(req.params.publicId || "").trim();
    if (!/^[A-Za-z0-9_-]{16,80}$/.test(publicId)) return res.status(400).json({ error: "invalid item id" });
    try {
      const item = await catalog.getItemByPublicId(db, publicId);
      if (!item || (req.kidsModeEnabled && !isKidsSafeItem(item, normalizeAgeRating))) return res.status(404).json({ error: "Title not found" });
      const pub = publicItem(item, false);
      const base = "https://jetsam.of.to";
      const url = `${base}/watch/${encodeURIComponent(publicId)}`;
      const ld = {
        "@context": "https://schema.org",
        "@type": pub.kind === "anime" ? "TVSeries" : pub.kind === "tv" ? "TVSeries" : "Movie",
        name: pub.title,
        description: pub.overview || undefined,
        image: pub.poster ? `${base}${pub.poster}` : undefined,
        url,
        genre: pub.genres && pub.genres.length ? pub.genres : undefined,
        datePublished: pub.year ? String(pub.year) : undefined,
        aggregateRating: pub.rating ? { "@type": "AggregateRating", ratingValue: pub.rating, reviewCount: 1 } : undefined,
        numberOfEpisodes: pub.episodeList && pub.episodeList.length ? pub.episodeList.length : undefined,
      };
      res.json({ item: pub, jsonLd: ld, canonical: url, llms: `${base}/llms.txt`, llmsFull: `${base}/llms-full.txt` });
    } catch (e) { res.status(502).json({ error: "catalog unavailable" }); }
  });
  app.get("/api/item/:publicId", kidsModeGuard, async (req, res) => {
    const publicId = String(req.params.publicId || "").trim();
    if (!/^[A-Za-z0-9_-]{16,80}$/.test(publicId)) return res.status(400).json({ error: "invalid item id" });
    try {
      const item = await catalog.getItemByPublicId(db, publicId, Math.floor(Number(req.query.ep) || 0) || undefined);
      if (!item || (req.kidsModeEnabled && !isKidsSafeItem(item, normalizeAgeRating))) return res.status(404).json({ error: "Title not found" });
      let out = item;
      // Grouped anime: merge sibling season entries into one detail page,
      // with episodes tagged by their season (Season 1 / Season 2 parts).
      if (item.kind === "anime" && catalog.withAnimeSiblings) {
        try {
          const merged = await catalog.withAnimeSiblings(db, item);
          if (merged) out = { ...item, episodeList: merged.episodeList, seasonsCount: merged.seasonsCount, episodes: merged.episodeList.length };
        } catch (_) {}
      }
      res.json({ item: publicItem(out) });
    } catch (e) { res.status(502).json({ error: "catalog unavailable" }); }
  });
  
  // Image proxy with a persistent compressed disk cache: upstream artwork is
  // fetched once, resized + WebP-compressed with ffmpeg into the configured image cache directory
  // (one .bin file per image), and served from there forever after. The old
  // in-memory cache lost everything on restart and served full-size originals.
  const IMAGE_MAX_AGE = 86400;
  const IMAGE_MAX_BYTES = 8 * 1024 * 1024;
  const IMAGE_MAX_IN_FLIGHT = 16;
  const imageInFlight = new Map();
  let imageMissCount = 0;
  try { fs.mkdirSync(IMG_DIR, { recursive: true }); } catch (_) {}
  function compressImage(buf, imageKind) {
    return new Promise((resolve) => {
      try {

        const width = imageKind === "backdrop" ? 1280 : imageKind === "banner" ? 960 : imageKind === "logo" ? 800 : 500;
        const child = spawn(config.paths.ffmpeg, [
          "-hide_banner", "-loglevel", "error", "-i", "pipe:0",
          "-vf", `scale=min(${width}\\,iw):-2`,
          "-c:v", "libwebp", "-quality", "72", "-f", "webp", "pipe:1",
        ], { stdio: ["pipe", "pipe", "ignore"] });
        const chunks = [];
        let done = false;
        const finish = (v) => { if (!done) { done = true; resolve(v); } };
        const timer = setTimeout(() => { try { child.kill("SIGKILL"); } catch (_) {} finish(null); }, 8000);
        child.stdout.on("data", (c) => chunks.push(c));
        child.on("error", () => { clearTimeout(timer); finish(null); });
        child.on("close", (code) => {
          clearTimeout(timer);
          if (code !== 0) return finish(null);
          const out = Buffer.concat(chunks);
          finish(out.length ? out : null);
        });
        child.stdin.on("error", () => {});
        child.stdin.end(buf);
      } catch (_) { resolve(null); }
    });
  }
  // JPEG variant of a cached WebP poster, for browsers too old for WebP
  // (IE-era, old console browsers). Transcoded once, then served from disk.
  function jpegVariant(key, webpBuf) {
    return new Promise((resolve) => {
      try {
        const cached = path.join(IMG_DIR, key + ".jpg");
        try { return resolve(fs.readFileSync(cached)); } catch (_) {}

        const child = spawn(config.paths.ffmpeg, [
          "-hide_banner", "-loglevel", "error", "-i", "pipe:0",
          "-frames:v", "1", "-c:v", "mjpeg", "-q:v", "3", "-f", "image2", "pipe:1",
        ], { stdio: ["pipe", "pipe", "ignore"] });
        const chunks = [];
        let done = false;
        const finish = (v) => { if (!done) { done = true; resolve(v); } };
        const timer = setTimeout(() => { try { child.kill("SIGKILL"); } catch (_) {} finish(null); }, 8000);
        child.stdout.on("data", (c) => chunks.push(c));
        child.on("error", () => { clearTimeout(timer); finish(null); });
        child.on("close", (code) => {
          clearTimeout(timer);
          if (code !== 0) return finish(null);
          const out = Buffer.concat(chunks);
          if (!out.length) return finish(null);
          try {
            const tmp = cached + ".tmp-" + process.pid;
            fs.writeFileSync(tmp, out);
            fs.renameSync(tmp, cached);
          } catch (_) {}
          finish(out);
        });
        child.stdin.on("error", () => {});
        child.stdin.end(webpBuf);
      } catch (_) { resolve(null); }
    });
  }
  function pruneImageCache() {
    try {
      const files = fs.readdirSync(IMG_DIR).filter((f) => f.endsWith(".bin") || f.endsWith(".ct"));
      if (files.length < 3000) return;
      const withTimes = files
        .map((f) => { try { return { f, m: fs.statSync(path.join(IMG_DIR, f)).mtimeMs }; } catch (_) { return null; } })
        .filter(Boolean)
        .sort((a, b) => a.m - b.m)
        .slice(0, 500);
      for (const { f } of withTimes) { try { fs.unlinkSync(path.join(IMG_DIR, f)); } catch (_) {} }
    } catch (_) {}
  }
  async function imageFromDisk(key, isBackdrop) {
    const binPath = path.join(IMG_DIR, key + ".bin");
    const ctPath = path.join(IMG_DIR, key + ".ct");
    try {
      const buf = fs.readFileSync(binPath);
      let ct = "image/webp";
      try { ct = fs.readFileSync(ctPath, "utf8").trim() || ct; } catch (_) {}
      if (!ct.toLowerCase().startsWith("image/")) {
        try { fs.unlinkSync(binPath); } catch (_) {}
        try { fs.unlinkSync(ctPath); } catch (_) {}
        return null;
      }
      return { buf, ct };
    } catch (_) { return null; }
  }
  async function fetchAndStoreImage(key, url, imageKind) {
    const r = await safeFetchHttp(url, {
      headers: { "User-Agent": "Jetsam/1.0", Accept: "image/*" },
      timeoutMs: 15000,
    });
    if (!r.statusCode || r.statusCode < 200 || r.statusCode >= 300) throw new Error("upstream " + r.statusCode);
    const upType = String(r.headers["content-type"] || "").split(";")[0].trim().toLowerCase();
    if (!upType.startsWith("image/")) throw new Error("upstream did not return an image");
    const chunks = [];
    let received = 0;
    const buf = await new Promise((resolve, reject) => {
      r.on("data", (chunk) => {
        received += chunk.length;
        if (received > IMAGE_MAX_BYTES) {
          r.destroy();
          reject(new Error("image too large"));
          return;
        }
        chunks.push(chunk);
      });
      r.on("end", () => resolve(Buffer.concat(chunks)));
      r.on("error", reject);
    });
    if (buf.byteLength > IMAGE_MAX_BYTES) throw new Error("image too large");
    const compressed = await compressImage(buf, imageKind);
    const finalBuf = compressed || buf;
    const finalType = compressed ? "image/webp" : upType;
    try {
      const tmp = path.join(IMG_DIR, key + ".tmp-" + process.pid);
      fs.writeFileSync(tmp, finalBuf);
      fs.renameSync(tmp, path.join(IMG_DIR, key + ".bin"));
      fs.writeFileSync(path.join(IMG_DIR, key + ".ct"), finalType);
    } catch (_) {}
    if (++imageMissCount % 100 === 0) pruneImageCache();
    return { buf: finalBuf, ct: finalType };
  }
  // Warm the disk cache for the home rails in the background so first paint
  // after a restart doesn't pay upstream fetch latency for every poster.
  let homeWarmInFlight = false;
  async function warmHomeImages(home) {
    if (homeWarmInFlight || !home) return;
    homeWarmInFlight = true;
    try {
      const picks = [
        ...(home.movies || []).slice(0, 48),
        ...(home.tv || []).slice(0, 36),
        ...(home.anime || []).slice(0, 48),
      ].filter((i) => i && i.publicId && i.poster);
      for (let i = 0; i < picks.length; i += 8) {
        await Promise.allSettled(picks.slice(i, i + 8).map(async (it) => {
          const key = sha256(`${it.publicId}:poster`);
          if (await imageFromDisk(key, false)) return;
          if (imageInFlight.has(key)) return;
          const p = fetchAndStoreImage(key, String(it.poster), "poster");
          imageInFlight.set(key, p);
          try { await p; } catch (_) {}
          finally { imageInFlight.delete(key); }
        }));
      }
    } catch (_) {}
    finally { homeWarmInFlight = false; }
  }
  app.get("/api/image", kidsModeGuard, async (req, res) => {
    const publicId = String(req.query.id || "").trim();
    const requestedType = String(req.query.type || "").trim().toLowerCase();
    const imageKind = ["backdrop", "logo", "banner"].includes(requestedType) ? requestedType : "poster";
    if (!/^[A-Za-z0-9_-]{16,80}$/.test(publicId)) return res.status(400).json({ error: "id required" });
    if ((req.kidsModeEnabled || String(req.query.kids || "") === "1") && !(await isKidsSafePublicId(publicId))) return res.status(404).end();
    if (String(req.query.kids || "") === "1") { res.setHeader("Cache-Control", "private, no-store"); res.setHeader("Vary", "Cookie"); }
    const key = sha256(`${publicId}:${imageKind}`);
    const wantJpg = String(req.query.format || "") === "jpg";
    const hit = await imageFromDisk(key, imageKind === "backdrop");
    if (hit) {
      if (wantJpg && hit.ct === "image/webp") {
        const jpg = await jpegVariant(key, hit.buf);
        if (jpg) {
          res.setHeader("Content-Type", "image/jpeg");
          res.setHeader("Cache-Control", `public, max-age=${IMAGE_MAX_AGE}`);
          res.setHeader("Content-Length", jpg.length);
          return res.send(jpg);
        }
      }
      res.setHeader("Content-Type", hit.ct);
      res.setHeader("Cache-Control", `public, max-age=${IMAGE_MAX_AGE}`);
      res.setHeader("Content-Length", hit.buf.length);
      return res.send(hit.buf);
    }
    let pending = imageInFlight.get(key);
    if (!pending) {
      if (imageInFlight.size >= IMAGE_MAX_IN_FLIGHT) return res.status(503).json({ error: "image service busy" });
      pending = (async () => {
        const row = await db.prepare("SELECT poster, meta FROM catalog_cache WHERE public_id=?").get(publicId);
        let url = imageKind === "poster" && row && row.poster ? String(row.poster) : "";
        if (imageKind !== "poster") {
          try {
            const meta = row && row.meta ? JSON.parse(row.meta) : {};
            const field = imageKind === "backdrop" ? "backdrop" : imageKind;
            if (meta[field]) url = String(meta[field]);
          } catch (_) {}
        }
        if (!url) throw new Error("no image for id");
        return fetchAndStoreImage(key, url, imageKind);
      })();
      imageInFlight.set(key, pending);
      pending.catch(() => {}).finally(() => imageInFlight.delete(key));
    }
    try {
      const { buf, ct } = await pending;
      if (wantJpg && ct === "image/webp") {
        const jpg = await jpegVariant(key, buf);
        if (jpg) {
          res.setHeader("Content-Type", "image/jpeg");
          res.setHeader("Cache-Control", `public, max-age=${IMAGE_MAX_AGE}`);
          res.setHeader("Content-Length", jpg.length);
          return res.send(jpg);
        }
      }
      res.setHeader("Content-Type", ct);
      res.setHeader("Cache-Control", `public, max-age=${IMAGE_MAX_AGE}`);
      res.setHeader("Content-Length", buf.length);
      res.send(buf);
    } catch (_) {
      res.status(404).json({ error: "image fetch failed" });
    }
  });
  
  
  
  
  
  
  
  
  
  
  // ---------------------------------------------------------------------------
  // Plan to watch (watchlist). Registered accounts only: the star on an anime
  // card/detail toggles a row here, and Home renders the list above Continue
  // watching. The title must exist in the catalogue so stale ids cannot pile up.
  
  
  
  
  // ---------------------------------------------------------------------------
  // Reactions (like / dislike) and taste-based recommendations
  
};