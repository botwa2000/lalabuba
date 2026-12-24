// Shared topic navigation (lib/topic-nav.js): every coloring page lists the same
// topics, translated, linking only to pages that exist, and only topics with pictures.
const assert = require("assert");
const gallery = require("../lib/gallery");
const i18n = require("../lib/coloring-i18n");
const nav = require("../lib/topic-nav");
const seasonalTopics = require("../lib/seasonal-topics");

let empty = new Set();
gallery.hasImages = (id) => !empty.has(id);

const evergreen = gallery.TOPICS.filter(id => !gallery.TOPIC_META[id].seasonal);
const seasonal = gallery.TOPICS.filter(id => gallery.TOPIC_META[id].seasonal);
const links = (html) => [...html.matchAll(/<a href="([^"]+)" class="lp-related-card">/g)].map(m => m[1]);
const names = (html) => [...html.matchAll(/lp-rel-emoji">[^<]*<\/span> ([^<]+)</g)].map(m => m[1]);

// Hubs/daily pages (no current topic): German lists every topic, seasonal included,
// by its German name, at /de/ URLs.
const de = nav.topicNavSection("de");
assert.strictEqual(names(de).length, gallery.TOPICS.length);
assert.ok(names(de).includes("Schmetterling") && names(de).includes("Auto") && names(de).includes("Weihnachten"));
assert.ok(!names(de).includes("Butterfly"), "German nav must not show English names");
assert.ok(links(de).every(u => u.startsWith("/de/ausmalbilder/")));

// Topic + picture pages (L15): 4–6 related topics from the same theme + the hub link,
// never the current topic, only pages that exist in that language.
const deRel = nav.topicNavSection("de", "butterfly");
assert.ok(deRel.includes("lp-related-topics") && deRel.includes('href="/de/ausmalbilder/" class="lp-related-card lp-related-all"'));
assert.ok(!links(deRel).includes("/de/ausmalbilder/schmetterling/"), "current topic is not a link");
assert.ok(names(deRel).includes("Marienkäfer"), "butterfly → ladybug (same theme)");
for (const lang of nav.PAGE_LANGS) {
  const avail = nav.topicsForLang(lang);
  const urls = new Set(avail.map(t => t.url));
  const inbound = new Map();
  for (const t of avail) {
    const rel = links(nav.topicNavSection(lang, t.id));
    assert.ok(rel.length >= 4 && rel.length <= 6, `${lang} ${t.id}: ${rel.length} related`);
    assert.ok(rel.every(u => urls.has(u) && u !== t.url), `${lang} ${t.id}: related link to a missing page or itself`);
    for (const u of rel) inbound.set(u, (inbound.get(u) || 0) + 1);
  }
  const never = avail.filter(t => !inbound.get(t.url)).map(t => t.id);
  assert.deepStrictEqual(never, [], `${lang}: topics no related section links to`);
}

// Every other language: evergreen topics + the Christmas & winter topics
// (lib/seasonal-topics.js); Nikolaus and the school topics stay German-only.
// February topics (valentine, carnival) exist only where the day is kept (slug null elsewhere).
const inLang = (lang, id) => !gallery.TOPIC_META[id].seasonal || (seasonalTopics.TOPICS[id] && (lang === "de" || seasonalTopics.TOPICS[id].slug[lang]));
const everywhere = gallery.TOPICS.filter(id => !gallery.TOPIC_META[id].seasonal || seasonalTopics.TOPICS[id]);
const germanOnly = seasonal.filter(id => !seasonalTopics.TOPICS[id]);
assert.deepStrictEqual(germanOnly, ["schultuete", "einschulung", "nikolaus"]);
for (const lang of ["en", ...Object.keys(i18n.LANGS)]) {
  const html = nav.topicNavSection(lang);
  assert.strictEqual(names(html).length, everywhere.filter(id => inLang(lang, id)).length, lang);
  for (const id of germanOnly) assert.ok(!html.includes(`/${id}/`), `${lang} links German-only ${id}`);
  if (lang === "en") {
    assert.ok(links(html).includes("/en/coloring-pages/christmas-tree/") && names(html).includes("Christmas"), "en seasonal");
    assert.ok(!names(html).includes("Weihnachten"), "English nav must not show German names");
  } else {
    const cfg = i18n.LANGS[lang];
    assert.ok(links(html).every(u => u.startsWith(`/${cfg.root}/`)), lang);
    assert.deepStrictEqual(names(html), everywhere.filter(id => inLang(lang, id)).map(id => cfg.t.topicNames[id]), `${lang} names`);
  }
}

// Seasonal slugs resolve back to their topic, and every page language has them.
assert.strictEqual(nav.topicFromSlug("en", "winter-animals"), "winteranimals");
assert.strictEqual(nav.topicFromSlug("en", "weihnachten"), null);
assert.strictEqual(nav.topicFromSlug("de", "rentier"), "reindeer");
assert.strictEqual(nav.topicFromSlug("en", "nikolaus"), null);
for (const id of Object.keys(seasonalTopics.TOPICS)) {
  const alt = nav.topicAlternates(id);
  assert.strictEqual(alt.list.length, nav.PAGE_LANGS.filter(l => l === "de" || seasonalTopics.TOPICS[id].slug[l]).length, id);
  assert.ok(alt.xDefault.startsWith("https://lalabuba.com/en/coloring-pages/"), id);
  for (const lang of nav.PAGE_LANGS) {
    if (!inLang(lang, id)) continue;
    const cfg = i18n.pageCfg(lang);
    const o = i18n.topicT(cfg.t, id);
    assert.ok(o.topicPageH1() && o.topicPageSub() && o.topicPageTitle().length <= 75, `${lang} ${id} strings`);
  }
}
assert.strictEqual(nav.topicAlternates("nikolaus").list.length, 1);
assert.strictEqual(nav.topicAlternates("nikolaus").xDefault, null);

// A topic without pictures drops out of every list.
empty = new Set(["car"]);
assert.ok(!nav.topicNavSection("en").includes("/car/"));
assert.ok(!nav.topicNavSection("de").includes("/auto/"));
empty = new Set();

// Static-page markers are all filled, and the hub JSON-LD stays valid JSON.
const filled = nav.fillTopicMarkers(
  '<!--topic-nav--><!--topic-hub-cards--><!--topic-cards:christmas--><!--topic-cards:evergreen-->' +
  '<script>{"itemListElement": "__TOPIC_ITEMS__", "hasPart": "__TOPIC_PARTS__"}</script>', "de", "car");
assert.ok(!/<!--topic|__TOPIC_/.test(filled));
const ld = JSON.parse(filled.match(/<script>(.*)<\/script>/)[1]);
assert.strictEqual(ld.itemListElement.length, gallery.TOPICS.length);
assert.strictEqual(ld.itemListElement[0].url, "https://lalabuba.com/de/ausmalbilder/weihnachten/");

console.log("topic-nav: all checks passed");

// Every topic and picture URL must match one of server.js's own route patterns. The
// 23 April slugs ("kinderfest-23-april") 404ed in English and German only, because those
// routes accepted letters but no digits (2026-12-24).
{
  const src = require("fs").readFileSync(require("path").join(__dirname, "../server.js"), "utf8");
  for (const [lang, root] of [["en", "\\/en\\/coloring-pages"], ["de", "\\/de\\/ausmalbilder"]]) {
    const res = [...src.matchAll(/p\.match\((\/\^.*?\$\/)\)/g)].map((m) => m[1]).filter((r) => r.startsWith("/^" + root + "\\/([a-z"))
      .map((r) => new RegExp(r.slice(1, -1)));
    assert.strictEqual(res.length, 3, `${lang}: topic, picture and print route found`);
    for (const id of gallery.TOPICS) {
      const u = nav.topicPageUrl(lang, id);
      if (!u) continue;
      for (const x of [u, `${u}cozy-easy/`, `${u}cozy-easy/print`]) {
        assert.ok(res.some((r) => { const m = r.exec(x); return m && m[1] === u.split("/").filter(Boolean).pop(); }), `no route for ${x}`);
      }
    }
  }
  console.log("ok  every English and German topic URL has a route");
}
