// Advent calendar (growth plan R1): door list, labels, seasonal theme (lib/season.js), date logic.
//   node scripts/test-advent.mjs
import assert from "node:assert";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const advent = require("../lib/advent.js");
let n = 0;
const ok = (name, fn) => { fn(); n++; console.log("  ✓ " + name); };

const LANGS = ["en", "de", "ru", "fr", "es", "pt", "it", "nl", "pl", "tr", "zh", "hi"];
ok("24 doors, days 1–24, distinct library pictures + a bonus", () => {
  const { doors, bonus } = advent.doors("en");
  assert.deepStrictEqual(doors.map((d) => d.day), Array.from({ length: 24 }, (_, i) => i + 1));
  const urls = [...doors.map((d) => d.url), bonus.url];
  assert.strictEqual(new Set(urls).size, 25);
  for (const u of urls) assert.match(u, /^\/img\/g\/[a-z]+-easy-\d+\.png$/);
});
ok("every door has a label in all 12 languages (not the English subject)", () => {
  for (const l of LANGS.filter((x) => x !== "en")) {
    for (const d of advent.doors(l).doors) assert.notStrictEqual(d.label.toLowerCase(), d.subject.toLowerCase(), `${l} day ${d.day}`);
  }
});
const season = require("../lib/season.js");
const at = (d) => new Date(d + "T12:00:00Z");
ok("theme by date: first Advent Sunday – 26 Dec, then winter to 28 Jan", () => {
  assert.strictEqual(season.firstAdvent(2026).toISOString().slice(0, 10), "2026-11-29");
  assert.strictEqual(season.firstAdvent(2027).toISOString().slice(0, 10), "2027-11-28");
  assert.strictEqual(season.firstAdvent(2022).toISOString().slice(0, 10), "2022-11-27"); // 25 Dec is a Sunday
  for (const [d, t] of [["2026-12-26", "advent"], ["2026-12-27", "winter"], ["2026-12-30", "winter"], ["2027-01-28", "winter"], ["2027-01-29", null],
    ["2027-07-01", null], ["2027-11-27", null], ["2027-11-28", "advent"], ["2027-12-01", "advent"]]) assert.strictEqual(season.theme(at(d)), t, d);
});
ok("the config key overrides the date", () => {
  season._mode("off"); assert.strictEqual(season.theme(at("2027-12-04")), null);
  season._mode("winter"); assert.strictEqual(season.theme(at("2027-12-04")), "winter");
  season._mode("advent"); assert.strictEqual(season.info("de", at("2026-12-30")).theme, "advent");
  season._mode("auto");
});
ok("/api/season: winter page, heading and line in all 12 languages", () => {
  const seen = new Set();
  for (const l of LANGS) {
    const { theme, winter } = season.info(l, at("2026-12-30"));
    assert.strictEqual(theme, "winter");
    assert.ok(winter.url && winter.title && winter.name && winter.line, l);
    seen.add(winter.url); seen.add(winter.line);
    assert.ok(advent.LINK_TEXT[l], l);
  }
  assert.strictEqual(seen.size, 24);
  assert.strictEqual(season.info("tr", at("2026-12-30")).winter.title, "Kış Boyama Sayfaları");
  assert.deepStrictEqual(season.info("en", at("2027-05-01")), { theme: null, winter: null });
});
ok("header link: calendar in Advent, winter page after it, on any topic page, once", () => {
  const dec = at("2026-12-06"), after = at("2026-12-30"), feb = at("2027-02-07");
  const page = `<body><div class="lp-hero">\n  <div class="lp-hero-inner">\n    <h1>Araba</h1>\n    <a href="/?s=1&q=car&d=easy" class="lp-cta">Boya</a>\n  </div>\n</div>\n<div class="legal-content lp-wide">x</div></body>`;
  for (const [now, href, text] of [[dec, "/?advent=1", "Advent Takvimi"], [after, season.info("tr", after).winter.url, "Kış Boyama Sayfaları"]]) {
    const out = season.withHeroLink(page, "tr", "car", now);
    const hero = out.slice(out.indexOf('<div class="lp-hero-inner"'), out.indexOf('<div class="legal-content'));
    assert.ok(hero.includes(`href="${href}"`) && hero.includes(text), "link in the header");
    assert.ok(hero.indexOf('class="lp-cta"') < hero.indexOf("lp-season-hero"), "under the main button");
    assert.ok(/lp-season-hero[\s\S]*<\/div>\n<\/div>\n<div class="legal-content/.test(out), "inner + outer hero divs still close");
    assert.strictEqual(season.withHeroLink(out, "tr", "car", now), out, "not added twice");
  }
  assert.ok(!season.withHeroLink(page, "tr", "adventskalender", after).includes("advent=1"), "Christmas pages no longer promote the calendar");
  assert.strictEqual(season.withHeroLink(page, "tr", "winter", after), page, "not on the winter page itself");
  assert.strictEqual(season.withHeroLink(page, "tr", "car", feb), page, "nothing after the season");
  assert.strictEqual(season.withHeroLink("<p>no hero</p>", "en", "car", dec), "<p>no hero</p>");
});
ok("hubs lead with winter from 27 December, with Christmas before", () => {
  const { seasonsInOrder, sectionExtras } = require("../lib/seasonal-topics.js");
  assert.strictEqual(seasonsInOrder(new Date(2026, 11, 20))[0], "christmas");
  assert.strictEqual(seasonsInOrder(new Date(2026, 11, 30))[0], "winter");
  assert.deepStrictEqual(sectionExtras("winter", new Date(2026, 11, 30)), ["schneemann", "winteranimals"]);
});

// adventDay is pure; the module's i18n import needs a browser-ish global.
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
Object.defineProperty(globalThis, "navigator", { value: { language: "en", languages: ["en"] }, configurable: true });
globalThis.document = { documentElement: { lang: "en" }, querySelectorAll: () => [], getElementById: () => null, addEventListener() {} };
globalThis.window = globalThis;
const { adventDay, setAdventOn, todayDoor } = await import("../public/js/advent.js");
ok("which door is today (device's local date)", () => {
  assert.strictEqual(adventDay(new Date(2026, 10, 30)), 0);
  assert.strictEqual(adventDay(new Date(2026, 11, 1)), 1);
  assert.strictEqual(adventDay(new Date(2026, 11, 4)), 4);
  assert.strictEqual(adventDay(new Date(2026, 11, 24)), 24);
  assert.strictEqual(adventDay(new Date(2026, 11, 31)), 24);
  assert.strictEqual(adventDay(new Date(2027, 0, 6)), 24);
  assert.strictEqual(adventDay(new Date(2027, 0, 7)), 0);
});
ok("no door unless the server says Advent", () => {
  assert.strictEqual(todayDoor(), null);
  setAdventOn(true);
  assert.ok(todayDoor().day >= 1);
  setAdventOn(false);
  assert.strictEqual(todayDoor(), null);
});
console.log(`\nadvent: ${n} passed`);

// R2: today's picture + tomorrow's teaser.
const daily = require("../lib/daily-picture.js");
const now = new Date("2026-12-04T12:00:00Z");
console.log("daily picture");
ok("in Advent today = today's door, tomorrow = next door", () => {
  const d = daily.daily("de", "2026-12-04", now);
  assert.strictEqual(d.today.advent, 4);
  assert.strictEqual(d.tomorrow.advent, 5);
  assert.strictEqual(d.today.url, advent.doors("de").doors[3].url);
});
ok("the client's date counts only within a day of the server's", () => {
  assert.strictEqual(daily.daily("en", "2026-12-05", now).today.date, "2026-12-05");
  assert.strictEqual(daily.daily("en", "2026-12-20", now).today.date, "2026-12-04");
  assert.strictEqual(daily.daily("en", "junk", now).today.date, "2026-12-04");
});
ok("27 Dec – 6 Jan: a different winter picture every day; no Christmas picture after 26 Dec", () => {
  // The pictures live on the server's volume, so the library is a stand-in here.
  const gallery = require("../lib/gallery.js"), real = gallery.getAllForTopic;
  const COUNT = { winter: 3, schneemann: 8, winteranimals: 4 };
  gallery.getAllForTopic = (t) => ({ easy: Array.from({ length: COUNT[t] || 2 }, (_, i) => ({ url: `/img/g/${t}-easy-${i}.png`, subject: `${t} ${i % 6}` })) });
  try {
    const day = (i) => daily.pictureFor(new Date(Date.UTC(2026, 11, 27 + i)), "tr");
    const eleven = Array.from({ length: 11 }, (_, i) => day(i));
    for (const p of eleven) assert.ok(season.WINTER_TOPICS.includes(p.topic), p.topic);
    assert.strictEqual(new Set(eleven.map((p) => p.subject)).size, 11);
    const later = new Set();
    for (let i = 11; i < 330; i++) {
      const p = day(i);
      later.add(p.topic);
      if (gallery.TOPIC_META[p.topic].season === "christmas") assert.ok(season.WINTER_TOPICS.includes(p.topic) && i < 65, `${p.date} ${p.topic}`);
    }
    assert.ok(later.size > 10, "all topics again from 7 January");
  } finally { gallery.getAllForTopic = real; }
});
console.log(`\nadvent + daily: ${n} passed`);
