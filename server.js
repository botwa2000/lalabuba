const http = require("http");
const fs = require("fs");
const path = require("path");
const { URL } = require("url");
const gallery = require("./lib/gallery");
const i18n = require("./lib/coloring-i18n");
const db = require("./lib/db");
const communityRouter = require("./api/community/router");
const authRouter      = require("./api/auth/router");
const { buildNav }    = require("./lib/lp-nav-component");
const { renderFeaturesPage }  = require("./lib/render-features-page");
const { renderFaqPage }       = require("./lib/render-faq-page");
const { renderCommunityPage } = require("./lib/render-community-page");
const docsAuth  = require("./lib/docs-auth");
const adminAuth = require("./lib/admin-auth");
const { renderAdminStatsPage } = require("./lib/render-admin-stats");
const usage = require("./lib/usage");
const storeImport = require("./lib/store-import");
const { renderDocsPage, renderLoginPage, renderOtpPage } = require("./lib/render-docs-page");
const { sendOtp } = require("./lib/email");

// Production + local server for Lalabuba on Hetzner (Docker Swarm).
//
// Single source of request logic: the route handlers in ./api/* are reused
// verbatim. We add a thin Express-like shim (req.body, res.status().json().send())
// on top of Node's raw http req/res and dispatch to them. Secrets arrive as env vars, injected by
// docker-entrypoint.sh from Docker Swarm secrets (never on disk / in the image).

// Load .env for LOCAL dev only (no extra packages). In the container all config
// comes from the environment (Swarm secrets), so a missing .env is expected.
try {
  const envText = fs.readFileSync(path.join(__dirname, ".env"), "utf8");
  for (const line of envText.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq < 1) continue;
    const key = trimmed.slice(0, eq).trim();
    const val = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, "");
    if (key && !(key in process.env)) process.env[key] = val;
  }
} catch { /* .env is optional */ }

const PORT = process.env.PORT || 3000;
const HOST = process.env.HOST || "127.0.0.1"; // container sets HOST=0.0.0.0
const PUBLIC_DIR = path.join(__dirname, "public");

const landing = require("./lib/landing");
const { DE_TOPIC_MAP, EN_TO_DE_SLUG, DE_TOPIC_NAMES, topicDisplayName, topicPageUrl, topicFromSlug, topicAlternates, topicsForLang, topicNavSection, topicNavCards, hubCards, fillTopicMarkers, seasonSections } = require("./lib/topic-nav");
const seasonalTopics = require("./lib/seasonal-topics");
const titleOverrides = require("./lib/title-overrides");
const challengePreview = require("./lib/challenge-preview");
const imageNames = require("./lib/image-names");
const leadPicture = require("./lib/lead-picture");
const seoClusters = require("./lib/seo-clusters");
const printables = require("./lib/printables");
const parentPackPages = require("./lib/parent-pack-pages");
const parentPackRoutes = require("./api/parent-pack");
const printFooter = require("./lib/print-footer"); // growth plan R7: QR + line on every printout

// Translations for gallery section injected into DE static pages
const DE_GALLERY_T = {
  colorThis:      'Ausmalen →',
  diffLabels:     { easy: 'Einfach 🌟', medium: 'Mittel 🌟🌟', hard: 'Schwer 🌟🌟🌟' },
  readyMadeTitle: (name) => `${name} Ausmalbilder zum Sofort-Ausmalen`,
  readyMadeSub:   (name, q) => `Gleich loslegen — oder <a href="/?s=1&q=${q}&d=easy">ein neues ${name} erstellen</a>.`,
  subjectLabel:   (subject) => gallery.deSubjectLabel(subject),
  altSuffix:      'Ausmalbild',
};

const MIME_TYPES = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
  ".webmanifest": "application/manifest+json",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".pdf": "application/pdf",
};

// Route handlers (reused as-is; require ../lib/* relative to ./api).
const generateHandler  = require("./api/generate-image.js");
const contactHandler   = require("./api/contact.js");
const trackHandler     = require("./api/t.js");
const feedbackHandler  = require("./api/feedback.js");
const healthDeepHandler = require("./api/health-deep.js");
const loadGuard = require("./lib/load-guard");

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(payload));
}

// Adapt a Node http response to the subset of the Express API the
// handlers use: res.status(code).json(obj) / .send(buf) / .end().
function enhanceRes(res) {
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (obj) => {
    if (!res.headersSent && !res.getHeader("Content-Type")) {
      res.setHeader("Content-Type", "application/json; charset=utf-8");
    }
    res.end(JSON.stringify(obj));
    return res;
  };
  res.send = (body) => { res.end(body); return res; };
  return res;
}

function readJsonBody(req, maxBytes = 1_000_000) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > maxBytes) reject(new Error("Request body too large."));
    });
    req.on("end", () => {
      try { resolve(body ? JSON.parse(body) : {}); }
      catch { reject(new Error("Invalid JSON body.")); }
    });
    req.on("error", reject);
  });
}

function serveStaticFile(req, res, pathname) {
  const requestedPath = pathname === "/" ? "/index.html" : pathname;
  const safePath = path.normalize(requestedPath).replace(/^(\.\.[/\\])+/, "");
  const absolutePath = path.join(PUBLIC_DIR, safePath);

  if (!absolutePath.startsWith(PUBLIC_DIR)) {
    sendJson(res, 403, { error: "Forbidden" });
    return;
  }

  // Candidates to try in order:
  // 1. exact path  2. path + .html  3. path/index.html
  const candidates = [
    absolutePath,
    path.extname(absolutePath) === "" ? absolutePath + ".html" : null,
    absolutePath + "/index.html",
  ].filter(Boolean);

  function tryNext(i) {
    if (i >= candidates.length) {
      sendJson(res, 404, { error: "Not found" });
      return;
    }
    const candidate = candidates[i];
    fs.readFile(candidate, (error, contents) => {
      if (error) {
        if (error.code === "ENOENT" || error.code === "EISDIR") {
          tryNext(i + 1);
          return;
        }
        sendJson(res, 500, { error: "Failed to read static file." });
        return;
      }
      const extension = path.extname(candidate);
      const noCache = [".js", ".css", ".html", ".webmanifest"].includes(extension);
      res.writeHead(200, {
        "Content-Type": MIME_TYPES[extension] || "application/octet-stream",
        ...(noCache ? { "Cache-Control": "no-store" } : {}),
      });
      // Static pages under /mockups are QA screenshots, not visits.
      res.end(extension === ".html" && !pathname.startsWith("/mockups/") ? withBeacon(contents.toString("utf8")) : contents);
    });
  }
  tryNext(0);
}

// Returns the names of any SET critical secret whose VALUE is malformed
// (stray whitespace, a literal "\n"/CR, or wrong fixed format). Only checks
// secrets that are present, so an intentionally-unset secret in dev is fine.
function malformedSecrets() {
  const bad = [];
  const hasJunk = (v) => v !== v.trim() || /[\r\n]/.test(v) || v.includes("\\n");
  const checks = {
    TURNSTILE_SECRET_KEY: (v) => /^0x[A-Za-z0-9_-]{20,}$/.test(v),
    CF_ACCOUNT_ID: (v) => /^[0-9a-f]{32}$/.test(v),
    HF_TOKEN: (v) => /^hf_[A-Za-z0-9]{20,}$/.test(v),
  };
  for (const [name, ok] of Object.entries(checks)) {
    const v = process.env[name];
    if (v == null || v === "") continue; // unset is allowed (dev)
    if (hasJunk(v) || !ok(v)) bad.push(name);
  }
  return bad;
}

// ── Gallery HTML helpers ─────────────────────────────────────────────────────

// One picture card. Picture + "Color this" open the picture on the canvas in one
// tap (library image, no generation); the label links to its own picture page.
// pageCtx = { basePath: '/en/coloring-pages/dinosaur/' } → label links to /…/<slug>/
//           { pageHref, label } → explicit label link/text (hub "ready to color" strip)
// A daily-page card: the day's word, or for a library stand-in (no approved
// daily picture yet, lib/gallery.js getDailyEntry) the stand-in's own subject.
function dailyCard(e, word, lang) {
  if (!e.fallback) return { ...e, subject: word };
  return { ...e, subject: gallery.subjectLabel(lang, e.subject) || e.subject };
}

function galleryCardHtml(entry, meta, t, pageCtx = {}) {
  const shown = pageCtx.label || (t?.subjectLabel ? t.subjectLabel(entry.subject) : entry.subject);
  const label = shown.charAt(0).toUpperCase() + shown.slice(1) + (!pageCtx.label && entry.variant ? ` · ${entry.variant}` : "");
  const diff  = entry.difficulty || "easy";
  const color = landing.colorHref(entry, diff);
  const page  = pageCtx.pageHref || ((entry.slug && pageCtx.basePath) ? `${pageCtx.basePath}${entry.slug}/` : null);
  const cta   = t?.colorThis || "Color this →";
  const L     = landing.esc(label);
  // Topic pages: descriptive picture URL (same as the image sitemap) and the first
  // row loaded at once, so Google sees full-size pictures for the page preview.
  const src   = pageCtx.src || entry.url;
  const load  = pageCtx.eager ? `loading="eager"${pageCtx.first ? ' fetchpriority="high"' : ""}` : 'loading="lazy"';
  return `<div class="gallery-card">
    <a href="${landing.esc(color)}" class="gallery-card-img" rel="nofollow" aria-label="${landing.esc(cta)} ${L}"><img src="${src}" alt="${L} ${t?.altSuffix || "coloring page"}" ${load} width="280" height="280"/></a>
    ${page ? `<a href="${page}" class="gallery-card-label" title="${L}">${L}</a>` : `<span class="gallery-card-label" title="${L}">${L}</span>`}
    <a href="${landing.esc(color)}" class="gallery-card-cta" rel="nofollow">${cta}</a>
  </div>`;
}

// Hub "ready to color" strip: one easy picture per topic, one tap to the canvas.
// topics = topicsForLang(lang) rows ({ id, name, url }).
function readyToColorSection(lang, topics, t) {
  const L = landing.strings(lang);
  const cards = topics.map(tp => {
    const first = landing.firstPicture(gallery.getAllForTopic(tp.id));
    if (!first) return "";
    return galleryCardHtml({ ...first.entry, difficulty: first.difficulty }, null,
      { colorThis: L.colorThis, altSuffix: t?.altSuffix },
      { pageHref: tp.url, label: tp.name, src: imageNames.pictureUrl(lang, tp.id, first.entry) });
  }).join("");
  if (!cards) return "";
  return `<section class="lp-section gallery-section" id="${landing.READY_ID}">
    <h2 class="section-heading">${L.ready}</h2>
    <div class="gallery-grid">${cards}</div>
  </section>`;
}

// Hub page: "ready to color" strip right under the hero, hero button jumps to it.
function withReadyToColor(html, lang, t) {
  const section = readyToColorSection(lang, topicsForLang(lang, { season: null }), t);
  if (!section) return html;
  const injected = landing.injectAfterHero(html, section);
  if (!injected) return html;
  return landing.retargetHeroCta(injected, `#${landing.READY_ID}`, landing.strings(lang).pick);
}

// Topic page: pictures right under the hero (not below the article), and the
// hero button opens the first picture on the canvas.
function withPicturesFirst(html, lang, topicImages, galleryHtml) {
  const injected = (galleryHtml && landing.injectAfterHero(html, galleryHtml))
    || (galleryHtml ? injectGalleryIntoHtml(html, galleryHtml) : html);
  const first = landing.firstPicture(topicImages);
  return first ? landing.retargetHeroCta(injected, landing.colorHref(first.entry, first.difficulty), landing.strings(lang).colorNow) : injected;
}

function gallerySection(topicImages, meta, t, pageCtx = {}) {
  const diffLabel = t?.diffLabels || { easy: "Easy 🌟", medium: "Medium 🌟🌟", hard: "Hard 🌟🌟🌟" };
  const name = meta.name;
  const q    = encodeURIComponent(name.toLowerCase());
  const title    = t?.readyMadeTitle ? t.readyMadeTitle(name) : `Ready-Made ${name} Coloring Pages`;
  const subtitle = t?.readyMadeSub  ? t.readyMadeSub(name, q) : `Pick one to color instantly — or <a href="/?s=1&q=${q}&d=easy">generate a fresh one</a>.`;
  // Topic pages open with one large lead picture named after the searched phrase
  // (lib/lead-picture.js); it is not repeated in the grid.
  const leadBlock = (pageCtx.lang && pageCtx.topic)
    ? leadPicture.sectionHtml(pageCtx.lang, pageCtx.topic, topicImages, { basePath: pageCtx.basePath, colorHref: landing.colorHref, esc: landing.esc, pictureSize: imageNames.pictureSize })
    : { html: "", lead: null };
  const leadSlug = leadBlock.lead?.entry.slug;
  // The Advent link now sits in the page header (season.withHeroLink), not here.
  let html = `${leadBlock.html}<section class="lp-section gallery-section">
    <h2 class="section-heading">${title}</h2>
    <p class="section-sub">${subtitle}</p>`;
  let n = leadBlock.html ? 1 : 0;
  for (const diff of ["easy", "medium", "hard"]) {
    const imgs = (topicImages[diff] || []).filter(e => !leadSlug || e.slug !== leadSlug);
    if (!imgs.length) continue;
    html += `<h3 class="gallery-diff-heading">${diffLabel[diff]}</h3>
    <div class="gallery-grid">${imgs.map(e => {
      const i = n++;
      const src = (pageCtx.lang && pageCtx.topic && imageNames.pictureUrl(pageCtx.lang, pageCtx.topic, e)) || null;
      return galleryCardHtml({ ...e, difficulty: diff }, meta, t, { ...pageCtx, src, eager: i < 3, first: i === 0 });
    }).join("")}</div>`;
  }
  html += `</section>`;
  return html;
}

function injectGalleryIntoHtml(staticHtml, galleryHtml) {
  // Find <footer, then inject before the last </div> preceding it (closes .legal-content).
  // The old regex approach broke on pages where .lp-related-grid's </div> appeared first.
  const footerIdx = staticHtml.indexOf('<footer');
  if (footerIdx === -1) return staticHtml;
  const divCloseIdx = staticHtml.lastIndexOf('</div>', footerIdx);
  if (divCloseIdx === -1) return staticHtml;
  return staticHtml.slice(0, divCloseIdx) + '\n' + galleryHtml + '\n' + staticHtml.slice(divCloseIdx);
}

// Topic pages: og:image = the first picture at its descriptive URL with its real
// size, plus ImageObject data for up to 9 pictures (each tied to its own picture
// page, with licence/credit for the Google Images badge). Growth plan CP1+.
// Real pixel size of a library picture for og:image / ImageObject (768 or 1024).
function sizeLd(url) { const z = imageNames.pictureSize(url); return z ? { width: z.w, height: z.h } : {}; }
function ogSizeTags(url) {
  const z = imageNames.pictureSize(url);
  return z ? `
  <meta property="og:image:width" content="${z.w}"/>
  <meta property="og:image:height" content="${z.h}"/>` : "";
}

