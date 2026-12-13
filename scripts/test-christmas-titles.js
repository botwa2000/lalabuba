// Checks for the CP1+ changes (2026-11-28): Christmas & winter titles in 12
// languages (lib/title-overrides.js) and the challenge link preview
// (lib/challenge-preview.js). Run: node scripts/test-christmas-titles.js
const assert = require("assert");
const titles = require("../lib/title-overrides");
const { TOPICS } = require("../lib/seasonal-topics");
const { TOPIC_META } = require("../lib/gallery");
const { topicPageUrl } = require("../lib/topic-nav");
const preview = require("../lib/challenge-preview");

let n = 0;
const ok = (name, fn) => { fn(); n++; console.log(`  ✓ ${name}`); };
const LANGS = ["en", "de", "fr", "es", "pt", "ru", "it", "nl", "pl", "tr", "zh", "hi"];
const len = (s) => [...s].length;

ok("every Christmas/winter topic page in every language has a title + description", () => {
  const o = titles.seasonalOverrides();
  for (const [id] of Object.entries(TOPICS)) {
    if (TOPIC_META[id]?.season !== "christmas") continue;
    for (const l of LANGS) {
      const url = topicPageUrl(l, id);
      if (!url) continue;
      const f = titles.forPath(url);
      assert(f, `${l} ${id} ${url}`);
      assert(len(f.title) <= 60, `title > 60: ${f.title}`);
      assert(len(f.desc) <= 155, `desc > 155: ${f.desc}`);
      // Hand-written "ranks but no clicks" rewrites (2026-12-03) win and may drop the PDF lead.
      if (titles.OVERRIDES[url]) continue;
      assert(/PDF/.test(f.title) && /PDF/.test(f.desc), `no PDF lead: ${f.title}`);
    }
  }
  assert(Object.keys(o).length >= 120, `only ${Object.keys(o).length} pages`);
});

ok("titles lead with the searched form (lebkuchen, pan di zenzero, angelo di natale)", () => {
  assert(titles.forPath("/de/ausmalbilder/lebkuchen/").title.startsWith("Lebkuchen Ausmalbilder"));
  assert(titles.forPath("/disegni-da-colorare/pan-di-zenzero/").title.startsWith("Pan di zenzero da colorare"));
  assert(titles.forPath("/disegni-da-colorare/angelo-di-natale/").title.startsWith("Angelo di Natale da colorare"));
  assert(titles.forPath("/de/ausmalbilder/nikolaus/"), "German-only Nikolaus page");
});

ok("hand-written L1b titles still win", () => {
  assert.strictEqual(titles.forPath("/boyama-sayfalari/roket/").title, titles.OVERRIDES["/boyama-sayfalari/roket/"][0]);
});

ok("picture pages: ≤ 60 / 155, falls back to the topic name when the subject is long", () => {
  for (const l of LANGS) {
    const o = titles.seasonalPicture(l, { subject: "Lebkuchenmann mit Zuckerguss-Knöpfen und Zipfelmütze", diff: "Mittel 🌟🌟", topicName: "Lebkuchen" });
    assert(len(o.title) <= 60 && len(o.desc) <= 155, `${l}: ${o.title}`);
    assert(!/🌟/.test(o.title), "stars stripped");
  }
});

ok("challenge preview: only our own stored picture, never the subject text", () => {
  const fs = require("fs");
  const html = '<head><meta property="og:title" content="x" /><meta property="og:image" content="y" /></head>';
  const p = (q) => preview.withPreview(html, new URLSearchParams(q));
  assert.strictEqual(p("s=1&img=https://evil.example/x.png"), null);
  assert.strictEqual(p("s=1&img=/img/g/../../etc/passwd"), null);
  assert.strictEqual(p("s=1&img=/img/g/does-not-exist.png"), null);
  assert.strictEqual(p("img=/img/g/x.png"), null);
  // With a real stored file (created for the test, removed after).
  const dir = require("path").join(__dirname, "..", "data", "images", "g");
  fs.mkdirSync(dir, { recursive: true });
  const f = require("path").join(dir, "qa-test-preview.png");
  const made = !fs.existsSync(f);
  if (made) fs.writeFileSync(f, "x");
  try {
    const out = p("s=1&q=<script>alert(1)</script>BAD&img=/img/g/qa-test-preview.png&l=tr");
    assert(out && out.includes("/img/og/g-qa-test-preview.png"), "card url");
    assert(out.includes(preview.STRINGS.tr[0]), "Turkish title");
    assert(!/BAD|<script>alert/.test(out), "subject never in the preview");
    assert(out.includes('content="noindex"'));
    const en = p("s=1&img=/img/g/qa-test-preview.png&l=xx");
    assert(en.includes(preview.STRINGS.en[0]), "unknown language → English");
  } finally { if (made) fs.unlinkSync(f); }
});

console.log(`\nchristmas-titles: ${n} passed`);
