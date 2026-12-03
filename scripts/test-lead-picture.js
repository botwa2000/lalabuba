"use strict";
// Lead picture per topic page (lib/lead-picture.js) + competing-page links
// (lib/seo-clusters.js). Runs on a fixture gallery, never data/gallery.json.
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lala-lead-"));
process.env.LALABUBA_GALLERY_FILE = path.join(tmp, "gallery.json");
const { TOPICS } = require("../lib/gallery");
const fixture = {};
let n = 0;
for (const t of TOPICS) {
  fixture[t] = {};
  for (const d of ["easy", "medium", "hard"]) {
    const slugs = t === "christmastree" && d === "easy" ? ["children-easy", "christmas-easy"]
      : t === "car" && d === "easy" ? ["convertible-easy", "sporty-easy"] : [`${t}-${d}`];
    fixture[t][d] = slugs.map((slug) => ({ subject: `${t} ${slug}`, slug, url: `/img/g/${t}-${d}-${n++}.png` }));
  }
}
fs.writeFileSync(process.env.LALABUBA_GALLERY_FILE, JSON.stringify(fixture));

const lp = require("../lib/lead-picture");
const names = require("../lib/image-names");
const clusters = require("../lib/seo-clusters");
const landing = require("../lib/landing");
const { topicPageUrl } = require("../lib/topic-nav");
let passed = 0;
const ok = (name, fn) => { fn(); passed++; console.log("  ✓ " + name); };

ok("file names are the searched phrase, ASCII", () => {
  assert.strictEqual(lp.fileSlug("yılbaşı ağacı boyama"), "yilbasi-agaci-boyama");
  assert.strictEqual(lp.fileSlug("Choinka kolorowanka"), "choinka-kolorowanka");
  assert.strictEqual(lp.fileSlug("гоночная машина раскраска"), "gonochnaya-mashina-raskraska");
  assert.strictEqual(lp.fileSlug("Lebkuchenmann & Weißer Stern"), "lebkuchenmann-weisser-stern");
  assert.strictEqual(lp.fileSlug("小猫涂色页"), null); // no ASCII form → default URL
});

ok("curated lead: phrase, picked picture, own URL", () => {
  const l = lp.lead("pl", "christmastree");
  assert.strictEqual(l.entry.slug, "christmas-easy");
  assert.strictEqual(l.alt, "Choinka kolorowanka");
  assert.strictEqual(l.src, "/img/p/choinka/choinka-kolorowanka.png");
});

ok("every curated entry names a real topic page", () => {
  for (const key of Object.keys(lp.LEAD)) {
    const [lang, topic] = key.split("|");
    assert.ok(TOPICS.includes(topic), key);
    assert.ok(topicPageUrl(lang, topic), `${key} has no page`);
  }
});

ok("lead picture has one URL everywhere; others keep theirs", () => {
  const e = fixture.christmastree.easy[1], other = fixture.christmastree.easy[0];
  assert.strictEqual(names.pictureUrl("pl", "christmastree", e), "/img/p/choinka/choinka-kolorowanka.png");
  assert.strictEqual(names.pictureUrl("pl", "christmastree", other), "/img/p/choinka/choinka-children-easy.png");
  assert.strictEqual(names.resolve("choinka", "choinka-kolorowanka.png").url, e.url);
  assert.strictEqual(names.resolve("choinka", "choinka-children-easy.png").url, other.url);
  assert.strictEqual(names.resolve("lebkuchen", "ausmalbild-lebkuchen.png").url, fixture.gingerbread.easy[0].url);
  assert.strictEqual(names.resolve("choinka", "nope.png"), null);
});

ok("fallback lead for topics without data", () => {
  const l = lp.lead("en", "cat");
  assert.strictEqual(l.term, "Cat Coloring Page");
  assert.strictEqual(l.src, "/img/p/cat/cat-coloring-page.png");
});

ok("lead block: big picture first, alt = phrase, also-searched text", () => {
  const { html, lead } = lp.sectionHtml("de", "christmastree", fixture.christmastree,
    { basePath: "/de/ausmalbilder/weihnachtsbaum/", colorHref: landing.colorHref, esc: landing.esc, pictureSize: () => ({ w: 1024, h: 1024 }) });
  assert.strictEqual(lead.entry.slug, "christmas-easy");
  assert.ok(html.includes('src="/img/p/weihnachtsbaum/weihnachtsbaum-ausmalbild.png" alt="Weihnachtsbaum Ausmalbild"'));
  assert.ok(html.includes('width="1024" height="1024"') && html.includes('fetchpriority="high"'));
  assert.ok(html.includes("Tannenbaum Ausmalbild") && html.includes("Christbaum Ausmalbild"));
  assert.ok(html.includes('href="/de/ausmalbilder/weihnachtsbaum/christmas-easy/print"'));
});

ok("competing pages link to the winner with the exact term", () => {
  assert.deepStrictEqual(clusters.linksFor("/boyama-sayfalari/roket/rocket-medium-3/"), [{ term: "roket boyama", href: "/boyama-sayfalari/roket/" }]);
  assert.deepStrictEqual(clusters.linksFor("/boyama-sayfalari/roket/"), []);
  assert.strictEqual(clusters.linksFor("/boyama-sayfalari/araba/sporty-hard/")[0].term, "zor araba boyama");
  assert.deepStrictEqual(clusters.linksFor("/boyama-sayfalari/araba/sporty-easy/"), []);
  assert.strictEqual(clusters.linksFor("/boyama-sayfalari/araba/monster-easy/")[0].href, "/boyama-sayfalari/araba/monster-medium/");
  assert.deepStrictEqual(clusters.linksFor("/boyama-sayfalari/araba/monster-medium/"), []);
  assert.strictEqual(clusters.linksFor("/boyama-sayfalari/dinozor/t-rex-hard/")[0].term, "t rex boyama");
  assert.strictEqual(clusters.linksFor("/boyama-sayfalari/araba/tow-easy/")[0].term, "çekici boyama");
});

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\nlead-picture: ${passed} passed`);
