"use strict";
// Sitemaps, built from the live picture library on each request (cached briefly).
//
// Since 2026-12-06 (growth plan L15) /sitemap.xml is a sitemap INDEX:
//   /sitemaps/pages-<lang>.xml   every page in that language (home + language root,
//                                hub, topic pages, picture pages, pack page, info pages)
//                                with hreflang alternates (xhtml:link) and lastmod
//   /sitemaps/images-<lang>.xml  every picture page in that language with its picture
//                                at the descriptive URL (lib/image-names.js)
// /sitemap-images.xml (submitted 2026-11-23) is now the index of the 12 image sitemaps.
// One file per language lets Search Console report indexing per language.
//
// lastmod = the date the page's content last changed:
//   picture page = max(picture date, PAGE_CHANGED.picture)
//   topic page   = max(newest picture of the topic, PAGE_CHANGED.topic)
//   hub          = max(its topic pages, PAGE_CHANGED.hub)
//   home / language roots = PAGE_CHANGED.home; info pages = the date in public/sitemap.xml
// Before L15 the static public/sitemap.xml dates won for the old EN/DE topic pages and
// every hub (e.g. 2026-07-18 for hubs that had gained ~60 topics since).

const fs = require("fs");
const path = require("path");
const gallery = require("./gallery");
const i18n = require("./coloring-i18n");
const { topicPageUrl } = require("./topic-nav");

// Last change to each page kind's layout or links. BUMP when you change that template
// (what Google sees on every page of the kind), so lastmod stays truthful.
const PAGE_CHANGED = {
  home: "2026-12-06",    // L15: footer links to all 12 hubs
  hub: "2026-12-24",     // winter/Ramadan/23 April sections, descriptive picture URLs
  topic: "2026-12-24",   // new season topics in the navigation, links to target pages
  picture: "2026-12-24", // titles without stars, headings "… coloring page", target links
};

const ORIGIN = "https://lalabuba.com";
const STATIC_FILE = path.join(__dirname, "../public/sitemap.xml");
const CACHE_MS = 10 * 60 * 1000;
const TOPIC_IMAGES = 10; // pictures listed per topic page in the image sitemap
const LANGS = ["en", "de", ...Object.keys(i18n.LANGS)];

const xmlEsc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const hreflangOf = (lang) => (lang === "en" || lang === "de" ? lang : i18n.LANGS[lang].htmlLang);
const maxDate = (...d) => d.filter(Boolean).map((x) => String(x).slice(0, 10)).sort().pop() || null;

function hubPath(lang) {
  if (lang === "en") return "/en/coloring-pages/";
  if (lang === "de") return "/de/ausmalbilder/";
  return `/${i18n.LANGS[lang].root}/`;
}

/** Language of a site path (for the static entries). Pages without one go to English. */
function langOfPath(p) {
  const seg = p.split("/").filter(Boolean)[0] || "";
  if (LANGS.includes(seg)) return seg;
  for (const [l, cfg] of Object.entries(i18n.LANGS)) if (seg === cfg.root) return l;
  if (seg === "ausmalbilder") return "de";
  return "en";
}

function staticEntries() {
  try {
    const xml = fs.readFileSync(STATIC_FILE, "utf8");
    return [...xml.matchAll(/<url>([\s\S]*?)<\/url>/g)].map(([, body]) => ({
      loc: (/<loc>([^<]+)<\/loc>/.exec(body) || [])[1],
      lastmod: (/<lastmod>([^<]+)<\/lastmod>/.exec(body) || [])[1],
      priority: (/<priority>([^<]+)<\/priority>/.exec(body) || [])[1],
    })).filter((e) => e.loc);
  } catch { return []; }
}

/** All topic + picture URL groups: [{ urls: { lang: path }, lastmod, priority, kind }]. */
function libraryGroups() {
  const groups = [];
  for (const topic of gallery.TOPICS) {
    const images = gallery.getAllForTopic(topic);
    const entries = ["easy", "medium", "hard"].flatMap((d) => images[d] || []);
    if (!entries.length) continue;
    const topicUrls = {};
    for (const lang of LANGS) {
      const u = topicPageUrl(lang, topic);
      if (u) topicUrls[lang] = u;
    }
    if (!Object.keys(topicUrls).length) continue;
    const newest = maxDate(...entries.map((e) => e.date));
    groups.push({ kind: "topic", urls: topicUrls, lastmod: maxDate(newest, PAGE_CHANGED.topic), priority: "0.8" });
    for (const e of entries) {
      if (!e.slug) continue;
      const urls = {};
      for (const [lang, base] of Object.entries(topicUrls)) urls[lang] = `${base}${e.slug}/`;
      groups.push({ kind: "picture", urls, lastmod: maxDate(e.date, PAGE_CHANGED.picture), priority: "0.6" });
    }
  }
  return groups;
}

