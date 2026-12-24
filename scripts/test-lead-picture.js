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

ok("competing pages link to the target with the exact term", () => {
  const terms = (p) => clusters.linksFor(p).map((l) => l.term);
  assert.deepStrictEqual(clusters.linksFor("/boyama-sayfalari/roket/rocket-medium-3/"), [{ term: "roket boyama", href: "/boyama-sayfalari/roket/" }]);
  assert.deepStrictEqual(terms("/boyama-sayfalari/roket/"), []);
  assert.deepStrictEqual(terms("/boyama-sayfalari/roket-boyama-pdf/"), ["roket boyama"]);
  assert.deepStrictEqual(terms("/boyama-sayfalari/araba/sporty-hard/"), ["zor araba boyama"]);
  assert.deepStrictEqual(terms("/boyama-sayfalari/araba/sporty-easy/"), ["yarış arabası boyama"]);
  assert.deepStrictEqual(terms("/boyama-sayfalari/araba/monster-medium/"), []);
  assert.strictEqual(clusters.linksFor("/boyama-sayfalari/dinozor/t-rex-hard/")[0].href, "/boyama-sayfalari/dinozor/t-rex-easy/");
  assert.deepStrictEqual(terms("/boyama-sayfalari/yilbasi-agaci/christmas-hard/"), ["yılbaşı ağacı boyama", "yılbaşı boyama zor"]);
  assert.deepStrictEqual(terms("/kleurplaten/auto/off-road-medium/"), ["kleurplaat jeep"]);
  assert.deepStrictEqual(terms("/de/ausmalbilder/rakete/rocket-hard/"), []);
});

ok("every term has one target, and topic pages link down to theirs", () => {
  const all = clusters.CLUSTERS.flatMap((c) => c.terms);
  assert.strictEqual(new Set(all).size, all.length, "a term is listed twice");
  assert.strictEqual(new Set(clusters.CLUSTERS.map((c) => c.winner)).size, clusters.CLUSTERS.length, "a page is the target of two clusters");
  assert.strictEqual(clusters.targetFor("Noel Baba Boyama PDF"), "/boyama-sayfalari/noel-baba/");
  assert.strictEqual(clusters.targetFor("nobody searched this"), null);
  const down = clusters.linksFromTopic("/boyama-sayfalari/araba/").map((l) => l.href);
  assert.ok(down.includes("/boyama-sayfalari/araba/monster-medium/") && !down.includes("/boyama-sayfalari/araba/"));
  assert.strictEqual(clusters.linksHtml([], "tr"), "");
  assert.ok(clusters.linksHtml([{ term: "itfaiye boyama", href: "/x/" }], "tr").includes(">İtfaiye boyama</a>"), "Turkish dotted capital İ");
});

ok("a target's title says the term; other pages' titles don't", () => {
  const titles = require("../lib/title-overrides");
  const flat = (s) => s.toLocaleLowerCase("tr").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const words = (s) => new Set(flat(s).split(" "));
  for (const c of clusters.CLUSTERS) {
    const o = titles.forPath(c.winner);
    assert.ok(o, `${c.winner} has no title of its own`);
    // Every word of the term, inflected forms allowed ("kleurplaat" / "kleurplaten").
    const w = [...words(o.title)];
    for (const x of flat(c.terms[0]).split(" ")) assert.ok(w.some((y) => y.startsWith(x.slice(0, 5))), `${c.winner}: "${x}" missing in "${o.title}"`);
  }
  // Own search term ("zor ejderha boyama", L1b), not one of the competing ones.
  const OWN = new Set(["/boyama-sayfalari/ejderha/dragon-hard-7/"]);
  for (const [p, [title]] of Object.entries(titles.OVERRIDES)) {
    if (OWN.has(p) || clusters.CLUSTERS.some((c) => c.winner === p)) continue;
    for (const c of clusters.CLUSTERS) {
      if (c.winner === p || !c.member(p)) continue;
      for (const term of c.terms) assert.ok(!flat(title).includes(flat(term)), `${p} still leads with "${term}"`);
    }
  }
  assert.strictEqual(clusters.plainTitle("tr", "Sevimli roket", "Orta"), "Sevimli roket (Orta) — Ücretsiz Yazdır, Online Boya");
  assert.strictEqual(clusters.plainTitle("de", "Rakete", "Mittel"), null);
});

ok("one address per picture: the old name leads to the lead picture's name", () => {
  const e = fixture.christmastree.easy.find((x) => x.slug === "christmas-easy");
  const old = "/img/p/weihnachtsbaum/weihnachtsbaum-christmas-easy.png", now = "/img/p/weihnachtsbaum/weihnachtsbaum-ausmalbild.png";
  assert.strictEqual(names.resolve("weihnachtsbaum", "weihnachtsbaum-christmas-easy.png").url, e.url);
  assert.strictEqual(names.currentUrl("weihnachtsbaum", e, old), now);
  assert.strictEqual(names.currentUrl("weihnachtsbaum", e, now), now);
});

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\nlead-picture: ${passed} passed`);
