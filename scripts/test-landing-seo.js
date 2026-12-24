"use strict";
// Landing page → canvas helpers, picture labels and the sitemap.
// Runs without the server's data/gallery.json (CI): library-dependent parts use
// fixtures, including the tiny library below.
const assert = require("assert");
// A tiny fixed library, so the picture parts (image sitemaps) never depend on
// whether this checkout happens to hold the server's data/gallery.json.
process.env.LALABUBA_GALLERY_FILE = require("path").join(__dirname, "fixtures/gallery-mini.json");
const gallery = require("../lib/gallery");
const landing = require("../lib/landing");
const { SUBJECT_LABELS } = require("../lib/subject-labels");
const i18n = require("../lib/coloring-i18n");
const usage = require("../lib/usage");

let n = 0;
const t = (name, fn) => { fn(); n++; console.log(`  ✓ ${name}`); };

t("every topic subject has a label in every page language", () => {
  const langs = ["de", ...Object.keys(i18n.LANGS)];
  for (const [topic, meta] of Object.entries(gallery.TOPIC_META)) {
    if (meta.seasonal && !require("../lib/seasonal-topics").TOPICS[topic]) continue; // German-only pages
    for (const s of meta.subjects || []) for (const l of langs)
      assert(gallery.subjectLabel(l, s) !== s, `${topic}: "${s}" has no ${l} label`);
  }
  for (const l of Object.keys(SUBJECT_LABELS)) for (const v of Object.values(SUBJECT_LABELS[l])) assert(v && v.trim() === v, `${l}: empty/padded label`);
});

t("pictures sharing a subject get distinct numbers, others none", () => {
  const list = [
    { slug: "cat-easy-7", subject: "fluffy cat sitting" },
    { slug: "cat-easy-6", subject: "fluffy cat sitting" },
    { slug: "kitten-easy", subject: "kitten playing with yarn" },
    { slug: "kitten-easy-3", subject: "kitten playing with yarn" },
    { slug: "cat-easy-5", subject: "cat chasing a butterfly" },
  ];
  const out = gallery._withVariants(list);
  const v = Object.fromEntries(out.map(e => [e.slug, e.variant]));
  assert.deepStrictEqual(v, { "cat-easy-7": 2, "cat-easy-6": undefined, "kitten-easy": undefined, "kitten-easy-3": 2, "cat-easy-5": undefined });
  assert.deepStrictEqual(out.map(e => e.slug), list.map(e => e.slug), "order kept");
});

t("canvas link opens the exact library picture", () => {
  const href = landing.colorHref({ url: "/img/g/cat-easy-1.png", subject: "fluffy cat" }, "hard");
  assert.strictEqual(href, "/?s=1&img=%2Fimg%2Fg%2Fcat-easy-1.png&q=fluffy%20cat&d=hard");
  assert(!/seed=/.test(href), "never looks like a challenge link");
  assert.deepStrictEqual(landing.firstPicture({ easy: [], medium: [{ url: "m" }] }), { entry: { url: "m" }, difficulty: "medium" });
  assert.strictEqual(landing.firstPicture({}), null);
});

const page = `<nav></nav><div class="lp-hero"><div class="lp-hero-inner"><a href="/?s=1&q=cat&d=easy" class="lp-cta">Generate →</a></div></div>
<div class="legal-content lp-wide"><p>article</p><a href="/?s=1&q=cat&d=easy" class="lp-cta">Generate again →</a></div><footer></footer>`;
t("hero button retargeted, later buttons untouched", () => {
  const out = landing.retargetHeroCta(page, "/?s=1&img=x&q=a&d=easy", "🎨 Color now →");
  assert(out.includes('<a href="/?s=1&amp;img=x&amp;q=a&amp;d=easy" class="lp-cta">🎨 Color now →</a></div></div>'));
  assert(out.includes('class="lp-cta">Generate again →'), "bottom generate button kept");
  assert.strictEqual(landing.retargetHeroCta("<p>no hero</p>", "/x", "y"), "<p>no hero</p>");
});
t("pictures inserted right under the hero", () => {
  const out = landing.injectAfterHero(page, "<section>PICS</section>");
  assert(out.indexOf("PICS") > out.indexOf('class="legal-content') && out.indexOf("PICS") < out.indexOf("article"));
  assert.strictEqual(landing.injectAfterHero("<p>x</p>", "s"), null);
});
t("every page language has the landing strings", () => {
  for (const l of ["en", "de", ...Object.keys(i18n.LANGS)]) {
    const s = landing.STRINGS[l];
    assert(s && s.colorNow && s.pick && s.ready && s.colorThis, l);
  }
});