/** { lang: [{ loc, lastmod, priority, alternates }] } — every page, each in exactly one language. */
function buildEntries() {
  const byLang = Object.fromEntries(LANGS.map((l) => [l, []]));
  const seen = new Set();
  const add = (lang, e) => {
    if (seen.has(e.loc)) return;
    seen.add(e.loc);
    byLang[lang].push(e);
  };
  const groups = libraryGroups();
  const packs = require("./printables");
  for (const id of packs.PACK_IDS) {
    groups.push({ kind: "pack", urls: Object.fromEntries(packs.langsOf(id).map((l) => [l, packs.pagePath(l, id)])),
      lastmod: id === "christmas" ? "2026-11-23" : "2026-12-12", priority: "0.8" });
  }
  // Info pages in every language (/<lang>/features, /faq, /community; each self-canonical
  // with hreflang). lastmod = last commit to their content/renderer; the community page's
  // pictures change daily, so it carries none.
  for (const [page, lastmod] of [["features", "2026-07-19"], ["faq", "2026-07-19"], ["community", null]]) {
    groups.push({ kind: "info", urls: Object.fromEntries(LANGS.map((l) => [l, `/${l}/${page}`])), lastmod, priority: "0.5" });
  }

  // Library pages first, so their computed lastmod wins over the static list.
  const hubDate = Object.fromEntries(LANGS.map((l) => [l, PAGE_CHANGED.hub]));
  for (const g of groups) {
    const alternates = Object.entries(g.urls);
    for (const [lang, u] of alternates) {
      if (g.kind === "topic") hubDate[lang] = maxDate(hubDate[lang], g.lastmod);
      add(lang, { loc: ORIGIN + u, lastmod: g.lastmod, priority: g.priority, alternates: alternates.length > 1 ? alternates : null });
    }
  }
  const hubs = new Map(LANGS.map((l) => [ORIGIN + hubPath(l), l]));
  const homes = new Set([ORIGIN + "/", ...LANGS.filter((l) => l !== "en").map((l) => `${ORIGIN}/${l}/`)]);
  for (const e of staticEntries()) {
    const p = e.loc.replace(ORIGIN, "") || "/";
    let lastmod = e.lastmod;
    if (hubs.has(e.loc)) lastmod = hubDate[hubs.get(e.loc)];
    else if (homes.has(e.loc)) lastmod = maxDate(e.lastmod, PAGE_CHANGED.home);
    add(langOfPath(p), { loc: e.loc, lastmod, priority: e.priority });
  }
  // Hub pages missing from the static list still get listed.
  for (const [loc, lang] of hubs) add(lang, { loc, lastmod: hubDate[lang], priority: "0.9" });
  return byLang;
}

function urlXml({ loc, lastmod, priority, alternates }) {
  let x = `  <url><loc>${xmlEsc(loc)}</loc>`;
  if (lastmod) x += `<lastmod>${xmlEsc(lastmod)}</lastmod>`;
  if (priority) x += `<priority>${priority}</priority>`;
  if (alternates) {
    for (const [lang, u] of alternates) x += `\n    <xhtml:link rel="alternate" hreflang="${hreflangOf(lang)}" href="${xmlEsc(ORIGIN + u)}"/>`;
    // Same x-default rule as the pages: English when it exists.
    const en = alternates.find(([l]) => l === "en");
    if (en) x += `\n    <xhtml:link rel="alternate" hreflang="x-default" href="${xmlEsc(ORIGIN + en[1])}"/>`;
  }
  return x + `</url>`;
}

const urlset = (entries) => `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${entries.map(urlXml).join("\n")}
</urlset>
`;

function imageEntries() {
  const { pictureUrl } = require("./image-names");
  const { lead } = require("./lead-picture");
  const byLang = Object.fromEntries(LANGS.map((l) => [l, []]));
  for (const topic of gallery.TOPICS) {
    const images = gallery.getAllForTopic(topic);
    // The topic page with the pictures it opens with (lead picture first): until 12-24 only
    // the picture pages were listed, though the topic page is what most image terms match.
    const entries = ["easy", "medium", "hard"].flatMap((d) => images[d] || []).filter((e) => e.slug);
    for (const lang of LANGS) {
      const page = entries.length && topicPageUrl(lang, topic);
      if (!page) continue;
      const first = lead(lang, topic, images)?.entry;
      const imgs = [...new Set([first, ...entries].filter(Boolean).map((e) => pictureUrl(lang, topic, e)).filter(Boolean))];
      if (imgs.length) byLang[lang].push({ loc: ORIGIN + page, imgs: imgs.slice(0, TOPIC_IMAGES).map((i) => ORIGIN + i),
        lastmod: maxDate(...entries.map((e) => e.date), PAGE_CHANGED.topic) });
    }
    for (const e of ["easy", "medium", "hard"].flatMap((d) => images[d] || [])) {
      if (!e.slug) continue;
      for (const lang of LANGS) {
        const page = topicPageUrl(lang, topic);
        const img = page && pictureUrl(lang, topic, e);
        if (!img) continue;
        byLang[lang].push({ loc: ORIGIN + page + e.slug + "/", imgs: [ORIGIN + img], lastmod: maxDate(e.date, PAGE_CHANGED.picture) });
      }
    }
  }
  return byLang;
}