function withTopicImageMeta(html, lang, topic, topicImages) {
  const all = ["easy", "medium", "hard"].flatMap(d => (topicImages[d] || []).map(e => ({ e, d })));
  // The lead picture (lib/lead-picture.js) is the page's og:image and first ImageObject.
  const leadSlug = leadPicture.lead(lang, topic, topicImages)?.entry.slug;
  const li = leadSlug ? all.findIndex(x => x.e.slug === leadSlug) : -1;
  if (li > 0) all.unshift(...all.splice(li, 1));
  const base = topicPageUrl(lang, topic);
  if (!all.length || !base) return html;
  const items = all.slice(0, 9).map(({ e }) => {
    const src = imageNames.pictureUrl(lang, topic, e) || e.url;
    const label = gallery.subjectLabel(lang, e.subject || topic);
    return { "@type": "ImageObject", "contentUrl": `https://lalabuba.com${src}`,
      "url": e.slug ? `https://lalabuba.com${base}${e.slug}/` : `https://lalabuba.com${base}`,
      "name": label.charAt(0).toUpperCase() + label.slice(1), ...sizeLd(e.url),
      "encodingFormat": /\.jpe?g$/i.test(e.url) ? "image/jpeg" : "image/png",
      "license": "https://creativecommons.org/licenses/by/4.0/", "acquireLicensePage": "https://lalabuba.com/terms",
      "creditText": "Lalabuba", "copyrightNotice": "© 2026 Lalabuba", "creator": { "@type": "Organization", "name": "Lalabuba" } };
  });
  const og = items[0].contentUrl;
  let out = html.replace(/<meta property="og:image" content="[^"]*"\s*\/?>/, `<meta property="og:image" content="${og}"/>`);
  if (!/og:image:width/.test(out)) out = out.replace(/(<meta property="og:image" content="[^"]*"\/>)/, `$1${ogSizeTags(all[0].e.url)}`);
  const ld = `<script type="application/ld+json">${JSON.stringify({ "@context": "https://schema.org", "@graph": items }).replace(/</g, "\\u003c")}</script>`;
  return out.replace("</head>", `  ${ld}
</head>`);
}

// First-party usage beacon (public/js/t.js) on every served page. Versioned by
// content hash so a deploy that changes it busts browser caches.
const BEACON_TAG = (() => {
  let v = "1";
  try { v = require("crypto").createHash("sha256").update(fs.readFileSync(path.join(__dirname, "public/js/t.js"))).digest("hex").slice(0, 8); }
  catch { /* file missing in a stripped test env */ }
  return `<script src="/js/t.js?v=${v}" defer></script>`;
})();

function withBeacon(html) {
  if (typeof html !== "string" || html.includes("/js/t.js")) return html;
  const i = html.indexOf("</head>");
  return i === -1 ? html : html.slice(0, i) + BEACON_TAG + html.slice(i);
}

// Large image previews in search results (growth plan L3), unless the page sets its own robots meta.
function withRobots(html) {
  if (typeof html !== "string" || /<meta name="robots"/i.test(html)) return html;
  const i = html.indexOf("</head>");
  return i === -1 ? html : html.slice(0, i) + '  <meta name="robots" content="max-image-preview:large"/>\n' + html.slice(i);
}

function serveHtml(res, html) {
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
  res.end(withBeacon(withRobots(titleOverrides.apply(html, res.req && res.req.url))));
}

// Replace the old <nav class="legal-nav">...</nav> block in static HTML with the
// unified server-rendered nav from lp-nav-component.js.
function injectUnifiedNav(html, navHtml) {
  const start = html.indexOf('<nav class="legal-nav"');
  if (start === -1) return html; // already branded or missing
  const end = html.indexOf('</nav>', start);
  if (end === -1) return html;
  return html.slice(0, start) + navHtml + html.slice(end + 6);
}

function serveAboutPage(res) {
  let html;
  try { html = fs.readFileSync(path.join(PUBLIC_DIR, 'about.html'), 'utf8'); }
  catch { return sendJson(res, 404, { error: 'Not found' }); }
  html = html
    .replace(/<link rel="canonical" href="https:\/\/lalabuba\.com\/about"\/>/, '<link rel="canonical" href="https://lalabuba.com/en/about"/>')
    .replace(/<meta property="og:url" content="https:\/\/lalabuba\.com\/about"\/>/, '<meta property="og:url" content="https://lalabuba.com/en/about"/>')
    .replace('"item":"https://lalabuba.com/about"', '"item":"https://lalabuba.com/en/about"');
  const navHtml = buildNav({ lang: 'en', breadcrumbs: [{ label: 'About' }] });
  html = injectUnifiedNav(html, navHtml);
  return serveHtml(res, html);
}

async function serveTopicPageWithGallery(res, topic) {
  const meta = gallery.TOPIC_META[topic];
  const staticPath = path.join(PUBLIC_DIR, "coloring-pages", topic, "index.html");
  let baseHtml;
  try { baseHtml = fs.readFileSync(staticPath, "utf8"); }
  catch { return topicPageUrl("en", topic) ? serveI18nTopic(res, "en", topic) : sendJson(res, 404, { error: "Not found" }); }

  const topicImages = gallery.getAllForTopic(topic);
  const hasAny = ["easy","medium","hard"].some(d => (topicImages[d]||[]).length > 0);
  const basePath = `/en/coloring-pages/${topic}/`;
  let enhanced = hasAny ? withPicturesFirst(baseHtml, "en", topicImages, gallerySection(topicImages, meta, null, { basePath, lang: "en", topic })) : baseHtml;

  // Inject first gallery image as og:image for Pinterest/social sharing
  const firstImg = ["easy","medium","hard"].reduce((found, d) => found || (topicImages[d]||[])[0], null);
  if (firstImg) {
    const absUrl = `https://lalabuba.com${firstImg.url}`;
    enhanced = enhanced.replace(
      /<meta property="og:image"[^>]*>/,
      `<meta property="og:image" content="${absUrl}"/>`
    );
  }

  // Update canonical, og:url, and hreflang self-reference to /en/ prefix
  enhanced = enhanced.replace(
    /<link rel="canonical" href="https:\/\/lalabuba\.com\/coloring-pages\//,
    '<link rel="canonical" href="https://lalabuba.com/en/coloring-pages/'
  );
  enhanced = enhanced.replace(
    /<meta property="og:url" content="https:\/\/lalabuba\.com\/coloring-pages\//,
    '<meta property="og:url" content="https://lalabuba.com/en/coloring-pages/'
  );
  enhanced = enhanced.replace(
    /hreflang="en" href="https:\/\/lalabuba\.com\/coloring-pages\//g,
    `hreflang="en" href="https://lalabuba.com/en/coloring-pages/`
  );
  enhanced = enhanced.replace(
    /hreflang="de" href="https:\/\/lalabuba\.com\/ausmalbilder\//g,
    `hreflang="de" href="https://lalabuba.com/de/ausmalbilder/`
  );
  enhanced = enhanced.replace(
    /hreflang="x-default" href="https:\/\/lalabuba\.com\/coloring-pages\//g,
    `hreflang="x-default" href="https://lalabuba.com/en/coloring-pages/`
  );
  enhanced = enhanced.replace(
    /"item":"https:\/\/lalabuba\.com\/coloring-pages\//g,
    '"item":"https://lalabuba.com/en/coloring-pages/'
  );

  // Inject unified nav (replaces old legal-nav block in static HTML)
  const topicNav = buildNav({
    lang: 'en',
    breadcrumbs: [{ href: '/en/coloring-pages/', label: 'Coloring Pages' }, { label: meta.name }],
    hreflangMap: topicHreflangMap(topic),
    ctaHref: `/?s=1&q=${encodeURIComponent(topic)}&d=easy`,
  });
  enhanced = injectUnifiedNav(enhanced, topicNav);
  enhanced = fillTopicMarkers(enhanced, "en", topic);
  enhanced = parentPackPages.withForm(printables.withTopicPack(enhanced, "en", topic, meta.season), "en");
  if (hasAny) enhanced = withTopicImageMeta(enhanced, "en", topic, topicImages);
  enhanced = require("./lib/season").withHeroLink(enhanced, "en", topic);

  serveHtml(res, enhanced);
}

// Extracted DE topic page handler — shared by /ausmalbilder/:slug/ (old) and /de/ausmalbilder/:slug/ (new)
function serveDeTopicPageBySlug(res, deSlug) {
  const enTopic  = DE_TOPIC_MAP[deSlug];
  const staticPath = path.join(PUBLIC_DIR, "ausmalbilder", deSlug, "index.html");
  let baseHtml;
  try { baseHtml = fs.readFileSync(staticPath, "utf8"); } catch { /* fall through */ }
  // Christmas & winter topics added 2026-11 have no static German page: SSR.
  if (!baseHtml && enTopic) return serveI18nTopic(res, "de", enTopic);
  if (!baseHtml) return sendJson(res, 404, { error: "Not found" });

  const deTopicName = enTopic ? (DE_TOPIC_NAMES[enTopic] || deSlug) : deSlug;
  // German-only topics (Einschulung, Nikolaus, …) must not advertise EN/x-default alternates.
  const hasEnPage = !!enTopic && !!topicPageUrl("en", enTopic);
  const deNav = buildNav({
    lang: 'de',
    breadcrumbs: [{ href: '/de/ausmalbilder/', label: 'Ausmalbilder' }, { label: deTopicName }],
    hreflangMap: hasEnPage ? topicHreflangMap(enTopic) : { de: `https://lalabuba.com/de/ausmalbilder/${deSlug}/` },
    ctaHref: hasEnPage ? `/?s=1&q=${encodeURIComponent(enTopic)}&d=easy` : `/?s=1&q=${encodeURIComponent(deTopicName)}&d=easy`,
  });
  let enhanced = fillTopicMarkers(injectUnifiedNav(baseHtml, deNav), "de", enTopic);
  if (enTopic) {
    const topicImages = gallery.getAllForTopic(enTopic);
    const hasAny = ["easy","medium","hard"].some(d => (topicImages[d]||[]).length > 0);
    const deMeta = { ...gallery.TOPIC_META[enTopic], name: deTopicName };
    if (hasAny) enhanced = withPicturesFirst(enhanced, "de", topicImages, gallerySection(topicImages, deMeta, DE_GALLERY_T, { basePath: `/de/ausmalbilder/${deSlug}/`, lang: "de", topic: enTopic }));
    const firstImg = ["easy","medium","hard"].reduce((f, d) => f || (topicImages[d]||[])[0], null);
    if (firstImg) {
      enhanced = enhanced.replace(/<meta property="og:image"[^>]*>/, `<meta property="og:image" content="https://lalabuba.com${firstImg.url}"/>`);
    }
    if (hasAny) enhanced = withTopicImageMeta(enhanced, "de", enTopic, topicImages);
  }
  if (hasEnPage && gallery.TOPIC_META[enTopic]?.seasonal) {
    // Static German Christmas pages were German-only; they now have pages in every language.
    enhanced = enhanced.replace(/[ \t]*<link rel="alternate" hreflang=[^>]*>\n?/g, "")
      .replace("</head>", `${topicHreflang(enTopic)}\n</head>`);
  }
  if (hasEnPage) {
    enhanced = enhanced.replace(
      /<link rel="canonical" href="https:\/\/lalabuba\.com\/ausmalbilder\//,
      '<link rel="canonical" href="https://lalabuba.com/de/ausmalbilder/'
    );
    enhanced = enhanced.replace(
      /<meta property="og:url" content="https:\/\/lalabuba\.com\/ausmalbilder\//,
      '<meta property="og:url" content="https://lalabuba.com/de/ausmalbilder/'
    );
    enhanced = enhanced.replace(
      /hreflang="de" href="https:\/\/lalabuba\.com\/ausmalbilder\//g,
      `hreflang="de" href="https://lalabuba.com/de/ausmalbilder/`
    );
    enhanced = enhanced.replace(
      /hreflang="en" href="https:\/\/lalabuba\.com\/coloring-pages\//g,
      `hreflang="en" href="https://lalabuba.com/en/coloring-pages/`
    );
    enhanced = enhanced.replace(
      /hreflang="x-default" href="https:\/\/lalabuba\.com\/coloring-pages\//g,
      `hreflang="x-default" href="https://lalabuba.com/en/coloring-pages/`
    );
    enhanced = enhanced.replace(
      /"item":"https:\/\/lalabuba\.com\/ausmalbilder\//g,
      '"item":"https://lalabuba.com/de/ausmalbilder/'
    );
  } else {
    // DE-only pages (einschulung, schultuete, etc.) have no EN equivalent.
    // Remove hreflang="en" and hreflang="x-default" so Google doesn't crawl 404 EN URLs.
    enhanced = enhanced.replace(/<link rel="alternate" hreflang="en"[^>]*>\n?/g, '');
    enhanced = enhanced.replace(/<link rel="alternate" hreflang="x-default"[^>]*>\n?/g, '');
    // Patch canonical and og:url to /de/ prefix
    enhanced = enhanced.replace(
      /<link rel="canonical" href="https:\/\/lalabuba\.com\/ausmalbilder\//,
      '<link rel="canonical" href="https://lalabuba.com/de/ausmalbilder/'
    );
    enhanced = enhanced.replace(
      /<meta property="og:url" content="https:\/\/lalabuba\.com\/ausmalbilder\//,
      '<meta property="og:url" content="https://lalabuba.com/de/ausmalbilder/'
    );
    enhanced = enhanced.replace(
      /hreflang="de" href="https:\/\/lalabuba\.com\/ausmalbilder\//g,
      `hreflang="de" href="https://lalabuba.com/de/ausmalbilder/`
    );
    enhanced = enhanced.replace(
      /"item":"https:\/\/lalabuba\.com\/ausmalbilder\//g,
      '"item":"https://lalabuba.com/de/ausmalbilder/'
    );
  }
  if (enTopic) enhanced = parentPackPages.withForm(printables.withTopicPack(enhanced, "de", enTopic, gallery.TOPIC_META[enTopic]?.season), "de");
  enhanced = require("./lib/season").withHeroLink(enhanced, "de", enTopic);
  return serveHtml(res, enhanced);
}

// "Zor 🌟🌟🌟" → "Zor": stars are decoration, not something for titles and alt texts.
const noStars = (s) => String(s || "").replace(/[\u{1F31F}\u2B50\uFE0F]/gu, "").trim();

// Serve individual coloring-page image (URL-4): /en/coloring-pages/:topic/:slug/ and i18n equivalents
function serveIndividualImagePage(res, lang, topic, imageSlug) {
  const topicImages = gallery.getAllForTopic(topic);
  let entry = null;
  let difficulty = null;
  for (const diff of ["easy","medium","hard"]) {
    const found = (topicImages[diff] || []).find(e => e.slug === imageSlug);
    if (found) { entry = { ...found, difficulty: diff }; difficulty = diff; break; }
  }
  if (!entry) return sendJson(res, 404, { error: "Not found" });
  // Descriptive picture URL in this page's language (growth plan L3); print/save keep entry.url.
  const seoImg = imageNames.pictureUrl(lang, topic, entry) || entry.url;

  const meta        = gallery.TOPIC_META[topic];
  const isDE   = lang === "de";
  const subject     = gallery.subjectLabel(lang, entry.subject || topic);
  const subjectTitle = subject.charAt(0).toUpperCase() + subject.slice(1) + (entry.variant ? ` · ${entry.variant}` : "");

  const i18nCfg = (!isDE && lang !== "en") ? i18n.LANGS[lang] : null;

  // ── Language-specific strings ──────────────────────────────────────────────
  let htmlLang, hubHref, hubLabel, topicPath, topicName, diffLabel,
      title, desc, colorLabel, printLabel, dlLabel, moreLabel;

  if (i18nCfg) {
    // One of the 10 i18n languages (fr/es/pt/ru/it/nl/pl/tr/zh/hi)
    const t        = i18n.topicT(i18nCfg.t, topic);
    const root     = i18nCfg.root;
    const langSlug = i18nCfg.topicSlugs[topic] || topic;
    htmlLang       = i18nCfg.htmlLang;
    hubHref        = `/${root}/`;
    hubLabel       = t.imageHubLabel;
    topicPath      = `/${root}/${langSlug}/`;
    topicName      = t.topicNames?.[topic] || (meta?.name || topic);
    const diffMap  = t.diffLabels || { easy: "Easy", medium: "Medium", hard: "Hard" };
    diffLabel      = diffMap[difficulty] || difficulty;
    title          = t.imagePageTitle(subjectTitle, noStars(diffLabel));
    desc           = t.imagePageDesc(subject, noStars(diffLabel));
    colorLabel     = t.imageColorBtn;
    printLabel     = t.imagePrintBtn;
    dlLabel        = t.imageDownBtn;
    moreLabel      = t.imageMoreLabel(topicName);
  } else if (isDE) {
    const deSlug2  = EN_TO_DE_SLUG[topic];
    htmlLang       = "de";
    hubHref        = "/de/ausmalbilder/";
    hubLabel       = "Ausmalbilder";
    topicPath      = topicPageUrl("de", topic) || topicPageUrl("en", topic);
    topicName      = DE_TOPIC_NAMES?.[topic] || (meta?.name || topic);
    diffLabel      = { easy: "Einfach", medium: "Mittel", hard: "Schwer" }[difficulty] || difficulty;
    title          = `${subjectTitle} Ausmalbild (${diffLabel}) — Kostenlos | Lalabuba`;
    desc           = `Kostenloses ${subject} Ausmalbild für Kinder. ${diffLabel}. Online ausmalen oder ausdrucken.`;
    colorLabel     = "Online ausmalen →";
    printLabel     = "Drucken";
    dlLabel        = "Herunterladen";
    moreLabel      = `Mehr ${topicName} Ausmalbilder`;
  } else {
    // English (default)
    htmlLang       = "en";
    hubHref        = "/en/coloring-pages/";
    hubLabel       = "Coloring Pages";
    topicPath      = topicPageUrl("en", topic);
    topicName      = topicDisplayName("en", topic);
    diffLabel      = { easy: "Easy", medium: "Medium", hard: "Hard" }[difficulty] || difficulty;
    title          = `${subjectTitle} Coloring Page (${diffLabel}) — Free Printable | Lalabuba`;
    desc           = `Free printable ${subject} coloring page for kids. ${diffLabel} difficulty. Color online or print at Lalabuba.`;
    colorLabel     = "Color Online →";
    printLabel     = "Print";
    dlLabel        = "Download PNG";
    moreLabel      = `More ${topicName} Coloring Pages`;
  }

  // Christmas & winter pictures: lead with "<subject> coloring page", then free PDF + online (CP1+).
  if (meta?.season === "christmas") {
    const o = titleOverrides.seasonalPicture(lang, { subject: subject.charAt(0).toUpperCase() + subject.slice(1), diff: diffLabel, topicName });
    if (o) { title = o.title; desc = o.desc; } // no < or " in them; JSON-LD reuses them raw
  }

  const basePath  = topicPath;
  const pagePath  = `${basePath}${imageSlug}/`;
  const canonical = `https://lalabuba.com${pagePath}`;
  // Competing pages (lib/seo-clusters.js): link to the page that should rank for the term,
  // with the exact term, and leave that term out of this page's own title and heading.
  const clusterLinks = seoClusters.linksFor(pagePath);
  const clusterLinksHtml = seoClusters.linksHtml(clusterLinks, lang);
  const ownTerm = seoClusters.ownTerm(pagePath);
  if (clusterLinks.length && !ownTerm) title = seoClusters.plainTitle(lang, subjectTitle, noStars(diffLabel)) || title;
  // Heading = what the picture is AND that it is a coloring page, the way people search it.
  const capSubject = subject.charAt(0).toUpperCase() + subject.slice(1);
  const heading = ownTerm ? `${ownTerm}: ${capSubject}`
    : clusterLinks.length ? subjectTitle
    : `${titleOverrides.ONE[lang] ? titleOverrides.ONE[lang](capSubject) : capSubject}${entry.variant ? ` · ${entry.variant}` : ""}`;
  const imgAlt = `${ownTerm ? `${ownTerm}: ${capSubject}` : `${subjectTitle} ${isDE ? "Ausmalbild" : (i18nCfg?.t.altSuffix || "coloring page")}`} — ${noStars(diffLabel)}`;
  const imgSize = imageNames.pictureSize(entry.url) || { w: 1024, h: 1024 };
  const colorHref = `/?s=1&img=${encodeURIComponent(entry.url)}&q=${encodeURIComponent(subject)}&d=${difficulty}`;
  const printHref = `${basePath}${imageSlug}/print`;
  const dlHref    = `${basePath}${imageSlug}/print?download=1`;

  // ── hreflang block: every language that has this topic's page ──────────────
  const alt = topicAlternates(topic, `${imageSlug}/`);
  const hreflangLines = alt.list.map(([hl, u]) => `  <link rel="alternate" hreflang="${hl}" href="${u}"/>`);
  if (alt.xDefault) hreflangLines.push(`  <link rel="alternate" hreflang="x-default" href="${alt.xDefault}"/>`);
  const hreflangMap = Object.fromEntries(alt.list);

  const jsonLd = JSON.stringify({ "@context":"https://schema.org", "@graph": [
    { "@type":"ImageObject", "name":title, "description":desc,
      "contentUrl":`https://lalabuba.com${seoImg}`, "url":canonical,
      ...sizeLd(entry.url),
      "encodingFormat": entry.url.endsWith(".jpg") ? "image/jpeg" : "image/png",
      "license":"https://creativecommons.org/licenses/by/4.0/",
      "acquireLicensePage":"https://lalabuba.com/terms",
      "copyrightNotice":"© 2026 Lalabuba",
      "creditText":"Lalabuba",
      "creator":{"@type":"Organization","name":"Lalabuba"} },
    { "@type":"BreadcrumbList", "itemListElement":[
      {"@type":"ListItem","position":1,"name":hubLabel,"item":`https://lalabuba.com${hubHref}`},
      {"@type":"ListItem","position":2,"name":topicName,"item":`https://lalabuba.com${topicPath}`},
      {"@type":"ListItem","position":3,"name":subjectTitle,"item":canonical},
    ]},
  ]});

  const cardT = isDE ? DE_GALLERY_T
    : i18nCfg ? { ...i18n.topicT(i18nCfg.t, topic), subjectLabel: (s) => gallery.subjectLabel(lang, s) }
    : null;
  const allImages = ["easy","medium","hard"].flatMap(d => (topicImages[d]||[]).map(e => ({...e,difficulty:d})));
  // Siblings (L15): the next 4 pictures of the topic, wrapping around, so every picture
  // page gets links from 4 siblings (was: always the first 4 → the rest only from the topic page).
  const at        = allImages.findIndex(e => e.slug === imageSlug);
  const related   = allImages.length > 1
    ? Array.from({ length: Math.min(4, allImages.length - 1) }, (_, k) => allImages[(at + 1 + k) % allImages.length])
    : [];
  const relatedHtml = related.length ? `
  <section class="lp-section gallery-section">
    <h2 class="section-heading">${moreLabel}</h2>
    <div class="gallery-grid">${related.map(e => galleryCardHtml(e, meta, cardT, { basePath, src: imageNames.pictureUrl(lang, topic, e) })).join("")}</div>
  </section>` : "";

  const html = `<!doctype html>
<html lang="${htmlLang}">
<head>
  <meta charset="utf-8"/>
  ${THEME_SCRIPT}
  <meta name="viewport" content="width=device-width, initial-scale=1"/>
  <title>${title}</title>
  <meta name="description" content="${desc}"/>
  <link rel="canonical" href="${canonical}"/>
${hreflangLines.join('\n')}
  <meta property="og:title" content="${title}"/>
  <meta property="og:description" content="${desc}"/>
  <meta property="og:type" content="article"/>
  <meta property="og:url" content="${canonical}"/>
  <meta property="og:image" content="https://lalabuba.com${seoImg}"/>${ogSizeTags(entry.url)}
  <meta property="og:site_name" content="Lalabuba"/>
  <meta name="twitter:card" content="summary_large_image"/>
  <meta name="theme-color" content="#7c4dff"/>
  <link rel="icon" href="/favicon.svg" type="image/svg+xml"/>
  <link rel="icon" href="/favicon.png" type="image/png"/>
  <link rel="apple-touch-icon" href="/apple-touch-icon.png"/>
  <link rel="stylesheet" href="/css/legal.css?v=306"/>
  <link rel="stylesheet" href="/css/gallery.css?v=446"/>
  <link rel="stylesheet" href="/css/image-page.css?v=447"/>
  <script type="module" src="/js/lp-nav.js"></script>
  <script type="application/ld+json">${jsonLd}</script>
</head>
<body>
${buildNav({ lang, breadcrumbs: [
  { href: hubHref, label: hubLabel },
  { href: topicPath, label: topicName },
  { label: subjectTitle },
], hreflangMap, ctaHref: colorHref })}
<main class="lp-main lp-image-page">
  <div class="lp-image-hero">
    <a href="${colorHref}" class="lp-coloring-img-link" title="${colorLabel}" rel="nofollow">
      <img src="${seoImg}" alt="${landing.esc(imgAlt)}" class="lp-coloring-img" width="${imgSize.w}" height="${imgSize.h}" loading="eager" fetchpriority="high"/>
    </a>
    <div class="lp-image-actions">
      <a href="${colorHref}" class="lp-btn lp-btn-primary" rel="nofollow">✏️ ${colorLabel}</a>
      <a href="${printHref}" class="lp-btn lp-btn-secondary" target="_blank" rel="nofollow noopener" data-track="print">🖨️ ${printLabel}</a>
      <a href="${dlHref}" class="lp-btn lp-btn-outline" rel="nofollow" download="lalabuba-${imageSlug}.png">💾 ${dlLabel}</a>
    </div>
  </div>
  <div class="lp-image-info lp-section">
    <h1 class="lp-image-title">${landing.esc(heading)}</h1>
    <div class="lp-image-meta">
      <span class="lp-diff-badge lp-diff-${difficulty}">${diffLabel}</span>
      <a href="${topicPath}" class="lp-topic-link">${topicName}</a>
    </div>
    <p class="lp-image-desc">${desc}</p>${clusterLinksHtml}
    <a href="/?s=1&q=${encodeURIComponent(topicDisplayName("en", topic))}&d=${difficulty}" class="lp-generate-link" rel="nofollow">✨ ${moreLabel} →</a>
  </div>
  ${parentPackPages.MARK}
  ${relatedHtml}
  ${topicNavSection(lang, topic)}
</main>
<footer class="legal-footer">
  <span>© 2026 Lalabuba</span>
  <span class="sep">·</span>
  <a href="/privacy">Privacy</a>
  <span class="sep">·</span>
  <a href="/impressum">Imprint</a>
</footer>
</body>
</html>`;
  serveHtml(res, parentPackPages.withForm(printables.withTopicPack(html, lang, topic, meta?.season), lang));
}

// Print / download route (URL-5): /en/coloring-pages/:topic/:slug/print?download=1
function serveImagePrint(req, res, lang, topic, imageSlug) {
  const topicImages = gallery.getAllForTopic(topic);
  let entry = null;
  for (const diff of ["easy","medium","hard"]) {
    const found = (topicImages[diff] || []).find(e => e.slug === imageSlug);
    if (found) { entry = found; break; }
  }
  if (!entry) return sendJson(res, 404, { error: "Not found" });

  // ?download=1 → serve the PNG/JPG as attachment
  const qs = new URL(req.url, "https://lalabuba.com").searchParams;
  if (qs.get("download") === "1") {
    const relPath = entry.url.replace(/^\/img\//, "");
    const imgPath = path.join(__dirname, "data", "images", relPath);
    try {
      const buf = fs.readFileSync(imgPath);
      const ext = entry.url.endsWith(".jpg") ? "jpg" : "png";
      res.writeHead(200, {
        "Content-Type":        ext === "jpg" ? "image/jpeg" : "image/png",
        "Content-Disposition": `attachment; filename="lalabuba-${imageSlug}.${ext}"`,
        "Content-Length":      buf.length,
        "Cache-Control":       "public, max-age=31536000",
        // Growth plan L4: ~90% of "Crawled – not indexed" were these downloads and print views.
        "X-Robots-Tag":        "noindex",
      });
      return res.end(buf);
    } catch {
      return sendJson(res, 404, { error: "Image file not found" });
    }
  }

  // Print page — minimal HTML, triggers window.print() on load
  const subjectTitle = (entry.subject || topic).charAt(0).toUpperCase() + (entry.subject || topic).slice(1);
  const html = `<!doctype html>
<html lang="${lang}">
<head>
  <meta charset="utf-8"/>
  <title>${subjectTitle} — Print | Lalabuba</title>
  <meta name="robots" content="noindex"/>
  <link rel="canonical" href="https://lalabuba.com${topicPageUrl(lang, topic) || "/"}${topicPageUrl(lang, topic) ? imageSlug + "/" : ""}"/>
  <style>
    *{margin:0;padding:0;box-sizing:border-box;}
    body{display:flex;flex-direction:column;align-items:center;min-height:100vh;background:#fff;padding:16px;font-family:sans-serif;}
    img{max-width:100%;height:auto;display:block;}
    .print-bar{display:flex;gap:12px;margin:0 0 16px;padding-bottom:16px;}
    .btn-print{padding:10px 20px;background:#7c4dff;color:#fff;border:none;border-radius:8px;cursor:pointer;font-size:1rem;}
    .btn-close{padding:10px 20px;background:#eee;color:#333;border:none;border-radius:8px;cursor:pointer;font-size:1rem;text-decoration:none;}
    .print-foot{display:flex;align-items:center;gap:10px;margin-top:12px;max-width:100%;color:#444;font-size:13px;line-height:1.3;}
    .print-foot img.qr{width:20mm;height:20mm;flex:none;}
    @media print{.print-bar{display:none!important;}body{padding:0;}img.sheet{width:100%;max-height:calc(100vh - 30mm);object-fit:contain;}.print-foot{margin-top:4mm;font-size:10pt;break-inside:avoid;}}
  </style>
</head>
<body>
  <div class="print-bar">
    <button class="btn-print" onclick="window.print()">🖨️ Print</button>
    <a class="btn-close" href="javascript:history.back()">← Back</a>
  </div>
  <img class="sheet" src="${entry.url}" alt="${subjectTitle} coloring page"/>
  <div class="print-foot"><img class="qr" src="${printFooter.qrSvgPath(lang)}" alt=""/><span>${printFooter.text(lang).replace(/&/g, "&amp;").replace(/</g, "&lt;")}</span></div>
  <script>window.addEventListener('load', () => window.print());</script>
</body>
</html>`;
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex" });
  res.end(html);
}

// Build hreflangMap object (lang→absolute-URL) for the language picker in the nav.
// Hub pages: each lang links to its own hub root.
function hubHreflangMap() {
  const m = { en: 'https://lalabuba.com/en/coloring-pages/', de: 'https://lalabuba.com/de/ausmalbilder/' };
  for (const [lang, cfg] of Object.entries(i18n.LANGS)) {
    m[lang] = `https://lalabuba.com/${cfg.root}/`;
  }
  return m;
}
// Topic pages: each lang links to its own topic page (or hub if no topic slug exists).
function topicHreflangMap(enTopic) {
  const m = Object.fromEntries(topicAlternates(enTopic).list);
  for (const [lang, cfg] of Object.entries(i18n.LANGS)) m[cfg.htmlLang] ||= `https://lalabuba.com/${cfg.root}/`;
  return m;
}
// Daily pages only exist in EN + DE; other langs fall back to their hub.
function dailyHreflangMap(enUrl, deUrl) {
  const m = { en: enUrl };
  if (deUrl) m.de = deUrl;
  for (const [lang, cfg] of Object.entries(i18n.LANGS)) {
    m[lang] = `https://lalabuba.com/${cfg.root}/`;
  }
  return m;
}

// ── i18n coloring-page SSR ───────────────────────────────────────────────────

const THEME_SCRIPT = `<script>(function(){var t=localStorage.getItem('lalabuba-theme');if(t){document.documentElement.setAttribute('data-theme',t);}else if(window.matchMedia('(prefers-color-scheme: dark)').matches){document.documentElement.setAttribute('data-theme','dark');}})();</script>`;

const HEAD_COMMON = `  <meta name="theme-color" content="#7c4dff"/>
  <link rel="icon" href="/favicon.svg" type="image/svg+xml"/>
  <link rel="icon" href="/favicon.png" type="image/png"/>
  <link rel="apple-touch-icon" href="/apple-touch-icon.png"/>
  <link rel="stylesheet" href="/css/legal.css?v=306"/>
  <link rel="stylesheet" href="/css/gallery.css?v=446"/>
  <script type="module" src="/js/lp-nav.js"></script>`;

// Build full hreflang block for coloring hub pages across all languages
function hubHreflang(currentLang) {
  const lines = [
    `  <link rel="alternate" hreflang="en" href="https://lalabuba.com/en/coloring-pages/"/>`,
    `  <link rel="alternate" hreflang="de" href="https://lalabuba.com/de/ausmalbilder/"/>`,
  ];
  for (const [lang, cfg] of Object.entries(i18n.LANGS)) {
    lines.push(`  <link rel="alternate" hreflang="${cfg.htmlLang}" href="https://lalabuba.com/${cfg.root}/"/>`);
  }
  lines.push(`  <link rel="alternate" hreflang="x-default" href="https://lalabuba.com/en/coloring-pages/"/>`);
  return lines.join('\n');
}

// Build full hreflang for a topic page across all languages
function topicHreflang(enTopic) {
  const alt = topicAlternates(enTopic);
  const lines = alt.list.map(([hl, u]) => `  <link rel="alternate" hreflang="${hl}" href="${u}"/>`);
  if (alt.xDefault) lines.push(`  <link rel="alternate" hreflang="x-default" href="${alt.xDefault}"/>`);
  return lines.join('\n');
}

function serveI18nHub(res, lang) {
  const cfg = i18n.LANGS[lang];
  if (!cfg) return sendJson(res, 404, { error: 'Not found' });
  const { root, htmlLang, t } = cfg;
  const canon = `https://lalabuba.com/${root}/`;

  const topics = topicsForLang(lang, { season: null });
  const topicCards = hubCards(topics, t.topicCta);
  // One featured section per season that has published pictures in this language.
  const seasonHtml = seasonSections(lang);
  const xmasSection = seasonHtml ? `\n  ${seasonHtml}` : "";

  const ldJson = JSON.stringify({
    "@context": "https://schema.org", "@type": "CollectionPage",
    "name": t.hubH1, "description": t.hubDesc, "url": canon,
    "hasPart": [...seasonalTopics.SEASONS.flatMap((season) => topicsForLang(lang, { season })), ...topics].map(tp => ({ "@type": "WebPage", "name": tp.name, "url": `https://lalabuba.com${tp.url}` })),
  });

  const html = `<!doctype html>
<html lang="${htmlLang}">
<head>
  <meta charset="utf-8"/>
  ${THEME_SCRIPT}
  <meta name="viewport" content="width=device-width, initial-scale=1"/>
  <title>${t.hubTitle}</title>
  <meta name="description" content="${t.hubDesc}"/>
  <link rel="canonical" href="${canon}"/>
${hubHreflang(lang)}
  <meta property="og:title" content="${t.hubTitle}"/>
  <meta property="og:description" content="${t.hubDesc}"/>
  <meta property="og:type" content="website"/>
  <meta property="og:url" content="${canon}"/>
  <meta property="og:image" content="https://lalabuba.com/og-image.png"/>
  <meta property="og:site_name" content="Lalabuba"/>
${HEAD_COMMON}
  <script type="application/ld+json">${ldJson}</script>
  <script type="application/ld+json">${JSON.stringify({"@context":"https://schema.org","@type":"BreadcrumbList","itemListElement":[{"@type":"ListItem","position":1,"name":"Lalabuba","item":"https://lalabuba.com/"},{"@type":"ListItem","position":2,"name":t.hubH1,"item":canon}]})}</script>
</head>
<body>
${buildNav({ lang, breadcrumbs: [{ label: t.hubH1 }], hreflangMap: hubHreflangMap(), ctaHref: '/' })}
<div class="lp-hero">
  <div class="lp-hero-inner">
    <span class="lp-hero-emoji">🖍️</span>
    <h1>${t.hubH1}</h1>
    <p class="lp-hero-desc">${t.hubSub}</p>
    <a href="/" class="lp-cta">${t.hubCta}</a>
  </div>
</div>
<div class="legal-content">${xmasSection}
  <section class="lp-section">
    <h2 class="section-heading">${t.hubSectionTitle}</h2>
    <p class="section-sub">${t.hubSectionSub}</p>
    <div class="lp-hub-grid">
      ${topicCards}
    </div>
  </section>
</div>
<footer class="legal-footer">
  ${t.footerLinks(root).map(([href, label], i) => (i ? `<span class="sep">·</span>\n  <a href="${href}">${label}</a>` : `<span>© 2026 Lalabuba</span>\n  <span class="sep">·</span>\n  <a href="${href}">${label}</a>`)).join('\n  ')}
</footer>
</body>
</html>`;
  serveHtml(res, withReadyToColor(html, lang, t));
}

// Topic page for the 10 SSR languages, and for English/German topics without a
// static page (the Christmas & winter topics).
async function serveI18nTopic(res, lang, enTopic) {
  const cfg = i18n.pageCfg(lang);
  const pagePath = topicPageUrl(lang, enTopic);
  // No pictures yet → no page (a topic page is never served thin; see growth plan L2).
  if (!cfg || !gallery.TOPIC_META[enTopic] || !pagePath || !gallery.hasImages(enTopic)) return sendJson(res, 404, { error: 'Not found' });
  const { root, htmlLang } = cfg;
  const t = { ...i18n.topicT(cfg.t, enTopic), subjectLabel: (s) => gallery.subjectLabel(lang, s) };
  const topicName  = t.topicNames[enTopic] || topicDisplayName(lang, enTopic);
  const canon      = `https://lalabuba.com${pagePath}`;
  const q          = encodeURIComponent(seasonalTopics.TOPICS[enTopic] ? topicDisplayName("en", enTopic) : enTopic);
  const emoji      = gallery.TOPIC_META[enTopic].emoji || '🎨';

  const topicImages = gallery.getAllForTopic(enTopic);
  const hasAny  = ["easy","medium","hard"].some(d => (topicImages[d]||[]).length > 0);
  let galSection = '';
  if (hasAny) {
    const topicMeta = { name: topicName };
    galSection = gallerySection(topicImages, topicMeta, t, { basePath: pagePath, lang, topic: enTopic });
  }

  const firstImg = ["easy","medium","hard"].reduce((f, d) => f || (topicImages[d]||[])[0], null);
  const ogImage  = firstImg ? `https://lalabuba.com${firstImg.url}` : 'https://lalabuba.com/og-image.png';


  const html = `<!doctype html>
<html lang="${htmlLang}">
<head>
  <meta charset="utf-8"/>
  ${THEME_SCRIPT}
  <meta name="viewport" content="width=device-width, initial-scale=1"/>
  <title>${t.topicPageTitle(topicName)}</title>
  <meta name="description" content="${t.topicPageDesc(topicName)}"/>
  <link rel="canonical" href="${canon}"/>
${topicHreflang(enTopic)}
  <meta property="og:title" content="${t.topicPageTitle(topicName)}"/>
  <meta property="og:description" content="${t.topicPageDesc(topicName)}"/>
  <meta property="og:type" content="website"/>
  <meta property="og:url" content="${canon}"/>
  <meta property="og:image" content="${ogImage}"/>
  <meta property="og:site_name" content="Lalabuba"/>
${HEAD_COMMON}
  <script type="application/ld+json">${JSON.stringify({
    "@context":"https://schema.org","@type":"WebPage",
    "name": t.topicPageTitle(topicName),
    "description": t.topicPageDesc(topicName),
    "url": canon,
  })}</script>
  <script type="application/ld+json">${JSON.stringify({"@context":"https://schema.org","@type":"BreadcrumbList","itemListElement":[{"@type":"ListItem","position":1,"name":"Lalabuba","item":"https://lalabuba.com/"},{"@type":"ListItem","position":2,"name":(t.hubH1||"Coloring Pages"),"item":"https://lalabuba.com/"+root+"/"},{"@type":"ListItem","position":3,"name":topicName,"item":canon}]})}</script>
</head>
<body>
${buildNav({ lang, breadcrumbs: [{ href: `/${root}/`, label: t.hubH1 ? t.hubH1.split(' ').slice(0,3).join(' ') : 'Coloring' }, { label: topicName }], hreflangMap: topicHreflangMap(enTopic), ctaHref: `/?s=1&q=${q}&d=easy` })}
<div class="lp-hero">
  <div class="lp-hero-inner">
    <span class="lp-hero-emoji">${emoji}</span>
    <h1>${t.topicPageH1(topicName)}</h1>
    <p class="lp-hero-desc">${t.topicPageSub(topicName)}</p>
    <a href="/?s=1&q=${q}&d=easy" class="lp-cta">${t.generateCta(topicName)}</a>
  </div>
</div>
<div class="legal-content lp-wide">
  ${galSection}
  ${seoClusters.linksHtml(seoClusters.linksFromTopic(pagePath), lang)}
  ${topicNavSection(lang, enTopic)}
  <section class="lp-section" style="text-align:center">
    <a href="/?s=1&q=${q}&d=easy" class="lp-cta">${t.generateCta(topicName)}</a>
  </section>
</div>
<footer class="legal-footer">
  ${t.footerLinks(root).map(([href, label], i) => (i ? `<span class="sep">·</span>\n  <a href="${href}">${label}</a>` : `<span>© 2026 Lalabuba</span>\n  <span class="sep">·</span>\n  <a href="${href}">${label}</a>`)).join('\n  ')}
</footer>
</body>
</html>`;
  const first = landing.firstPicture(topicImages);
  const withImages = hasAny ? withTopicImageMeta(html, lang, enTopic, topicImages) : html;
  const withPack = parentPackPages.withForm(printables.withTopicPack(withImages, lang, enTopic, gallery.TOPIC_META[enTopic].season), lang);
  const page = require("./lib/season").withHeroLink(withPack, lang, enTopic);
  serveHtml(res, first ? landing.retargetHeroCta(page, landing.colorHref(first.entry, first.difficulty), landing.strings(lang).colorNow) : page);
}

// Printable pack page: /<hub>/<pack slug>/ — Christmas (L9, 12 languages) and the topic
// packs (lib/printable-topic-packs.js, Turkish first). Big PDF download, a preview of
// every page (linked to its picture page), print tips, related topics.
function servePackPage(res, lang, packId = "christmas") {
  const cfg = i18n.pageCfg(lang);
  const pk = printables.pack(packId);
  const s = printables.strings(lang, packId);
  if (!cfg || !s) return sendJson(res, 404, { error: 'Not found' });
  const { root, htmlLang, t } = cfg;
  const pagePath = printables.pagePath(lang, packId);
  const canon = `https://lalabuba.com${pagePath}`;
  const pdf = printables.pdfPath(lang, packId);
  const cover = pdf.replace(/\.pdf$/, ".png");
  const hubPath = `/${root}/`;
  const hubLabel = (t.hubH1 || "Coloring Pages").split(" ").slice(0, 3).join(" ");
  const esc = (v) => String(v).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

  const pics = pk.pictures.map(pic => {
    const all = gallery.getAllForTopic(pic.topic) || {};
    const entry = ["easy", "medium", "hard"].flatMap(d => all[d] || []).find(e => e.slug === pic.slug);
    const label = gallery.subjectLabel(lang, pic.subject);
    const alt = esc(label.charAt(0).toUpperCase() + label.slice(1));
    const src = (entry && imageNames.pictureUrl(lang, pic.topic, entry)) || `/img/g/${pic.file}`;
    const base = topicPageUrl(lang, pic.topic);
    const img = `<img src="${src}" alt="${alt}" width="300" height="300" loading="lazy" decoding="async"/>`;
    return entry && base ? `<a class="lp-pack-pic" href="${base}${entry.slug}/">${img}</a>` : `<span class="lp-pack-pic">${img}</span>`;
  }).join("\n      ");

  const packLangs = printables.langsOf(packId);
  const alternates = packLangs.map(l => [l === "en" || l === "de" ? l : i18n.LANGS[l].htmlLang, `https://lalabuba.com${printables.pagePath(l, packId)}`]);
  const xDefault = packLangs.includes("en") ? [["x-default", `https://lalabuba.com${printables.pagePath("en", packId)}`]] : [];
  const hreflang = (packLangs.length > 1 ? [...alternates, ...xDefault] : [])
    .map(([hl, u]) => `  <link rel="alternate" hreflang="${hl}" href="${u}"/>`).join("\n");
  const hreflangMap = Object.fromEntries(packLangs.map(l => [l, `https://lalabuba.com${printables.pagePath(l, packId)}`]));
  // Christmas: every Christmas topic. Topic pack: its own topics.
  const related = pk.season
    ? topicsForLang(lang, { season: pk.season })
    : topicsForLang(lang).filter(tp => pk.topics.includes(tp.id));
  const relatedHeading = pk.season ? seasonalTopics.UI.heading[lang] : (require("./lib/topic-nav").RELATED_HEADING[lang] || "Related coloring pages");
  const appHref = lang === "en" ? "/" : `/${lang}/`;

  const html = `<!doctype html>
<html lang="${htmlLang}">
<head>
  <meta charset="utf-8"/>
  ${THEME_SCRIPT}
  <meta name="viewport" content="width=device-width, initial-scale=1"/>
  <title>${esc(s.title)}</title>
  <meta name="description" content="${esc(s.desc)}"/>
  <link rel="canonical" href="${canon}"/>
${hreflang}
  <meta property="og:title" content="${esc(s.title)}"/>
  <meta property="og:description" content="${esc(s.desc)}"/>
  <meta property="og:type" content="website"/>
  <meta property="og:url" content="${canon}"/>
  <meta property="og:image" content="https://lalabuba.com${cover}"/>
  <meta property="og:site_name" content="Lalabuba"/>
${HEAD_COMMON}
  <script type="application/ld+json">${JSON.stringify({
    "@context": "https://schema.org", "@type": "WebPage", "name": s.h1, "description": s.desc, "url": canon, "inLanguage": htmlLang,
    "associatedMedia": { "@type": "MediaObject", "name": s.name, "contentUrl": `https://lalabuba.com${pdf}`, "encodingFormat": "application/pdf" },
  })}</script>
  <script type="application/ld+json">${JSON.stringify({"@context":"https://schema.org","@type":"BreadcrumbList","itemListElement":[{"@type":"ListItem","position":1,"name":"Lalabuba","item":"https://lalabuba.com/"},{"@type":"ListItem","position":2,"name":(t.hubH1||"Coloring Pages"),"item":`https://lalabuba.com${hubPath}`},{"@type":"ListItem","position":3,"name":s.name,"item":canon}]})}</script>