t("landing path prop: site paths only, trailing slash dropped", () => {
  const c = (v) => usage._cleanProps({ lp: v });
  assert.deepStrictEqual(c("/boyama-sayfalari/araba/monster-easy/"), { lp: "/boyama-sayfalari/araba/monster-easy" });
  assert.deepStrictEqual(c("(direct)"), { lp: "(direct)" });
  for (const bad of ["https://evil.example/x", "/a?b=1", "/<script>", "x", 7]) assert.strictEqual(c(bad), null, String(bad));
  for (const e of ["page_cta_open", "picture_open", "first_fill", "complete"]) assert(usage.EVENTS.has(e), e);
});

t("sitemap is well-formed, keeps the static pages, has no duplicates", () => {
  const xml = require("../lib/sitemap")._build();
  assert(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
  assert(xml.includes('xmlns:xhtml="http://www.w3.org/1999/xhtml"'));
  const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1]);
  assert.strictEqual(new Set(locs).size, locs.length, "duplicate <loc>");
  for (const must of ["https://lalabuba.com/", "https://lalabuba.com/kolorowanki/", "https://lalabuba.com/en/coloring-pages/cat/"]) assert(locs.includes(must), must);
  assert(locs.every(l => l.startsWith("https://lalabuba.com/")));
  assert.strictEqual((xml.match(/<url>/g) || []).length, (xml.match(/<\/url>/g) || []).length);
});