const imageUrlset = (entries) => `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">
${entries.map((e) => `  <url><loc>${xmlEsc(e.loc)}</loc>${e.imgs.map((i) => `<image:image><image:loc>${xmlEsc(i)}</image:loc></image:image>`).join("")}</url>`).join("\n")}
</urlset>
`;

const sitemapIndex = (items) => `<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${items.map((i) => `  <sitemap><loc>${xmlEsc(ORIGIN + i.path)}</loc>${i.lastmod ? `<lastmod>${i.lastmod}</lastmod>` : ""}</sitemap>`).join("\n")}
</sitemapindex>
`;

/** Everything the routes serve, as plain strings (cheap to pass out of a worker). */
function buildAll() {
  const pages = buildEntries();
  const images = imageEntries();
  const files = {};
  const pageIdx = [], imgIdx = [];
  for (const l of LANGS) {
    if (pages[l].length) {
      files[`pages-${l}.xml`] = urlset(pages[l]);
      pageIdx.push({ path: `/sitemaps/pages-${l}.xml`, lastmod: maxDate(...pages[l].map((e) => e.lastmod)) });
    }
    if (images[l].length) {
      files[`images-${l}.xml`] = imageUrlset(images[l]);
      imgIdx.push({ path: `/sitemaps/images-${l}.xml`, lastmod: maxDate(...images[l].map((e) => e.lastmod)) });
    }
  }
  return {
    at: Date.now(),
    urls: Object.values(pages).flat().map((e) => e.loc),
    files,
    index: sitemapIndex([...pageIdx, ...imgIdx]),
    imageIndex: sitemapIndex(imgIdx),
  };
}

// ── Building off the event loop ──────────────────────────────────────────────
// Why (2026-12-06/07): since L15 a build is ~17 MB of XML for 24 files. Built inline
// on the first request after the cache expired, it blocked the only prod thread for
// ~1.1-1.3 s; crawler pages arriving meanwhile were shed with 503 (load-guard alert
// emails 12-06 16:32, 12-07 10:10 and 12:27 UTC, each at a sitemap fetch).
// Now the server builds in a worker thread and serves the previous copy while a
// fresh one is built (stale-while-revalidate); the main thread only receives strings.
// scripts/test-sitemap-worker.js guards this.
const { Worker } = require("worker_threads");
const WORKER_FILE = path.join(__dirname, "sitemap-worker.js");
let cache = null;    // last build (from the worker, or a sync build in scripts/tests)
let building = null; // Promise of the build in flight
let workerBuilds = 0; // exposed for the regression test

function buildInWorker() {
  if (building) return building;
  building = new Promise((resolve, reject) => {
    const w = new Worker(WORKER_FILE);
    let done = false;
    w.once("message", (msg) => {
      done = true;
      w.terminate(); // a required module may hold a timer; never leave a thread behind
      if (msg && msg.error) return reject(new Error(msg.error));
      workerBuilds++;
      cache = msg;
      resolve(msg);
    });
    w.once("error", (err) => { done = true; reject(err); });
    w.once("exit", (code) => { if (!done) reject(new Error(`sitemap worker exited with code ${code}`)); });
  }).finally(() => { building = null; });
  return building;
}

/**
 * The sitemaps without blocking the event loop: a fresh cache as is, a stale one
 * at once (with a rebuild started in the background), and only the very first
 * call waits for the worker.
 */
async function getSitemaps() {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache;
  if (cache) {
    buildInWorker().catch((err) => console.error("[sitemap] background rebuild failed:", err.message));
    return cache;
  }
  return buildInWorker();
}

/** Build once in the background at startup, so the first crawler never waits. */
function warm() {
  buildInWorker().catch((err) => console.error("[sitemap] warm-up build failed:", err.message));
}

/** Synchronous access for scripts and tests ONLY (blocks ~0.1-1 s); the server uses getSitemaps(). */
function all() {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache;
  cache = buildAll();
  return cache;
}

/** /sitemap.xml — index of every per-language page and image sitemap. */
const sitemapXml = () => all().index;
/** /sitemap-images.xml — index of the per-language image sitemaps. */
const imageSitemapXml = () => all().imageIndex;
/** /sitemaps/<name> — one child sitemap, or null. */
const childSitemapXml = (name) => all().files[name] || null;
/** Child sitemap paths, for submitting them in Search Console. */
const childSitemapPaths = () => Object.keys(all().files).map((f) => `/sitemaps/${f}`);

/** Every page URL (absolute), e.g. for the Search Console index check (scripts). */
function sitemapUrls() {
  return all().urls;
}
/** Same, for code running inside the server (never blocks the event loop). */
async function sitemapUrlsAsync() {
  return (await getSitemaps()).urls;
}

// Tests: every page / every picture in one urlset, as before the split.
const _build = () => urlset(Object.values(buildEntries()).flat());
const _buildImages = () => imageUrlset(Object.values(imageEntries()).flat());

module.exports = {
  getSitemaps, warm, sitemapUrlsAsync, buildAll,
  sitemapXml, imageSitemapXml, childSitemapXml, childSitemapPaths, sitemapUrls, langOfPath, PAGE_CHANGED,
  _build, _buildImages, _workerBuilds: () => workerBuilds, _resetCache: () => { cache = null; },
};