</head>
<body>
${buildNav({ lang, breadcrumbs: [{ href: hubPath, label: hubLabel }, { label: s.name }], hreflangMap, ctaHref: appHref })}
<div class="lp-hero">
  <div class="lp-hero-inner">
    <span class="lp-hero-emoji">${pk.emoji}</span>
    <h1>${esc(s.h1)}</h1>
    <p class="lp-hero-desc">${esc(s.intro)}</p>
    <a href="${pdf}" class="lp-cta" download data-track="pack_download">⬇️ ${esc(s.download)}</a>
    <p class="lp-pack-meta">PDF · ${esc(s.meta)}</p>
  </div>
</div>
<div class="legal-content lp-wide">
  <section class="lp-section">
    <h2 class="section-heading">${esc(s.inside)}</h2>
    <div class="lp-pack-grid">
      ${pics}
    </div>
    <p style="text-align:center;margin-top:20px"><a href="${pdf}" class="lp-pack-btn" download data-track="pack_download">⬇️ ${esc(s.download)}</a></p>
  </section>
  ${parentPackPages.MARK}
  <section class="lp-section">
    <ul class="lp-pack-tips">
      ${s.tips.map(x => `<li>${esc(x)}</li>`).join("\n      ")}
    </ul>
    ${seoClusters.linksHtml(seoClusters.linksFor(pagePath), lang)}
  </section>
  ${related.length ? `<section class="lp-section">
    <h2 class="section-heading">${relatedHeading}</h2>
    <nav class="lp-related-grid" aria-label="${relatedHeading}">
      ${topicNavCards(related, null, "lp-related-card--featured")}
    </nav>
  </section>` : ""}
  <section class="lp-section" style="text-align:center">
    <a href="${appHref}" class="lp-cta">${esc(s.makeOwn)}</a>
  </section>