t("sitemap index: one page + one image sitemap per language, each page once, truthful lastmod (L15)", () => {
  const sm = require("../lib/sitemap");
  const idx = sm.sitemapXml();
  assert(idx.includes("<sitemapindex"));
  const children = [...idx.matchAll(/<loc>https:\/\/lalabuba\.com(\/sitemaps\/[^<]+)<\/loc>/g)].map(m => m[1]);
  assert.strictEqual(children.filter(c => c.includes("/pages-")).length, 12, "12 page sitemaps");
  assert.strictEqual(children.filter(c => c.includes("/images-")).length, 12, "12 image sitemaps");
  assert(sm.imageSitemapXml().includes("<sitemapindex") && !sm.imageSitemapXml().includes("/pages-"));
  const seen = new Map();
  for (const c of children) {
    const xml = sm.childSitemapXml(c.replace("/sitemaps/", ""));
    assert(xml && xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>'), c);
    if (!c.includes("/pages-")) continue;
    for (const m of xml.matchAll(/<url><loc>([^<]+)<\/loc>(?:<lastmod>([^<]+)<\/lastmod>)?/g)) {
      assert(!seen.has(m[1]), `${m[1]} in ${c} and ${seen.get(m[1])}`);
      seen.set(m[1], c);
      if (m[2]) assert(/^\d{4}-\d{2}-\d{2}$/.test(m[2]) && m[2] <= new Date().toISOString().slice(0, 10), `${m[1]} lastmod ${m[2]}`);
    }
  }
  assert.strictEqual(seen.size, sm.sitemapUrls().length);
  assert.strictEqual(seen.get("https://lalabuba.com/boyama-sayfalari/"), "/sitemaps/pages-tr.xml");
  assert.strictEqual(seen.get("https://lalabuba.com/de/ausmalbilder/"), "/sitemaps/pages-de.xml");
  // A hub is never older than its newest topic page.
  const lm = (lang, loc) => {
    const xml = sm.childSitemapXml(`pages-${lang}.xml`);
    const at = xml.indexOf(`<loc>${loc}</loc><lastmod>`);
    return at < 0 ? null : xml.slice(at).match(/<lastmod>([^<]+)/)[1];
  };
  const hub = lm("en", "https://lalabuba.com/en/coloring-pages/");
  assert(hub && hub >= lm("en", "https://lalabuba.com/en/coloring-pages/cat/"), "hub lastmod >= topic lastmod");
});

t("printable pack: 12 languages, own URLs, files, labels, banner, sitemap, event", () => {
  const fs = require("fs");
  const path = require("path");
  const packs = require("../lib/printables");
  const nav = require("../lib/topic-nav");
  const langs = ["en", "de", ...Object.keys(i18n.LANGS)];
  assert.deepStrictEqual([...packs.LANGS].sort(), [...langs].sort(), "a pack page in every page language");
  const n = packs.CHRISTMAS_PICTURES.length;
  assert(n >= 12 && n <= 20, `12–20 pictures, got ${n}`);
  for (const l of packs.LANGS) {
    const s = packs.strings(l);
    const p = packs.pagePath(l);
    assert.strictEqual(packs.langForPath(p), l, `${l}: path round trip`);
    assert.strictEqual(packs.langForPath(p.slice(0, -1)), l, `${l}: path without trailing slash`);
    // The pack slug must never shadow a topic page in that language.
    const slug = p.split("/").filter(Boolean).pop();
    for (const topic of gallery.TOPICS) {
      const u = nav.topicPageUrl(l, topic);
      assert(!u || u.split("/").filter(Boolean).pop() !== slug, `${l}: pack slug "${slug}" = topic ${topic}`);
    }
    assert(s.title.length <= 66, `${l}: title ${s.title.length} chars`);
    assert(s.desc.length <= 160, `${l}: description ${s.desc.length} chars`);
    assert(!JSON.stringify(s).includes("{n}"), `${l}: unfilled {n}`);
    assert.strictEqual(s.tips.length, 3, `${l}: tips`);
    for (const f of [packs.pdfPath(l), packs.pdfPath(l).replace(/\.pdf$/, ".png")])
      assert(fs.existsSync(path.join(__dirname, "../public", f)), `${l}: ${f} missing — run scripts/make-printable-pack.py`);
    for (const pic of packs.CHRISTMAS_PICTURES) {
      assert(gallery.TOPIC_META[pic.topic]?.season === "christmas", `${pic.topic} is a Christmas topic`);
      if (l !== "en") assert(gallery.subjectLabel(l, pic.subject) !== pic.subject, `${l}: no label for "${pic.subject}"`);
    }
    assert(packs.pdfAppUrl(l).includes("utm_source=christmas-pack"), `${l}: PDF link tagged`);
  }
  const page = '<div class="legal-content"><section class="lp-section">pics</section>\n  <section class="lp-section lp-topic-nav">nav</section>\n</div>\n<footer></footer>';
  const out = packs.withPackBanner(page, "tr");
  assert(out.indexOf("lp-pack-card") > out.indexOf("pics") && out.indexOf("lp-pack-card") < out.indexOf("lp-topic-nav"), "banner before the topic nav");
  // The real markup of a topic/picture page, not a copy: a second class on the nav once
  // sent the banner into the picture grid (2026-12-06 → 12-24).
  const realNav = require("../lib/topic-nav").topicNavSection("tr", "car");
  const real = packs.withTopicPack(`<main><div class="gallery-grid"><div class="gallery-card">x</div></div>${realNav}</main><footer></footer>`, "tr", "car");
  assert(/<\/div><\/div><section class="lp-section lp-pack"/.test(real), "banner after the grid, before the real topic nav");
  assert.strictEqual(packs.withPackBanner(out, "tr"), out, "banner only once");
  assert(out.includes(`href="${packs.pagePath("tr")}"`));
  const locs = require("../lib/sitemap")._build();
  for (const l of packs.LANGS) assert(locs.includes(`<loc>https://lalabuba.com${packs.pagePath(l)}</loc>`), `${l}: pack page in sitemap`);
  assert(usage.EVENTS.has("pack_download"));
  assert(nav.fillTopicMarkers("<!--pack-banner:christmas-->", "de").includes(packs.pagePath("de")), "hub marker filled");
});

t("topic packs (Turkish first): own URLs, PDFs, captions, banner on their topics only, sitemap", () => {
  const fs = require("fs");
  const path = require("path");
  const packs = require("../lib/printables");
  const nav = require("../lib/topic-nav");
  const topicPacks = packs.PACK_IDS.filter((id) => id !== "christmas");
  assert(topicPacks.length >= 5, "five Turkish topic packs");
  const slugs = new Set();
  const locs = require("../lib/sitemap")._build();
  for (const id of topicPacks) {
    const pk = packs.pack(id);
    assert(packs.langsOf(id).includes("tr"), `${id}: Turkish page`);
    assert(pk.pictures.length >= 12 && pk.pictures.length <= 20, `${id}: 12–20 pictures`);
    assert(new Set(pk.pictures.map((x) => x.file)).size === pk.pictures.length, `${id}: no picture twice`);
    for (const pic of pk.pictures) assert(pk.topics.includes(pic.topic), `${id}: ${pic.topic} belongs to the pack's topics`);
    for (const l of packs.langsOf(id)) {
      const s = packs.strings(l, id);
      const p = packs.pagePath(l, id);
      assert.deepStrictEqual(packs.packForPath(p), { lang: l, pack: id }, `${id}/${l}: path round trip`);
      assert.strictEqual(packs.langForPath(p), null, `${id}/${l}: not mistaken for the Christmas pack`);
      const slug = p.split("/").filter(Boolean).pop();
      assert(!slugs.has(l + slug), `${id}/${l}: slug used twice`); slugs.add(l + slug);
      for (const topic of gallery.TOPICS) {
        const u = nav.topicPageUrl(l, topic);
        assert(!u || u.split("/").filter(Boolean).pop() !== slug, `${id}/${l}: pack slug "${slug}" = topic ${topic}`);
      }
      assert(s.title.length <= 60, `${id}/${l}: title ${s.title.length} chars`);
      assert(s.desc.length <= 160, `${id}/${l}: description ${s.desc.length} chars`);
      assert(!JSON.stringify(s).includes("{n}"), `${id}/${l}: unfilled {n}`);
      for (const f of [packs.pdfPath(l, id), packs.pdfPath(l, id).replace(/\.pdf$/, ".png")])
        assert(fs.existsSync(path.join(__dirname, "../public", f)), `${id}/${l}: ${f} missing — run scripts/make-printable-pack.py --pack ${id}`);
      for (const pic of pk.pictures) if (l !== "en") assert(gallery.subjectLabel(l, pic.subject) !== pic.subject, `${id}/${l}: no label for "${pic.subject}"`);
      assert(packs.pdfAppUrl(l, id).includes(`utm_source=${pk.utm}`), `${id}/${l}: PDF link tagged`);
      assert(locs.includes(`<loc>https://lalabuba.com${p}</loc>`), `${id}/${l}: in sitemap`);
      for (const topic of pk.topics) assert.strictEqual(packs.packForTopic(topic, l, gallery.TOPIC_META[topic]?.season), id, `${id}/${l}: banner on ${topic}`);
    }
  }
  // Specific beats seasonal; no Turkish pack → German snowman page keeps the Christmas pack.
  assert.strictEqual(packs.packForTopic("schneemann", "tr", "christmas"), "snowman");
  assert.strictEqual(packs.packForTopic("schneemann", "de", "christmas"), "christmas");
  assert.strictEqual(packs.packForTopic("car", "de", null), null, "no German car pack yet → no banner");
  assert.strictEqual(packs.packForTopic("cat", "tr", null), null);
  const page = '<div class="legal-content"><section class="lp-section">pics</section>\n  <section class="lp-section lp-topic-nav">nav</section>\n</div>\n<footer></footer>';
  assert(packs.withTopicPack(page, "tr", "car", null).includes(`href="${packs.pagePath("tr", "car")}"`));
  assert.strictEqual(packs.withTopicPack(page, "tr", "cat", null), page);
});

console.log(`\nlanding-seo: ${n} passed`);