</div>
<footer class="legal-footer">
  ${t.footerLinks(root).map(([href, label], i) => (i ? `<span class="sep">·</span>\n  <a href="${href}">${label}</a>` : `<span>© 2026 Lalabuba</span>\n  <span class="sep">·</span>\n  <a href="${href}">${label}</a>`)).join('\n  ')}
</footer>
</body>
</html>`;
  serveHtml(res, parentPackPages.withForm(html, lang));
}

// Serve the main app (index.html) with lang-specific meta for /fr/, /es/, etc.
let _indexHtmlCache = null;
function getIndexHtml() {
  if (!_indexHtmlCache) {
    _indexHtmlCache = fs.readFileSync(path.join(PUBLIC_DIR, 'index.html'), 'utf8');
  }
  return _indexHtmlCache;
}

function serveLanguageRoot(res, lang) {
  const meta = i18n.LANG_ROOT_META[lang];
  if (!meta) return sendJson(res, 404, { error: 'Not found' });
  const cfg  = i18n.LANGS[lang];
  const htmlLang = meta.htmlLang || cfg?.htmlLang || lang;
  const base = getIndexHtml();

  // Inject lang attr, meta title/desc, lang preset, canonical for this lang root
  const langRoot = `https://lalabuba.com/${lang}/`;
  let html = base
    .replace('<html lang="en">', `<html lang="${htmlLang}">`)
    .replace(/<title>[^<]*<\/title>/, `<title>${meta.title}</title>`)
    .replace(/<meta name="description"[^>]*>/, `<meta name="description" content="${meta.desc}"/>`)
    .replace('<link rel="canonical" href="https://lalabuba.com/" />', `<link rel="canonical" href="${langRoot}"/>`)
    .replace('content="en_US"', `content="${meta.ogLocale}"`)
    // Pre-seed the language in localStorage so the app boots in the right language
    .replace(
      '(function(){var t=localStorage.getItem(\'lalabuba-theme\')',
      `(function(){localStorage.setItem('lalabuba-lang','${lang}');var t=localStorage.getItem('lalabuba-theme')`
    );
  serveHtml(res, html);
}

function serveTodayPage(res) {
  const { word, date } = gallery.getDailyWord();
  const todayEntry = gallery.getTodayEntry();
  const imgs = todayEntry?.images || [];
  const diffLabel = { easy: "Easy 🌟", medium: "Medium 🌟🌟", hard: "Hard 🌟🌟🌟" };
  const wordTitle = word.charAt(0).toUpperCase() + word.slice(1);

  let galleryHtml = "";
  if (imgs.length) {
    galleryHtml = `<div class="gallery-grid">${imgs.map(e =>
      galleryCardHtml(dailyCard(e, word, "en"), { name: wordTitle })
    ).join("")}</div>`;
  } else {
    galleryHtml = `<p class="gallery-empty">Today's coloring pages are being generated — check back in a few minutes, or
      <a href="/?s=1&q=${encodeURIComponent(word)}&d=easy" class="lp-cta-inline">generate your own ${wordTitle} now →</a></p>`;
  }

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8"/>
  <script>(function(){var t=localStorage.getItem('lalabuba-theme');if(t){document.documentElement.setAttribute('data-theme',t);}else if(window.matchMedia('(prefers-color-scheme: dark)').matches){document.documentElement.setAttribute('data-theme','dark');}})();</script>
  <meta name="viewport" content="width=device-width, initial-scale=1"/>
  <title>Today's Coloring Page: ${wordTitle} (${date}) | Lalabuba</title>
  <meta name="description" content="Today's free AI coloring page is: ${wordTitle}! Color it easy, medium, or hard — free, instant, no account needed."/>
  <link rel="canonical" href="https://lalabuba.com/coloring-pages/today/"/>
  <meta property="og:title" content="Today's Coloring Page: ${wordTitle}"/>
  <meta property="og:description" content="Free AI coloring page of the day: ${wordTitle}. Easy, medium, and hard difficulty. Color online or print!"/>
  <meta property="og:type" content="website"/>
  <meta property="og:url" content="https://lalabuba.com/coloring-pages/today/"/>
  <meta property="og:site_name" content="Lalabuba"/>
  <meta name="theme-color" content="#7c4dff"/>
  <link rel="icon" href="/favicon.svg" type="image/svg+xml"/>
  <link rel="icon" href="/favicon.png" type="image/png"/>
  <link rel="apple-touch-icon" href="/apple-touch-icon.png"/>
  <link rel="stylesheet" href="/css/legal.css?v=306"/>
  <link rel="stylesheet" href="/css/gallery.css?v=446"/>
  <script type="module" src="/js/lp-nav.js"></script>
  <script type="application/ld+json">{
    "@context":"https://schema.org","@type":"WebPage",
    "name":"Today's Coloring Page: ${wordTitle}",
    "description":"Daily free AI coloring page — ${wordTitle} — ${date}",
    "url":"https://lalabuba.com/coloring-pages/today/"
  }</script>
</head>
<body>
${buildNav({ lang: 'en', breadcrumbs: [{ href: '/coloring-pages/', label: 'Coloring Pages' }, { label: 'Today' }], hreflangMap: dailyHreflangMap('https://lalabuba.com/coloring-pages/today/', 'https://lalabuba.com/ausmalbilder/heute/') })}
<div class="lp-hero">
  <div class="lp-hero-inner">
    <span class="lp-hero-emoji">📅</span>
    <h1>Today's Coloring Page</h1>
    <p class="lp-hero-desc">Every day a new word, a new coloring adventure. Today it's: <strong>${wordTitle}</strong>!</p>
    <a href="/?s=1&q=${encodeURIComponent(word)}&d=easy" class="lp-cta">Generate your own ${wordTitle} →</a>
  </div>
</div>
<div class="legal-content">
  <section class="lp-section gallery-section">
    <h2 class="section-heading">${wordTitle} — ${date}</h2>
    <p class="section-sub">Pick a difficulty and start coloring, or generate a brand-new one.</p>
    ${galleryHtml}
  </section>
  <section class="lp-section">
    <h2 class="section-heading">Try Other Difficulties</h2>
    <div class="lp-diff-grid">
      ${["easy","medium","hard"].map(d => `<div class="lp-diff-card">
        <span class="lp-diff-emoji">${{easy:"🌟",medium:"🌟🌟",hard:"🌟🌟🌟"}[d]}</span>
        <h3>${d.charAt(0).toUpperCase()+d.slice(1)}</h3>
        <a href="/?s=1&q=${encodeURIComponent(word)}&d=${d}" class="lp-diff-link">Generate ${d} →</a>
      </div>`).join("")}
    </div>
  </section>
  ${topicNavSection("en")}
</div>
<footer class="legal-footer">
  <span>© 2026 Lalabuba</span>
  <span class="sep">·</span>
  <a href="/">App</a>
  <span class="sep">·</span>
  <a href="/coloring-pages/">Coloring Pages</a>
  <span class="sep">·</span>
  <a href="/features">Features</a>
  <span class="sep">·</span>
  <a href="/privacy">Privacy</a>
  <span class="sep">·</span>
  <a href="/contact">Contact</a>
</footer>
</body>
</html>`;
  serveHtml(res, html);
}

function serveDailyPage(res, date, word) {
  const entry = gallery.getDailyEntry(date);
  const wordTitle = word.charAt(0).toUpperCase() + word.slice(1);
  const imgs = entry?.images || [];

  let galleryHtml = "";
  if (imgs.length) {
    galleryHtml = `<div class="gallery-grid">${imgs.map(e =>
      galleryCardHtml(dailyCard(e, word, "en"), { name: wordTitle })
    ).join("")}</div>`;
  } else {
    galleryHtml = `<p class="gallery-empty">No saved coloring pages for this date yet. Try generating your own:
      <a href="/?s=1&q=${encodeURIComponent(word)}&d=easy" class="lp-cta-inline">Generate ${wordTitle} →</a></p>`;
  }

  const firstImg = imgs[0];
  const ogImage  = firstImg ? `https://lalabuba.com${firstImg.url}` : "https://lalabuba.com/og-image.png";
  const canonUrl  = `https://lalabuba.com/coloring-pages/daily/${date}-${word}/`;
  const deSlugDe  = gallery.DE_DAILY_WORDS[word];
  const deAltLink = deSlugDe ? `\n  <link rel="alternate" hreflang="de" href="https://lalabuba.com/ausmalbilder/taeglich/${date}-${deSlugDe}/"/>` : "";

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8"/>
  <script>(function(){var t=localStorage.getItem('lalabuba-theme');if(t){document.documentElement.setAttribute('data-theme',t);}else if(window.matchMedia('(prefers-color-scheme: dark)').matches){document.documentElement.setAttribute('data-theme','dark');}})();</script>
  <meta name="viewport" content="width=device-width, initial-scale=1"/>
  <title>Free ${wordTitle} Coloring Page (${date}) | Lalabuba</title>
  <meta name="description" content="Free printable ${wordTitle} coloring page from ${date}. Color online at easy, medium, or hard difficulty — no account needed."/>
  <link rel="canonical" href="${canonUrl}"/>
  <link rel="alternate" hreflang="en" href="${canonUrl}"/>
  <link rel="alternate" hreflang="x-default" href="${canonUrl}"/>${deAltLink}
  <meta property="og:title" content="${wordTitle} Coloring Page — ${date}"/>
  <meta property="og:description" content="Free AI ${wordTitle} coloring page. Easy, medium, and hard difficulty. Color online or print!"/>
  <meta property="og:type" content="website"/>
  <meta property="og:url" content="${canonUrl}"/>
  <meta property="og:image" content="${ogImage}"/>
  <meta property="og:site_name" content="Lalabuba"/>
  <meta name="theme-color" content="#7c4dff"/>
  <link rel="icon" href="/favicon.svg" type="image/svg+xml"/>
  <link rel="icon" href="/favicon.png" type="image/png"/>
  <link rel="apple-touch-icon" href="/apple-touch-icon.png"/>
  <link rel="stylesheet" href="/css/legal.css?v=306"/>
  <link rel="stylesheet" href="/css/gallery.css?v=446"/>
  <script type="module" src="/js/lp-nav.js"></script>
  <script type="application/ld+json">{
    "@context":"https://schema.org","@type":"WebPage",
    "name":"${wordTitle} Coloring Page — ${date}",
    "description":"Free AI ${wordTitle} coloring page from ${date}",
    "url":"${canonUrl}"
  }</script>
</head>
<body>
${buildNav({ lang: 'en', breadcrumbs: [{ href: '/coloring-pages/', label: 'Coloring Pages' }, { label: `${wordTitle} (${date})` }], hreflangMap: dailyHreflangMap(`https://lalabuba.com/coloring-pages/daily/${date}-${word}/`, deSlugDe ? `https://lalabuba.com/ausmalbilder/taeglich/${date}-${deSlugDe}/` : null) })}
<div class="lp-hero">
  <div class="lp-hero-inner">
    <span class="lp-hero-emoji">🖌️</span>
    <h1>${wordTitle} Coloring Page</h1>
    <p class="lp-hero-desc">Free printable ${wordTitle} coloring page — <strong>${date}</strong>. Pick a difficulty or generate your own!</p>
    <a href="/?s=1&q=${encodeURIComponent(word)}&d=easy" class="lp-cta">Generate your own ${wordTitle} →</a>
  </div>
</div>
<div class="legal-content">
  <section class="lp-section gallery-section">
    <h2 class="section-heading">${wordTitle} — ${date}</h2>
    ${galleryHtml}
  </section>
  <section class="lp-section">
    <h2 class="section-heading">Try Other Difficulties</h2>
    <div class="lp-diff-grid">
      ${["easy","medium","hard"].map(d => `<div class="lp-diff-card">
        <span class="lp-diff-emoji">${{easy:"🌟",medium:"🌟🌟",hard:"🌟🌟🌟"}[d]}</span>
        <h3>${d.charAt(0).toUpperCase()+d.slice(1)}</h3>
        <a href="/?s=1&q=${encodeURIComponent(word)}&d=${d}" class="lp-diff-link">Generate ${d} →</a>
      </div>`).join("")}
    </div>
  </section>
  ${topicNavSection("en")}
</div>
<footer class="legal-footer">
  <span>© 2026 Lalabuba</span>
  <span class="sep">·</span>
  <a href="/">App</a>
  <span class="sep">·</span>
  <a href="/coloring-pages/">Coloring Pages</a>
  <span class="sep">·</span>
  <a href="/features">Features</a>
  <span class="sep">·</span>
  <a href="/privacy">Privacy</a>
  <span class="sep">·</span>
  <a href="/contact">Contact</a>
</footer>
</body>
</html>`;
  serveHtml(res, html);
}

function serveI18nDailyPage(res, lang, date, enWord) {
  const cfg   = i18n.LANGS[lang];
  if (!cfg) return sendJson(res, 404, { error: 'Not found' });
  const { root, htmlLang, t } = cfg;
  const entry = gallery.getDailyEntry(date);
  const imgs  = entry?.images || [];
  const wordDisplay = enWord.split('-').map(w => w[0].toUpperCase() + w.slice(1)).join(' ');
  const canon = `https://lalabuba.com/${root}/${cfg.dailySlug}/${date}-${enWord}/`;
  const enCanon = `https://lalabuba.com/en/coloring-pages/daily/${date}-${enWord}/`;
  const deWord  = gallery.DE_DAILY_WORDS[enWord];
  const deCanon = deWord ? `https://lalabuba.com/de/ausmalbilder/taeglich/${date}-${deWord}/` : null;

  // Build hreflang for all 12 languages
  const hreflangs = [
    `  <link rel="alternate" hreflang="en" href="${enCanon}"/>`,
    `  <link rel="alternate" hreflang="x-default" href="${enCanon}"/>`,
    deCanon ? `  <link rel="alternate" hreflang="de" href="${deCanon}"/>` : '',
    `  <link rel="alternate" hreflang="${htmlLang}" href="${canon}"/>`,
    ...Object.entries(i18n.LANGS)
      .filter(([l, c]) => l !== lang && c.dailySlug)
      .map(([, c]) => `  <link rel="alternate" hreflang="${c.htmlLang}" href="https://lalabuba.com/${c.root}/${c.dailySlug}/${date}-${enWord}/"/>`),
  ].filter(Boolean).join('\n');

  let galleryHtml = '';
  if (imgs.length) {
    galleryHtml = `<div class="gallery-grid">${imgs.map(e =>
      galleryCardHtml(dailyCard(e, wordDisplay, lang), { name: wordDisplay })
    ).join('')}</div>`;
  } else {
    galleryHtml = `<p class="gallery-empty">${t.dailyCta(wordDisplay)} <a href="/?s=1&q=${encodeURIComponent(enWord)}&d=easy" class="lp-cta-inline">${t.dailyCta(wordDisplay)}</a></p>`;
  }

  const firstImg = imgs[0];
  const ogImage  = firstImg ? `https://lalabuba.com${firstImg.url}` : 'https://lalabuba.com/og-image.png';
  const html = `<!doctype html>
<html lang="${htmlLang}">
<head>
  <meta charset="utf-8"/>
  <script>(function(){var t=localStorage.getItem('lalabuba-theme');if(t){document.documentElement.setAttribute('data-theme',t);}else if(window.matchMedia('(prefers-color-scheme: dark)').matches){document.documentElement.setAttribute('data-theme','dark');}})();</script>
  <meta name="viewport" content="width=device-width, initial-scale=1"/>
  <title>${t.dailyTitle(wordDisplay, date)}</title>
  <meta name="description" content="${t.dailyDesc(wordDisplay, date)}"/>
  <link rel="canonical" href="${canon}"/>
${hreflangs}
  <meta property="og:title" content="${t.dailyTitle(wordDisplay, date)}"/>
  <meta property="og:description" content="${t.dailyDesc(wordDisplay, date)}"/>
  <meta property="og:type" content="website"/>
  <meta property="og:url" content="${canon}"/>
  <meta property="og:image" content="${ogImage}"/>
  <meta property="og:site_name" content="Lalabuba"/>
  <meta name="theme-color" content="#7c4dff"/>
  <link rel="icon" href="/favicon.svg" type="image/svg+xml"/>
  <link rel="icon" href="/favicon.png" type="image/png"/>
  <link rel="apple-touch-icon" href="/apple-touch-icon.png"/>
  <link rel="stylesheet" href="/css/legal.css?v=306"/>
  <link rel="stylesheet" href="/css/gallery.css?v=446"/>
  <script type="module" src="/js/lp-nav.js"></script>
</head>
<body>
${buildNav({ lang, breadcrumbs: [{ href: `/${root}/`, label: t.imageHubLabel }, { label: `${wordDisplay} (${date})` }], hreflangMap: { en: enCanon, [lang]: canon } })}
<div class="lp-hero">
  <div class="lp-hero-inner">
    <span class="lp-hero-emoji">🖌️</span>
    <h1>${wordDisplay} — ${t.dailyLabel}</h1>
    <p class="lp-hero-desc">${t.dailyDesc(wordDisplay, date)}</p>
    <a href="/?s=1&q=${encodeURIComponent(enWord)}&d=easy" class="lp-cta">${t.dailyCta(wordDisplay)}</a>
  </div>
</div>
<div class="legal-content">
  <section class="lp-section gallery-section">
    <h2 class="section-heading">${wordDisplay} — ${date}</h2>
    ${galleryHtml}
  </section>
  ${topicNavSection(lang)}
</div>
<footer class="legal-footer">
  ${(t.footerLinks(root) || []).map(([href, label]) => `<a href="${href}">${label}</a>`).join('<span class="sep">·</span>')}
</footer>
</body>
</html>`;
  serveHtml(res, html);
}

function serveGermanDailyPage(res, date, deWord) {
  const entry      = gallery.getDailyEntry(date);
  const enWord     = gallery.getDailyWordForDate(date);
  const deDisplay  = deWord.charAt(0).toUpperCase() + deWord.slice(1);
  const imgs       = entry?.images || [];
  const deCanon    = `https://lalabuba.com/ausmalbilder/taeglich/${date}-${deWord}/`;
  const enUrl      = `https://lalabuba.com/coloring-pages/daily/${date}-${enWord}/`;

  let galleryHtml = "";
  if (imgs.length) {
    galleryHtml = `<div class="gallery-grid">${imgs.map(e =>
      galleryCardHtml(dailyCard(e, deDisplay, "de"), { name: deDisplay }, { colorThis: 'Ausmalen →' })
    ).join("")}</div>`;
  } else {
    galleryHtml = `<p class="gallery-empty">Das Ausmalbild für dieses Datum ist noch nicht verfügbar. <a href="/?s=1&q=${encodeURIComponent(deDisplay)}&d=easy" class="lp-cta-inline">Jetzt ${deDisplay} erstellen →</a></p>`;
  }

  const firstImg = imgs[0];
  const ogImage  = firstImg ? `https://lalabuba.com${firstImg.url}` : "https://lalabuba.com/og-image.png";


  const html = `<!doctype html>
<html lang="de">
<head>
  <meta charset="utf-8"/>
  <script>(function(){var t=localStorage.getItem('lalabuba-theme');if(t){document.documentElement.setAttribute('data-theme',t);}else if(window.matchMedia('(prefers-color-scheme: dark)').matches){document.documentElement.setAttribute('data-theme','dark');}})();</script>
  <meta name="viewport" content="width=device-width, initial-scale=1"/>
  <title>Kostenloses ${deDisplay} Ausmalbild (${date}) | Lalabuba</title>
  <meta name="description" content="Kostenloses ${deDisplay} Ausmalbild zum Ausdrucken vom ${date}. Online ausmalen in leicht, mittel oder schwer — kostenlos, sofort, ohne Anmeldung."/>
  <link rel="canonical" href="${deCanon}"/>
  <link rel="alternate" hreflang="de" href="${deCanon}"/>
  <link rel="alternate" hreflang="en" href="${enUrl}"/>
  <link rel="alternate" hreflang="x-default" href="${enUrl}"/>
  <meta property="og:title" content="${deDisplay} Ausmalbild — ${date}"/>
  <meta property="og:description" content="Kostenloses KI-${deDisplay}-Ausmalbild. Leicht, mittel und schwer. Online ausmalen oder ausdrucken!"/>
  <meta property="og:type" content="website"/>
  <meta property="og:url" content="${deCanon}"/>
  <meta property="og:image" content="${ogImage}"/>
  <meta property="og:site_name" content="Lalabuba"/>
  <meta name="theme-color" content="#7c4dff"/>
  <link rel="icon" href="/favicon.svg" type="image/svg+xml"/>
  <link rel="icon" href="/favicon.png" type="image/png"/>
  <link rel="apple-touch-icon" href="/apple-touch-icon.png"/>
  <link rel="stylesheet" href="/css/legal.css?v=306"/>
  <link rel="stylesheet" href="/css/gallery.css?v=446"/>
  <script type="module" src="/js/lp-nav.js"></script>
  <script type="application/ld+json">{
    "@context":"https://schema.org","@type":"WebPage",
    "name":"${deDisplay} Ausmalbild — ${date}",
    "description":"Kostenloses KI-${deDisplay}-Ausmalbild vom ${date}",
    "url":"${deCanon}"
  }</script>
</head>
<body>
${buildNav({ lang: 'de', breadcrumbs: [{ href: '/ausmalbilder/', label: 'Ausmalbilder' }, { label: `${deDisplay} (${date})` }], hreflangMap: dailyHreflangMap(`https://lalabuba.com/coloring-pages/daily/${date}-${enWord}/`, `https://lalabuba.com/ausmalbilder/taeglich/${date}-${deWord}/`) })}
<div class="lp-hero">
  <div class="lp-hero-inner">
    <span class="lp-hero-emoji">🖌️</span>
    <h1>${deDisplay} Ausmalbild</h1>
    <p class="lp-hero-desc">Kostenloses ${deDisplay}-Ausmalbild vom <strong>${date}</strong>. Wähle eine Schwierigkeit oder erstelle dein eigenes!</p>
    <a href="/?s=1&q=${encodeURIComponent(deDisplay)}&d=easy" class="lp-cta">Eigenes ${deDisplay} erstellen →</a>
  </div>
</div>
<div class="legal-content">
  <section class="lp-section gallery-section">
    <h2 class="section-heading">${deDisplay} — ${date}</h2>
    ${galleryHtml}
  </section>
  <section class="lp-section">
    <h2 class="section-heading">Schwierigkeitsgrad wählen</h2>
    <div class="lp-diff-grid">
      ${[["easy","Leicht","🌟"],["medium","Mittel","🌟🌟"],["hard","Schwer","🌟🌟🌟"]].map(([d,dDE,stars]) =>
        `<div class="lp-diff-card"><span class="lp-diff-emoji">${stars}</span><h3>${dDE}</h3><a href="/?s=1&q=${encodeURIComponent(deDisplay)}&d=${d}" class="lp-diff-link">${dDE} erstellen →</a></div>`
      ).join("")}
    </div>
  </section>
  ${topicNavSection("de")}
</div>
<footer class="legal-footer">
  <span>© 2026 Lalabuba</span>
  <span class="sep">·</span><a href="/">App</a>
  <span class="sep">·</span><a href="/ausmalbilder/">Ausmalbilder</a>
  <span class="sep">·</span><a href="/features">Features</a>
  <span class="sep">·</span><a href="/privacy">Datenschutz</a>
  <span class="sep">·</span><a href="/contact">Kontakt</a>
</footer>
</body>
</html>`;
  serveHtml(res, html);
}

const ADMIN_SITE = { name: "Lalabuba Admin", base: "/admin", backHref: "/", backLabel: "← lalabuba.com", limits: adminAuth.limits };

// The address the visitor typed, carried through the code form so the page can
// keep showing it after a wrong code. Only ever echoed back to that visitor.
function otpEmail(params) {
  const email = (params.get("email") || "").trim().slice(0, 254);
  return email.includes("@") ? email : "";
}

async function handleAdmin(req, res, p) {
  res.setHeader("X-Robots-Tag", "noindex, nofollow");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("X-Frame-Options", "DENY");
  const isHttps = String(req.headers["x-forwarded-proto"] || "").startsWith("https");
  const ip = adminAuth.clientIp(req);
  const page = (status, html) => { res.writeHead(status, { "Content-Type": "text/html; charset=utf-8" }); res.end(html); };
  const redirect = (to, cookies) => {
    if (cookies) res.setHeader("Set-Cookie", cookies);
    res.writeHead(302, { Location: to }); res.end();
  };
  const formBody = () => new Promise((resolve) => {
    let body = "";
    req.on("data", (c) => { body += c; if (body.length > 4096) body = body.slice(0, 4096); });
    req.on("end", () => resolve(new URLSearchParams(body)));
  });
  const route = p.replace(/\/+$/, "") || "/admin";
  // Marks this browser as the team's for 400 days, so its own visits and
  // drawings never count as users on /admin/stats (lib/usage.js isInternal).
  const internalCookie = `${usage.INTERNAL_COOKIE}=1; Path=/; Max-Age=34560000; HttpOnly; SameSite=Lax${isHttps ? "; Secure" : ""}`;

  if (route === "/admin" && req.method === "GET") return redirect("/admin/stats");

  if (route === "/admin/stats" && req.method === "GET") {
    if (!adminAuth.isAuthenticated(req)) return redirect("/admin/login");
    res.setHeader("Set-Cookie", internalCookie);
    return page(200, renderAdminStatsPage());
  }

  if (route === "/admin/login") {
    if (req.method === "GET") return page(200, renderLoginPage({ site: ADMIN_SITE }));
    if (req.method === "POST") {
      if (await adminAuth.isSendLimited(ip)) return page(429, renderLoginPage({ rateLimited: true, site: ADMIN_SITE }));
      const params = await formBody();
      const email = (params.get("email") || "").trim().toLowerCase();
      if (!(await adminAuth.verifyTurnstile(params.get("cf-turnstile-response") || "", ip))) {
        return page(403, renderLoginPage({ botCheckFailed: true, site: ADMIN_SITE }));
      }
      // Identical page, cookie and timing for unknown emails — the allowlist can't be probed.
      await adminAuth.recordSend(ip);
      const state = adminAuth.beginLogin(email, (to, code) => sendOtp(to, code, "en"));
      res.setHeader("Set-Cookie", adminAuth.otpCookieHeader(state, isHttps));
      return page(200, renderOtpPage({ email, site: ADMIN_SITE }));
    }
  }

  if (route === "/admin/verify" && req.method === "POST") {
    const params = await formBody();
    const email = otpEmail(params);
    if (await adminAuth.isVerifyLimited(ip)) return page(429, renderOtpPage({ email, rateLimited: true, site: ADMIN_SITE }));
    const code = (params.get("code") || "").replace(/\D/g, "").slice(0, 6);
    const tag = adminAuth.validateOtp(code, adminAuth.getOtpCookie(req));
    if (tag) {
      await adminAuth.clearVerifyFails(ip);
      console.warn(`[admin] login ok from ${ip}`);
      return redirect("/admin/stats", [adminAuth.sessionCookieHeader(adminAuth.generateSession(tag), isHttps), adminAuth.clearOtpCookieHeader(), internalCookie]);
    }
    await adminAuth.recordVerifyFail(ip);
    return page(401, renderOtpPage({ email, error: true, site: ADMIN_SITE }));
  }

  // One-time sign-in link from scripts/admin-link.sh (root on the server only).
  // GET serves a tiny page that moves the #token into a POST body — the token
  // is never in a URL the server, Cloudflare or a Referer header sees.
  if (route === "/admin/link") {
    if (req.method === "GET") {
      return page(200, `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Lalabuba Admin</title>
<body style="font-family:system-ui;background:#111;color:#eee;display:grid;place-items:center;min-height:100vh;margin:0">
<form method="post" action="/admin/link"><input type="hidden" name="t"><p id="m">Signing in…</p></form>
<script>var t=location.hash.slice(1);history.replaceState(null,"",location.pathname);
if(t){document.forms[0].t.value=t;document.forms[0].submit()}else{document.getElementById("m").textContent="This link is incomplete."}</script>`);
    }
    if (req.method === "POST") {
      if (await adminAuth.isVerifyLimited(ip)) return page(429, renderOtpPage({ rateLimited: true, site: ADMIN_SITE }));
      const tag = await adminAuth.redeemLink((await formBody()).get("t"));
      if (tag) {
        console.warn(`[admin] one-time link redeemed from ${ip}`);
        return redirect("/admin/stats", [adminAuth.sessionCookieHeader(adminAuth.generateSession(tag, 3600), isHttps), internalCookie]);
      }
      await adminAuth.recordVerifyFail(ip);
      console.warn(`[admin] one-time link rejected from ${ip}`);
      return page(401, `<!doctype html><meta charset="utf-8"><title>Lalabuba Admin</title><p style="font-family:system-ui">This sign-in link has expired or was already used. <a href="/admin/login">Sign in</a></p>`);
    }
  }

  if (route === "/admin/logout" && req.method === "GET") {
    return redirect("/admin/login", [adminAuth.clearSessionCookieHeader(), adminAuth.clearOtpCookieHeader()]);
  }

  return sendJson(res, 404, { error: "Not found" });
}

const server = http.createServer(async (req, res) => {
  enhanceRes(res);
  let parsedUrl;
  try { parsedUrl = new URL(req.url, `http://${req.headers.host || "localhost"}`); }
  catch { return sendJson(res, 400, { error: "Bad request" }); }
  const p = parsedUrl.pathname;

  // Health check (used by the Docker/Swarm healthcheck + deploy script).
  // Now also a READINESS check: it validates that critical secrets, when set,
  // are well-formed. A corrupted TURNSTILE_SECRET_KEY / CF_ACCOUNT_ID (the
  // migration "\n" bug) previously sailed through every health gate because this
  // returned ok unconditionally — so a broken bot check reached production. A
  // malformed secret now fails the health check, so the deploy/rollback catches it.
  if (p === "/api/health") {
    const bad = malformedSecrets();
    if (bad.length) return sendJson(res, 503, { status: "degraded", malformed: bad });
    return sendJson(res, 200, { status: "ok" });
  }

  // Load shedding (lib/load-guard.js): while the event loop is stalled, crawler
  // page GETs get a fast 503 + Retry-After so drawings and /api/health still answer.
  if (loadGuard.shouldShed(req)) return loadGuard.sendShed(res);

  // Sitemaps: built from the live picture library (lib/sitemap.js). /sitemap.xml and
  // /sitemap-images.xml are indexes; the per-language files live under /sitemaps/.
  // Built in a worker thread (a build is ~17 MB and held the loop ~1.2 s inline).
  const smChild = /^\/sitemaps\/((?:pages|images)-[a-z]{2}\.xml)$/.exec(p);
  if ((smChild || p === "/sitemap.xml" || p === "/sitemap-images.xml") && (req.method === "GET" || req.method === "HEAD")) {
    let sm;
    try { sm = await require("./lib/sitemap").getSitemaps(); }
    catch (err) {
      console.error("[sitemap] build failed:", err.message);
      res.writeHead(503, { "Content-Type": "text/plain; charset=utf-8", "Retry-After": "60", "Cache-Control": "no-store" });
      return res.end("Sitemap temporarily unavailable.");
    }
    const xml = smChild ? sm.files[smChild[1]] : p === "/sitemap.xml" ? sm.index : sm.imageIndex;
    if (!xml) return sendJson(res, 404, { error: "Not found" });
    res.writeHead(200, { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "public, max-age=3600" });
    return res.end(req.method === "HEAD" ? undefined : xml);
  }

  // Deep health check: actually generates a test image and validates quality.
  // Protected by GALLERY_ADMIN_KEY. Cached 10 min to avoid burning credits.
  if (p === "/api/health-deep") {
    enhanceRes(res);
    return healthDeepHandler(req, res);
  }

  // API routes — dispatch to the shared handlers.
  if (p === "/api/generate-image" || p === "/api/contact" || p === "/api/feedback") {
    if (req.method === "POST") {
      try { req.body = await readJsonBody(req); }
      catch (e) { return res.status(400).json({ error: e.message || "Invalid JSON body." }); }
    } else {
      req.body = {};
    }
    const handler = p === "/api/contact" ? contactHandler : p === "/api/feedback" ? feedbackHandler : generateHandler;
    try {
      await handler(req, res);
    } catch (err) {
      console.error("handler error:", err && err.message ? err.message : err);
      if (!res.headersSent) res.status(500).json({ error: "Something went wrong — please try again." });
    }
    return;
  }

  // Today's picture + tomorrow's teaser (growth plan R2); date = the child's local day.
  if (p === "/api/daily-picture" && req.method === "GET") {
    const LANGS = ["en", "de", "ru", "fr", "es", "pt", "it", "nl", "pl", "tr", "zh", "hi"];
    const lang = LANGS.includes(parsedUrl.searchParams.get("lang")) ? parsedUrl.searchParams.get("lang") : "en";
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Cache-Control", "public, max-age=600");
    res.setHeader("Access-Control-Allow-Origin", "*");
    return res.end(JSON.stringify(require("./lib/daily-picture").daily(lang, parsedUrl.searchParams.get("date"))));
  }

  // Seasonal theme of the home screen: advent | winter | null (lib/season.js).
  if (p === "/api/season" && req.method === "GET") {
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Cache-Control", "public, max-age=300");
    res.setHeader("Access-Control-Allow-Origin", "*");
    return res.end(JSON.stringify(require("./lib/season").info(parsedUrl.searchParams.get("lang") || "en")));
  }

  // Advent calendar doors (growth plan R1): reviewed library pictures, labels in ?lang.
  if (p === "/api/advent" && req.method === "GET") {
    const LANGS = ["en", "de", "ru", "fr", "es", "pt", "it", "nl", "pl", "tr", "zh", "hi"];
    const lang = LANGS.includes(parsedUrl.searchParams.get("lang")) ? parsedUrl.searchParams.get("lang") : "en";
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Cache-Control", "public, max-age=3600");
    res.setHeader("Access-Control-Allow-Origin", "*");
    return res.end(JSON.stringify(require("./lib/advent").doors(lang)));
  }

  // First-party usage events (web beacon + apps) → lib/usage.js.
  if (p === "/api/t") {
    if (req.method === "POST") {
      try { req.body = await readJsonBody(req, 32_768); }
      catch { res.statusCode = 400; return res.end(); }
    }
    return trackHandler(req, res);
  }
  if (p === "/api/admin/stats") {
    return require("./api/admin/stats")(req, res, parsedUrl);
  }

  // ── /admin — confidential dashboard, email-OTP login (lib/admin-auth.js) ──
  if (p === "/admin" || p.startsWith("/admin/")) {
    return handleAdmin(req, res, p);
  }

  // ── Drawing model config ──────────────────────────────────────────────────
  if (p === "/api/drawing-config") {
    return require("./api/drawing-config")(req, res);
  }
  if (p === "/api/admin/drawing-config") {
    return require("./api/admin/drawing-config")(req, res);
  }
  if (p === "/api/admin/parent-pack") return require("./api/admin/parent-pack")(req, res);
  if (p === "/api/admin/library-review") {
    return require("./api/admin/library-review")(req, res);
  }
  if (p === "/api/admin/content-reports") {
    return require("./api/admin/content-reports")(req, res);
  }
  if (p === "/api/admin/security") {
    return require("./api/admin/security")(req, res);
  }

  // ── Challenge link preview card (lib/challenge-preview.js) ──
  const ogCardMatch = p.match(/^\/img\/og\/([A-Za-z0-9_-]+\.png)$/);
  if (ogCardMatch && req.method === "GET") {
    try {
      const buf = await challengePreview.card(ogCardMatch[1]);
      if (!buf) return sendJson(res, 404, { error: "Image not found" });
      res.writeHead(200, { "Content-Type": "image/png", "Cache-Control": "public, max-age=604800" });
      return res.end(buf);
    } catch (e) {
      console.error("[og-card]", e.message);
      return sendJson(res, 404, { error: "Image not found" });
    }
  }

  // ── Descriptive library picture URLs (lib/image-names.js) → the stored file ──
  const seoImgMatch = p.match(/^\/img\/p\/([a-z0-9-]+)\/([a-z0-9-]+\.(?:png|jpe?g))$/);
  if (seoImgMatch && req.method === "GET") {
    const e = imageNames.resolve(seoImgMatch[1], seoImgMatch[2]);
    const file = e && /^\/img\/g\/([A-Za-z0-9_.-]+)$/.exec(e.url);
    if (!file) return sendJson(res, 404, { error: "Image not found" });
    // One address per picture: a second name for the same picture (it became the topic's
    // lead picture) moves to the current one, so Google Images counts it once. Cached for
    // a day only, because the lead picture can change.
    const current = imageNames.currentUrl(seoImgMatch[1], e, p);
    if (current && current !== p) {
      res.writeHead(301, { Location: current, "Cache-Control": "public, max-age=86400" });
      return res.end();
    }
    try {
      const buf = fs.readFileSync(require("./lib/image-opt").servePath(file[1]));
      res.writeHead(200, { "Content-Type": /\.jpe?g$/i.test(file[1]) ? "image/jpeg" : "image/png", "Cache-Control": "public, max-age=604800" });
      return res.end(buf);
    } catch {
      return sendJson(res, 404, { error: "Image not found" });
    }
  }

  // ── Serve generated images (coloring shares + gallery + community shared) ──
  const imgMatch = p.match(/^\/img\/(c|g|s)\/([A-Za-z0-9_.-]+)$/);
  if (imgMatch && req.method === "GET") {
    const imgPath = path.join(__dirname, "data", "images", imgMatch[1], imgMatch[2]);
    try {
      const buf = fs.readFileSync(imgPath);
      const ext = path.extname(imgMatch[2]).toLowerCase();
      const ct  = (ext === ".jpg" || ext === ".jpeg") ? "image/jpeg" : "image/png";
      res.writeHead(200, { "Content-Type": ct, "Cache-Control": "public, max-age=604800, immutable" });
      res.end(buf);
    } catch {
      return sendJson(res, 404, { error: "Image not found" });
    }
    return;
  }

  // ── Gallery API ────────────────────────────────────────────────────────────
  // Evergreen topics (seasonal ones are DE-web-only) with names in the app's language.
  if (p === "/api/gallery/topics" && req.method === "GET") {
    const lang = parsedUrl.searchParams.get("lang") || "en";
    const topics = gallery.TOPICS.filter(id => !gallery.TOPIC_META[id].seasonal && gallery.hasImages(id))
      .map(id => ({ id, emoji: gallery.TOPIC_META[id].emoji, name: topicDisplayName(lang, id) }));
    return sendJson(res, 200, { topics });
  }

  if (p === "/api/gallery" && req.method === "GET") {
    const topic      = parsedUrl.searchParams.get("topic");
    const difficulty = parsedUrl.searchParams.get("difficulty");
    // ?lang= adds a localised `label` to each entry (app Explore grid)
    const lang       = parsedUrl.searchParams.get("lang");
    const labelled   = (list) => lang ? list.map(e => ({ ...e, label: gallery.subjectLabel(lang, e.subject) })) : list;
    if (topic && difficulty) {
      return sendJson(res, 200, { images: labelled(gallery.getImages(topic, difficulty)) });
    }
    if (topic) {
      const all = gallery.getAllForTopic(topic);
      return sendJson(res, 200, { easy: labelled(all.easy), medium: labelled(all.medium), hard: labelled(all.hard) });
    }
    return sendJson(res, 400, { error: "topic required" });
  }

  // Admin: generate gallery images. Requires GALLERY_ADMIN_KEY header matching env.
  if (p === "/api/gallery/generate" && req.method === "POST") {
    const adminKey = process.env.GALLERY_ADMIN_KEY;
    if (!adminKey || req.headers["x-admin-key"] !== adminKey) {
      return sendJson(res, 403, { error: "Forbidden" });
    }
    let body;
    try { body = await readJsonBody(req); } catch { body = {}; }
    const topic      = gallery.TOPICS.includes(body.topic) ? body.topic : null;
    const difficulty = gallery.DIFFICULTIES.includes(body.difficulty) ? body.difficulty : null;
    const subject    = typeof body.subject === "string" && body.subject.trim() ? body.subject.trim() : null;
    if (!topic || !difficulty || !subject) {
      return sendJson(res, 400, { error: "topic, difficulty, subject required" });
    }
    // Populate scripts call this in loops: a bulk job (deepinfra-budget).
    const budget = require("./lib/deepinfra-budget");
    try {
      const entry = await budget.runBulk("gallery-generate", { capUsd: 0.25, ttlSec: 3600 }, async () => {
        const { url } = await gallery.generateAndUpload(subject, difficulty, `${topic}-${difficulty}`);
        return gallery.addToGallery(topic, difficulty, subject, url);
      });
      return sendJson(res, 200, { ok: true, entry });
    } catch (err) {
      if (err instanceof budget.BulkPausedError) return sendJson(res, 503, { paused: err.message });
      console.error("gallery generate error:", err.message);
      return sendJson(res, 500, { error: err.message });
    }
  }

  // Admin: generate today's daily page images.
  if (p === "/api/gallery/generate-daily" && req.method === "POST") {
    const adminKey = process.env.GALLERY_ADMIN_KEY;
    if (!adminKey || req.headers["x-admin-key"] !== adminKey) {
      return sendJson(res, 403, { error: "Forbidden" });
    }
    // Fills the review buffer: every missing difficulty from today to
    // today + BUFFER_DAYS - 1, soonest first, at most `max` pictures per call.
    // Pictures wait for review; until one is approved the daily pages show
    // library stand-ins (gallery.getDailyEntry).
    let body;
    try { body = await readJsonBody(req); } catch { body = {}; }
    const max  = Math.min(Math.max(parseInt(body.max) || 6, 1), 21);
    const gaps = gallery.dailyGaps().slice(0, max);
    const results = [];
    // Bulk job: pauses below the children's reserve; capped DeepInfra tokens.
    const budget = require("./lib/deepinfra-budget");
    try {
      await budget.runBulk("daily-buffer", { capUsd: 0.5 }, async () => {
        for (const g of gaps) {
          await budget.checkpoint();
          try {
            const { url } = await gallery.generateAndUpload(g.word, g.difficulty, `daily-${g.difficulty}`);
            await gallery.addDailyImage(g.word, g.difficulty, url, g.date);
            results.push({ ...g, url });
          } catch (err) {
            if (err instanceof budget.BulkPausedError) throw err;
            results.push({ ...g, error: err.message });
          }
        }
      });
    } catch (err) {
      if (!(err instanceof budget.BulkPausedError)) throw err;
      console.warn("[generate-daily]", err.message);
      return sendJson(res, 503, { paused: err.message, results, buffer: gallery.dailyBuffer() });
    }
    return sendJson(res, 200, { results, buffer: gallery.dailyBuffer() });
  }

  // Admin: top up gallery — generates up to `batch` images for slots below `target`.
  // Cycles through TOPIC_META subjects so no external subject list needed.
  if (p === "/api/gallery/topup" && req.method === "POST") {
    const adminKey = process.env.GALLERY_ADMIN_KEY;
    if (!adminKey || req.headers["x-admin-key"] !== adminKey) {
      return sendJson(res, 403, { error: "Forbidden" });
    }
    let body;
    try { body = await readJsonBody(req); } catch { body = {}; }
    const target = Math.min(parseInt(body.target) || 4, gallery.MAX_PER_SLOT || 9);
    const batch  = Math.min(parseInt(body.batch)  || 3, 10);

    const results = [];
    let generated = 0;
    const budget = require("./lib/deepinfra-budget");
    try { await budget.runBulk("gallery-topup", { capUsd: 0.5 }, async () => {
    outer: for (const topic of gallery.TOPICS) {
      for (const diff of gallery.DIFFICULTIES) {
        if (generated >= batch) break outer;
        // Pending pictures count: a slot waiting for review is not refilled.
        const have     = gallery.slotCount(topic, diff);
        if (have >= target) continue;
        const subjects = gallery.TOPIC_META[topic].subjects;
        const subject  = subjects[have % subjects.length];
        await budget.checkpoint();
        try {
          const { url } = await gallery.generateAndUpload(subject, diff, `${topic}-${diff}`);
          const entry   = await gallery.addToGallery(topic, diff, subject, url);
          results.push({ topic, diff, url, ok: true });
          generated++;
        } catch (err) {
          if (err instanceof budget.BulkPausedError) throw err;
          console.error(`topup error ${topic}/${diff}:`, err.message);
          results.push({ topic, diff, error: err.message });
        }
      }
    }
    }); } catch (err) {
      if (!(err instanceof budget.BulkPausedError)) throw err;
      console.warn("[topup]", err.message);
      return sendJson(res, 503, { paused: err.message, generated, target, results });
    }
    return sendJson(res, 200, { generated, target, results });
  }

  // ── Auth API ───────────────────────────────────────────────────────────────
  if (p.startsWith("/api/auth/")) {
    if (req.method !== "GET" && req.method !== "OPTIONS") {
      try { req.body = await readJsonBody(req, 64_000); }
      catch (e) { return res.status(400).json({ error: e.message || "Invalid JSON body." }); }
    } else {
      req.body = {};
    }
    return authRouter(req, res, p);
  }

  // ── Community API ──────────────────────────────────────────────────────────
  if (p.startsWith("/api/community/")) {
    req.query = Object.fromEntries(parsedUrl.searchParams);
    if (req.method !== "GET" && req.method !== "OPTIONS") {
      // Community artwork uploads are up to 900KB image (~1.3MB base64 in JSON).
      const bodyLimit = p === "/api/community/artwork" ? 2_000_000 : 1_000_000;
      try { req.body = await readJsonBody(req, bodyLimit); }
      catch (e) { return res.status(400).json({ error: e.message || "Invalid JSON body." }); }
    } else {
      req.body = {};
    }
    return communityRouter(req, res, p);
  }

  // ── /docs routes ──────────────────────────────────────────────────────────
  // All /docs responses get noindex + no-cache so crawlers and CDN never serve them.
  if (p.startsWith("/docs")) {
    res.setHeader("X-Robots-Tag", "noindex, nofollow");
    res.setHeader("Cache-Control", "no-store");

    const isHttps = req.headers["x-forwarded-proto"] === "https" || req.headers["x-forwarded-proto"] === "https,https";
    const ip      = docsAuth.clientIp(req);

    function serveHtmlDoc(status, html) {
      res.writeHead(status, { "Content-Type": "text/html; charset=utf-8" });
      res.end(html);
    }

    function readPostBody() {
      return new Promise(resolve => {
        let body = "";
        req.on("data", c => { body += c; if (body.length > 4096) body = body.slice(0, 4096); });
        req.on("end", () => resolve(body));
      });
    }

    // Serve screenshots for the docs page (only if authenticated — images may show internal UI)
    if (p.startsWith("/docs/screenshots/")) {
      if (!docsAuth.isAuthenticated(req)) { sendJson(res, 403, { error: "Forbidden" }); return; }
      const fname   = path.basename(p);
      const imgPath = path.join(__dirname, "store_assets", "final", fname);
      try {
        const buf = fs.readFileSync(imgPath);
        res.writeHead(200, { "Content-Type": "image/png", "Cache-Control": "private, max-age=600" });
        res.end(buf);
      } catch { sendJson(res, 404, { error: "Not found" }); }
      return;
    }

    // GET /docs → public doc (no auth required)
    if ((p === "/docs" || p === "/docs/") && req.method === "GET") {
      serveHtmlDoc(200, renderDocsPage({ internal: false }));
      return;
    }

    // GET /docs/internal → full doc (auth required)
    if ((p === "/docs/internal" || p === "/docs/internal/") && req.method === "GET") {
      // Share token in query string: sets session cookie then redirects to clean URL
      const shareToken = parsedUrl.searchParams.get("t");
      if (shareToken && docsAuth.validateShareToken(shareToken)) {
        res.setHeader("Set-Cookie", docsAuth.sessionCookieHeader(docsAuth.generateSession(), isHttps));
        res.writeHead(302, { Location: "/docs/internal" });
        res.end();
        return;
      }
      if (docsAuth.isAuthenticated(req)) {
        serveHtmlDoc(200, renderDocsPage({ internal: true }));
        return;
      }
      res.writeHead(302, { Location: "/docs/login" });
      res.end();
      return;
    }

    // GET /docs/login → email form
    // POST /docs/login → validate email + Turnstile, send OTP
    if (p === "/docs/login" || p === "/docs/login/") {
      if (req.method === "GET") {
        serveHtmlDoc(200, renderLoginPage());
        return;
      }
      if (req.method === "POST") {
        if (await docsAuth.isSendLimited(ip)) {
          serveHtmlDoc(429, renderLoginPage({ rateLimited: true }));
          return;
        }
        const body   = await readPostBody();
        const params = new URLSearchParams(body);
        const email  = (params.get("email") || "").trim().toLowerCase();
        const cfToken = params.get("cf-turnstile-response") || "";

        // Turnstile check first (before revealing whether email is valid)
        const turnstileOk = await docsAuth.verifyTurnstile(cfToken, ip);
        if (!turnstileOk) {
          serveHtmlDoc(403, renderLoginPage({ botCheckFailed: true }));
          return;
        }

        // Identical page, cookie and timing for unknown emails — the allowlist can't be probed.
        await docsAuth.recordSend(ip);
        const state = docsAuth.beginLogin(email, (to, code) => sendOtp(to, code, "en"));
        res.setHeader("Set-Cookie", docsAuth.otpCookieHeader(state, isHttps));
        serveHtmlDoc(200, renderOtpPage({ email }));
        return;
      }
    }

    // POST /docs/verify → validate OTP, issue session
    if ((p === "/docs/verify" || p === "/docs/verify/") && req.method === "POST") {
      const body      = await readPostBody();
      const params    = new URLSearchParams(body);
      const email     = otpEmail(params);
      if (await docsAuth.isVerifyLimited(ip)) {
        serveHtmlDoc(429, renderOtpPage({ email, rateLimited: true }));
        return;
      }
      const code      = (params.get("code") || "").replace(/\D/g, "").slice(0, 6);
      const otpState  = docsAuth.getOtpCookie(req);

      const tag = docsAuth.validateOtp(code, otpState);
      if (tag) {
        await docsAuth.clearVerifyFails(ip);
        res.setHeader("Set-Cookie", [
          docsAuth.sessionCookieHeader(docsAuth.generateSession(tag), isHttps),
          docsAuth.clearOtpCookieHeader(),
        ]);
        res.writeHead(302, { Location: "/docs/internal" });
        res.end();
      } else {
        await docsAuth.recordVerifyFail(ip);
        serveHtmlDoc(401, renderOtpPage({ email, error: true }));
      }
      return;
    }

    // GET /docs/logout → clear session + OTP cookie
    if (p === "/docs/logout" && req.method === "GET") {
      res.setHeader("Set-Cookie", [docsAuth.clearSessionCookieHeader(), docsAuth.clearOtpCookieHeader()]);
      res.writeHead(302, { Location: "/docs" });
      res.end();
      return;
    }

    // GET /docs/token?h=N → generate a share link (requires active session)
    if (p === "/docs/token" && req.method === "GET") {
      if (!docsAuth.isAuthenticated(req)) {
        res.writeHead(302, { Location: "/docs/login" });
        res.end();
        return;
      }
      const hours     = Math.min(parseFloat(parsedUrl.searchParams.get("h") || "24"), 720);
      const { token } = docsAuth.generateShareToken(hours);
      const expDate   = new Date((Math.floor(Date.now() / 1000) + Math.round(hours * 3600)) * 1000).toUTCString();
      const link      = `https://lalabuba.com/docs/internal?t=${encodeURIComponent(token)}`;
      res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
      res.end(`Share link (valid ${hours}h until ${expDate}):\n\n${link}\n`);
      return;
    }

    sendJson(res, 404, { error: "Not found" });
    return;
  }

  // Weekly parent pack (growth plan R4): /<hub>/pack/<week>/, /parent-pack/*, /api/parent-pack/*.
  if (/(^|\/)(parent-)?pack\//.test(p)) {
    try { if (await parentPackRoutes(req, res, p, parsedUrl, { serveHtml })) return; }
    catch (err) {
      console.error("[parent-pack]", err.message);
      if (!res.headersSent) sendJson(res, 500, { error: "Internal server error" });
      return;
    }
  }

  if (req.method === "GET") {
    // /challenge — Flutter QR codes link here; redirect to web share format.
    if (p === "/challenge") {
      const subject = parsedUrl.searchParams.get("subject") || "";
      const seed    = parsedUrl.searchParams.get("seed")    || "";
      const cid     = parsedUrl.searchParams.get("cid")     || "";
      // The app's link also carries its stored picture (img=) and language (l=):
      // the friend gets that exact picture at once, and the link preview shows it.
      const img     = parsedUrl.searchParams.get("img")     || "";
      const l       = parsedUrl.searchParams.get("l")       || "";
      const qs = new URLSearchParams({ s: "1", q: subject, seed,
        ...(/^[a-z0-9]{6,16}$/.test(cid) ? { cid } : {}),
        ...(challengePreview.IMG_RE.test(img) ? { img } : {}),
        ...(challengePreview.STRINGS[l] ? { l } : {}) }).toString();
      res.writeHead(301, { Location: `/?${qs}`, "Cache-Control": "no-store" });
      res.end();
      return;
    }

    // Challenge link (/?s=1&img=…): the page gets a preview of the picture for
    // WhatsApp & co. (lib/challenge-preview.js); other links get the plain page.
    if (p === "/" && parsedUrl.searchParams.get("s") === "1") {
      const html = challengePreview.withPreview(getIndexHtml(), parsedUrl.searchParams);
      if (html) return serveHtml(res, html);
    }

    // /about → 301 to canonical /en/about
    if (p === '/about' || p === '/about/') {
      res.writeHead(301, { Location: '/en/about', 'Cache-Control': 'public, max-age=3600' });
      return res.end();
    }
    // /en/about — serve About page with standard nav injection
    if (p === '/en/about' || p === '/en/about/') {
      return serveAboutPage(res);
    }
    // All other /{lang}/about paths → redirect to /en/about (content is English-only)
    if (/^\/[a-z]{2}\/about\/?$/.test(p)) {
      res.writeHead(301, { Location: '/en/about', 'Cache-Control': 'public, max-age=3600' });
      return res.end();
    }

    // Printable pack pages (growth plan L9), before the topic routes that share their prefixes.
    {
      const hit = printables.packForPath(p);
      if (hit) return servePackPage(res, hit.lang, hit.pack);
    }

    // ── URL-3: Language-prefixed EN routes (/en/coloring-pages/...) ────────────
    if (p === "/en/coloring-pages" || p === "/en/coloring-pages/") {
      const hubPath = path.join(PUBLIC_DIR, "coloring-pages", "index.html");
      try {
        let html = fs.readFileSync(hubPath, "utf8");
        // Patch redirect-source URLs → canonical /en/ and /de/ prefixed URLs
        html = html.replace(/<link rel="canonical" href="https:\/\/lalabuba\.com\/coloring-pages\/"/, '<link rel="canonical" href="https://lalabuba.com/en/coloring-pages/"');
        html = html.replace(/<meta property="og:url" content="https:\/\/lalabuba\.com\/coloring-pages\/"/, '<meta property="og:url" content="https://lalabuba.com/en/coloring-pages/"');
        html = html.replace(/hreflang="en" href="https:\/\/lalabuba\.com\/coloring-pages\/"/g, 'hreflang="en" href="https://lalabuba.com/en/coloring-pages/"');
        html = html.replace(/hreflang="de" href="https:\/\/lalabuba\.com\/ausmalbilder\/"/g, 'hreflang="de" href="https://lalabuba.com/de/ausmalbilder/"');
        html = html.replace(/hreflang="x-default" href="https:\/\/lalabuba\.com\/coloring-pages\/"/g, 'hreflang="x-default" href="https://lalabuba.com/en/coloring-pages/"');
        html = html.replace(/"url":"https:\/\/lalabuba\.com\/coloring-pages\/"/g, '"url":"https://lalabuba.com/en/coloring-pages/"');
        html = html.replace(/"item":"https:\/\/lalabuba\.com\/coloring-pages\/"/g, '"item":"https://lalabuba.com/en/coloring-pages/"');
        html = html.replace(/"url":"https:\/\/lalabuba\.com\/coloring-pages\/([^"]+)"/g, '"url":"https://lalabuba.com/en/coloring-pages/$1"');
        html = injectUnifiedNav(html, buildNav({ lang: 'en', breadcrumbs: [{ label: 'Coloring Pages' }], hreflangMap: hubHreflangMap(), ctaHref: '/' }));
        html = fillTopicMarkers(html, 'en');
        return serveHtml(res, withReadyToColor(html, 'en', null));
      } catch { /* 404 below */ }
    }
    if (p === "/en/coloring-pages/today" || p === "/en/coloring-pages/today/") {
      const { word, date } = gallery.getDailyWord();
      res.writeHead(301, { Location: `/en/coloring-pages/daily/${date}-${word}/`, "Cache-Control": "no-store" });
      return res.end();
    }
    const enDailyMatch = p.match(/^\/en\/coloring-pages\/daily\/(\d{4}-\d{2}-\d{2})-([a-z]+)\/?$/);
    if (enDailyMatch) return serveDailyPage(res, enDailyMatch[1], enDailyMatch[2]);
    // English topic slugs: the topic id, or the seasonal slug (christmas-tree → christmastree).
    const enPrintMatch = p.match(/^\/en\/coloring-pages\/([a-z0-9-]+)\/([a-z0-9-]+)\/print\/?$/);
    const enPrintTopic = enPrintMatch && topicFromSlug("en", enPrintMatch[1]);
    if (enPrintTopic) return serveImagePrint(req, res, "en", enPrintTopic, enPrintMatch[2]);
    const enImageMatch = p.match(/^\/en\/coloring-pages\/([a-z0-9-]+)\/([a-z0-9-]+)\/?$/);
    const enImageTopic = enImageMatch && topicFromSlug("en", enImageMatch[1]);
    if (enImageTopic) return serveIndividualImagePage(res, "en", enImageTopic, enImageMatch[2]);
    const enTopicMatch2 = p.match(/^\/en\/coloring-pages\/([a-z0-9-]+)\/?$/);
    const enTopicId = enTopicMatch2 && topicFromSlug("en", enTopicMatch2[1]);
    if (enTopicId) return serveTopicPageWithGallery(res, enTopicId);

    // ── URL-3: Language-prefixed DE routes (/de/ausmalbilder/...) ─────────────
    if (p === "/de/ausmalbilder" || p === "/de/ausmalbilder/") {
      const hubPath = path.join(PUBLIC_DIR, "ausmalbilder", "index.html");
      try {
        let html = fs.readFileSync(hubPath, "utf8");
        // Patch redirect-source URLs → canonical /de/ and /en/ prefixed URLs
        html = html.replace(/<link rel="canonical" href="https:\/\/lalabuba\.com\/ausmalbilder\/"/, '<link rel="canonical" href="https://lalabuba.com/de/ausmalbilder/"');
        html = html.replace(/<meta property="og:url" content="https:\/\/lalabuba\.com\/ausmalbilder\/"/, '<meta property="og:url" content="https://lalabuba.com/de/ausmalbilder/"');
        html = html.replace(/hreflang="de" href="https:\/\/lalabuba\.com\/ausmalbilder\/"/g, 'hreflang="de" href="https://lalabuba.com/de/ausmalbilder/"');
        html = html.replace(/hreflang="en" href="https:\/\/lalabuba\.com\/coloring-pages\/"/g, 'hreflang="en" href="https://lalabuba.com/en/coloring-pages/"');
        html = html.replace(/hreflang="x-default" href="https:\/\/lalabuba\.com\/coloring-pages\/"/g, 'hreflang="x-default" href="https://lalabuba.com/en/coloring-pages/"');
        html = html.replace(/"url":"https:\/\/lalabuba\.com\/ausmalbilder\/"/g, '"url":"https://lalabuba.com/de/ausmalbilder/"');
        html = html.replace(/"item":"https:\/\/lalabuba\.com\/ausmalbilder\/"/g, '"item":"https://lalabuba.com/de/ausmalbilder/"');
        html = html.replace(/"url":"https:\/\/lalabuba\.com\/ausmalbilder\/([^"]+)"/g, '"url":"https://lalabuba.com/de/ausmalbilder/$1"');
        html = injectUnifiedNav(html, buildNav({ lang: 'de', breadcrumbs: [{ label: 'Ausmalbilder' }], hreflangMap: hubHreflangMap(), ctaHref: '/' }));
        html = fillTopicMarkers(html, 'de');
        return serveHtml(res, withReadyToColor(html, 'de', DE_GALLERY_T));
      } catch { /* 404 below */ }
    }
    if (p === "/de/ausmalbilder/heute" || p === "/de/ausmalbilder/heute/") {
      const { word: dw, date } = gallery.getDailyWordDE();
      res.writeHead(301, { Location: `/de/ausmalbilder/taeglich/${date}-${dw}/`, "Cache-Control": "no-store" });
      return res.end();
    }
    const deLangDailyMatch = p.match(/^\/de\/ausmalbilder\/taeglich\/(\d{4}-\d{2}-\d{2})-([a-z]+)\/?$/);
    if (deLangDailyMatch) return serveGermanDailyPage(res, deLangDailyMatch[1], deLangDailyMatch[2]);
    const dePrintMatch = p.match(/^\/de\/ausmalbilder\/([a-z0-9-]+)\/([a-z0-9-]+)\/print\/?$/);
    if (dePrintMatch) {
      const et = DE_TOPIC_MAP[dePrintMatch[1]];
      if (et) return serveImagePrint(req, res, "de", et, dePrintMatch[2]);
    }
    const deLangImageMatch = p.match(/^\/de\/ausmalbilder\/([a-z0-9-]+)\/([a-z0-9-]+)\/?$/);
    if (deLangImageMatch) {
      const et = DE_TOPIC_MAP[deLangImageMatch[1]];
      if (et) return serveIndividualImagePage(res, "de", et, deLangImageMatch[2]);
    }
    // Slugs with digits or hyphens (kinderfest-23-april) only when they are a topic;
    // other hyphenated paths (PDF packs) belong to later routes.
    const deLangTopicMatch = p.match(/^\/de\/ausmalbilder\/([a-z0-9-]+)\/?$/);
    if (deLangTopicMatch && (DE_TOPIC_MAP[deLangTopicMatch[1]] || /^[a-z]+$/.test(deLangTopicMatch[1]))) return serveDeTopicPageBySlug(res, deLangTopicMatch[1]);

    // ── URL-2: 301 redirects — old bare paths → language-prefixed canonicals ──
    if (p === "/coloring-pages" || p === "/coloring-pages/") {
      res.writeHead(301, { Location: "/en/coloring-pages/", "Cache-Control": "public, max-age=31536000" });
      return res.end();
    }
    if (p === "/ausmalbilder" || p === "/ausmalbilder/") {
      res.writeHead(301, { Location: "/de/ausmalbilder/", "Cache-Control": "public, max-age=31536000" });
      return res.end();
    }

    // Old /coloring-pages/* → 301 to /en/coloring-pages/* (URL-2)
    if (p === "/coloring-pages/today" || p === "/coloring-pages/today/") {
      const { word, date } = gallery.getDailyWord();
      res.writeHead(301, { Location: `/en/coloring-pages/daily/${date}-${word}/`, "Cache-Control": "no-store" });
      return res.end();
    }
    const dailyMatch = p.match(/^\/coloring-pages\/daily\/(\d{4}-\d{2}-\d{2})-([a-z]+)\/?$/);
    if (dailyMatch) {
      res.writeHead(301, { Location: `/en/coloring-pages/daily/${dailyMatch[1]}-${dailyMatch[2]}/`, "Cache-Control": "public, max-age=31536000" });
      return res.end();
    }
    const topicMatch = p.match(/^\/coloring-pages\/([a-z]+)\/?$/);
    if (topicMatch && gallery.TOPIC_META[topicMatch[1]]) {
      res.writeHead(301, { Location: `/en/coloring-pages/${topicMatch[1]}/`, "Cache-Control": "public, max-age=31536000" });
      return res.end();
    }
    // Old /ausmalbilder/* → 301 to /de/ausmalbilder/* (URL-2)
    if (p === "/ausmalbilder/heute" || p === "/ausmalbilder/heute/") {
      const { word: deWord, date } = gallery.getDailyWordDE();
      res.writeHead(301, { Location: `/de/ausmalbilder/taeglich/${date}-${deWord}/`, "Cache-Control": "no-store" });
      return res.end();
    }
    const deDailyMatch = p.match(/^\/ausmalbilder\/taeglich\/(\d{4}-\d{2}-\d{2})-([a-z]+)\/?$/);
    if (deDailyMatch) {
      res.writeHead(301, { Location: `/de/ausmalbilder/taeglich/${deDailyMatch[1]}-${deDailyMatch[2]}/`, "Cache-Control": "public, max-age=31536000" });
      return res.end();
    }
    const deTopicMatch = p.match(/^\/ausmalbilder\/([a-z]+)\/?$/);
    if (deTopicMatch) {
      const staticPath = path.join(PUBLIC_DIR, "ausmalbilder", deTopicMatch[1], "index.html");
      if (fs.existsSync(staticPath)) {
        res.writeHead(301, { Location: `/de/ausmalbilder/${deTopicMatch[1]}/`, "Cache-Control": "public, max-age=31536000" });
        return res.end();
      }
    }

    // ── Redirect old sitemap /<lang>/<slug> URLs → /<slug>/ ─────────────────
    // The old sitemap listed /tr/boyama-sayfalari/, /en/features, /de/ausmalbilder/, etc.
    // None of those language-prefix paths exist. 301 to the real path so Google updates fast.
    {
      const oldPrefixMatch = p.match(/^\/([a-z]{2,3})\/([^/]+)\/?$/);
      if (oldPrefixMatch) {
        const [, langCode, slug] = oldPrefixMatch;
        const isKnownLang = langCode === 'en' || langCode === 'de' || !!i18n.LANGS[langCode];
        if (isKnownLang && !['features', 'faq', 'community'].includes(slug)) {   // real pages, served below
          res.writeHead(301, { Location: `/${slug}/`, 'Cache-Control': 'public, max-age=86400' });
          return res.end();
        }
      }
    }

    // ── Language root pages: /en/, /de/, /fr/, /es/, /pt/, /ru/, /it/, /nl/, /pl/, /tr/, /zh/, /hi/ ──
    const langRootMatch = p.match(/^\/([a-z]{2,3})\/?$/);
    if (langRootMatch) {
      const lrCode = langRootMatch[1];
      if (lrCode === 'en') {
        res.writeHead(301, { Location: '/', 'Cache-Control': 'public, max-age=3600' });
        return res.end();
      }
      if (lrCode === 'de' || i18n.LANGS[lrCode]) {
        return serveLanguageRoot(res, lrCode);
      }
    }

    // ── i18n coloring-page hub: /pages-a-colorier/, /paginas-para-colorear/, etc. ──
    // Build a fast lookup of root → lang on first use
    if (!serveI18nHub._roots) {
      serveI18nHub._roots = {};
      for (const [lang, cfg] of Object.entries(i18n.LANGS)) {
        serveI18nHub._roots[cfg.root] = lang;
      }
    }

    // Match /<root>/ (hub) or /<root>/<slug>/ (topic)
    const pathNoSlash = p.replace(/\/$/, '');
    const parts = pathNoSlash.split('/').filter(Boolean); // ['pages-a-colorier'] or ['pages-a-colorier','dragon']

    if (parts.length === 1 && serveI18nHub._roots[parts[0]]) {
      return serveI18nHub(res, serveI18nHub._roots[parts[0]]);
    }

    if (parts.length === 2 && serveI18nHub._roots[parts[0]]) {
      const lang      = serveI18nHub._roots[parts[0]];
      const topicSlug = parts[1];
      const cfg       = i18n.LANGS[lang];
      // "today" redirect: /<root>/<todaySlug>/ → /<root>/<dailySlug>/<date>-<word>/
      if (cfg.todaySlug && topicSlug === cfg.todaySlug) {
        const { word, date } = gallery.getDailyWord();
        res.writeHead(301, { Location: `/${cfg.root}/${cfg.dailySlug}/${date}-${word}/`, 'Cache-Control': 'no-store' });
        return res.end();
      }
      // Reverse slug → enTopic
      const enTopic = Object.entries(cfg.topicSlugs).find(([, s]) => s === topicSlug)?.[0];
      if (enTopic) return serveI18nTopic(res, lang, enTopic);
      // Old sitemaps listed German-only topics (schultuete, einschulung, …) under every hub: 301 to the hub (L4).
      if (gallery.TOPIC_META[topicSlug] && !topicPageUrl(lang, topicSlug)) {
        res.writeHead(301, { Location: `/${cfg.root}/`, "Cache-Control": "public, max-age=86400" });
        return res.end();
      }
    }

    // ── i18n print/download: /<root>/<topic>/<image-slug>/print ─────────────
    if (parts.length === 4 && parts[3] === 'print' && serveI18nHub._roots[parts[0]]) {
      const lang      = serveI18nHub._roots[parts[0]];
      const topicSlug = parts[1];
      const imageSlug = parts[2];
      const cfg       = i18n.LANGS[lang];
      const enTopic   = Object.entries(cfg.topicSlugs).find(([, s]) => s === topicSlug)?.[0];
      if (enTopic) return serveImagePrint(req, res, lang, enTopic, imageSlug);
    }

    // ── i18n daily page: /<root>/<dailySlug>/<date>-<word>/ ──────────────────
    if (parts.length === 3 && serveI18nHub._roots[parts[0]]) {
      const lang      = serveI18nHub._roots[parts[0]];
      const topicSlug = parts[1];
      const imageSlug = parts[2];
      const cfg       = i18n.LANGS[lang];
      if (cfg.dailySlug && topicSlug === cfg.dailySlug) {
        const dailyMatch = imageSlug.match(/^(\d{4}-\d{2}-\d{2})-(.+)$/);
        if (dailyMatch) return serveI18nDailyPage(res, lang, dailyMatch[1], dailyMatch[2]);
      }
      // ── i18n individual image page: /<root>/<topic>/<image-slug>/ ───────────
      const enTopic = Object.entries(cfg.topicSlugs).find(([, s]) => s === topicSlug)?.[0];
      if (enTopic) return serveIndividualImagePage(res, lang, enTopic, imageSlug);
    }

    // ── Features page: /features → 301; /{lang}/features → serve ─────────────
    if (p === '/features') {
      res.writeHead(301, { Location: '/en/features', 'Cache-Control': 'public, max-age=31536000' });
      return res.end();
    }
    {
      const featMatch = p.match(/^\/([a-z]{2,3})\/features\/?$/);
      if (featMatch) {
        const featLang = featMatch[1];
        const FEAT_LANGS = ['en','de','fr','es','pt','ru','it','nl','pl','tr','zh','hi'];
        if (FEAT_LANGS.includes(featLang)) {
          return serveHtml(res, renderFeaturesPage(featLang));
        }
      }
    }

    // ── FAQ page: /faq → 301; /{lang}/faq → serve ────────────────────────────
    if (p === '/faq') {
      res.writeHead(301, { Location: '/en/faq', 'Cache-Control': 'public, max-age=31536000' });
      return res.end();
    }
    {
      const faqMatch = p.match(/^\/([a-z]{2,3})\/faq\/?$/);
      if (faqMatch) {
        const faqLang = faqMatch[1];
        const FAQ_LANGS = ['en','de','fr','es','pt','ru','it','nl','pl','tr','zh','hi'];
        if (FAQ_LANGS.includes(faqLang)) {
          return serveHtml(res, renderFaqPage(faqLang));
        }
      }
    }

    // ── Community gallery page: /community → 301; /{lang}/community → serve ────
    if (p === '/community') {
      res.writeHead(301, { Location: '/en/community', 'Cache-Control': 'public, max-age=31536000' });
      return res.end();
    }
    {
      const commMatch = p.match(/^\/([a-z]{2,3})\/community\/?$/);
      if (commMatch) {
        const commLang = commMatch[1];
        const COMM_LANGS = ['en','de','fr','es','pt','ru','it','nl','pl','tr','zh','hi'];
        if (COMM_LANGS.includes(commLang)) {
          return serveHtml(res, renderCommunityPage(commLang));
        }
      }
    }

    return serveStaticFile(req, res, p);
  }

  sendJson(res, 405, { error: "Method not allowed." });
});

(async () => {
  loadGuard.start();
  await db.runMigrations();
  gallery.backfillSlugs();
  db.cleanupExpiredArtworks().catch(err => console.error("[cleanup]", err.message));
  require("./lib/rate-limit").startPruning();
  setInterval(() => db.cleanupExpiredArtworks().catch(() => {}), 24 * 60 * 60 * 1000);
  // Usage-stats retention (raw prompts 30 days, events 13 months, salts 2 days).
  usage.purge();
  setInterval(() => usage.purge(), 6 * 60 * 60 * 1000);
  storeImport.start();
  require("./lib/parent-pack").start();
  require("./lib/season").start();
  // Hourly DeepInfra balance check + alerts (lib/deepinfra-budget.js).
  require("./lib/deepinfra-budget").startMonitor();

  // Hourly generation health log. Real user generations are the primary
  // signal (reported by api/generate-image.js); a synthetic test image is only
  // generated when no real generation has succeeded in REAL_OK_WINDOW_MS, and
  // at most once per SYNTHETIC_MIN_GAP_MS — the old every-hour synthetic run
  // spent 24 of Cloudflare's ~35-40 free daily images (2026-10-09).
  const REAL_OK_WINDOW_MS    = 3 * 60 * 60 * 1000;
  const SYNTHETIC_MIN_GAP_MS = 6 * 60 * 60 * 1000;
  let lastSyntheticAt = 0;
  let lastLogged = { ok: 0, fail: 0 };
  const runDeepHealthLog = async () => {
    try {
      const real = healthDeepHandler.realTrafficStats();
      const okDelta = real.ok - lastLogged.ok, failDelta = real.fail - lastLogged.fail;
      lastLogged = { ok: real.ok, fail: real.fail };
      const now = Date.now();
      if (real.lastOkAt && now - real.lastOkAt < REAL_OK_WINDOW_MS) {
        const tag = failDelta > okDelta ? "[health-WARN]" : "[health-ok]";
        console.log(`${tag} real traffic: last success ${Math.round((now - real.lastOkAt) / 60000)}m ago, last hour ok=${okDelta} fail=${failDelta}`);
        return;
      }
      if (now - lastSyntheticAt < SYNTHETIC_MIN_GAP_MS) {
        console.log(`[health-idle] no recent real success (last hour ok=${okDelta} fail=${failDelta}); synthetic check ran ${Math.round((now - lastSyntheticAt) / 60000)}m ago`);
        return;
      }
      lastSyntheticAt = now;
      const result = await healthDeepHandler.runHealthCheck(true /* force refresh */);
      const tag = result.status === "ok" ? "[health-ok]" : "[health-WARN]";
      console.log(`${tag} synthetic generation=${result.generationMs}ms quality=${JSON.stringify(result.quality)} providers=${JSON.stringify(result.providers)}`);
      if (result.status !== "ok") {
        console.error(`[health-ALERT] status=${result.status} error=${result.error}`);
      }
    } catch (err) {
      console.error("[health-ALERT] deep health check threw:", err.message);
    }
  };
  // First run an hour after boot (not 5 min) so deploys/restarts don't each
  // spend a provider image; then hourly.
  setInterval(runDeepHealthLog, 60 * 60 * 1000);
  server.listen(PORT, HOST, () => {
    console.log(`Lalabuba server listening on http://${HOST}:${PORT}`);
    require("./lib/sitemap").warm(); // worker thread; first crawler fetch never waits
  });
})().catch(err => {
  console.error("Fatal startup error:", err.message || err);
  process.exit(1);
});
