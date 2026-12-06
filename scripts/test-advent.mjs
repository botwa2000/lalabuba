// Advent calendar (growth plan R1): door list, labels, page link season, date logic.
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
ok("page link only on Christmas topics, only 1 Dec – 6 Jan", () => {
  const dec = new Date("2026-12-04T12:00:00Z"), jan7 = new Date("2027-01-07T12:00:00Z"), jan6 = new Date("2027-01-06T12:00:00Z");
  assert.ok(advent.linkHtml("pl", "adventskalender", dec).includes('href="/?advent=1"'));
  assert.ok(advent.linkHtml("pl", "adventskalender", dec).includes("Kalendarz adwentowy"));
  assert.strictEqual(advent.linkHtml("pl", "car", dec), "");
  assert.ok(advent.linkHtml("en", "santa", jan6));
  assert.strictEqual(advent.linkHtml("en", "santa", jan7), "");
  for (const l of LANGS) assert.ok(advent.LINK_TEXT[l], l);
});
ok("header link: inside .lp-hero-inner on any topic page, 1 Dec – 6 Jan, once", () => {
  const dec = new Date("2026-12-06T12:00:00Z"), jan7 = new Date("2027-01-07T12:00:00Z");
  const page = `<body><div class="lp-hero">\n  <div class="lp-hero-inner">\n    <h1>Araba</h1>\n    <a href="/?s=1&q=car&d=easy" class="lp-cta">Boya</a>\n  </div>\n</div>\n<div class="legal-content lp-wide">x</div></body>`;
  const out = advent.withHeroLink(page, "tr", dec);
  const hero = out.slice(out.indexOf('<div class="lp-hero-inner"'), out.indexOf('<div class="legal-content'));
  assert.ok(hero.includes('href="/?advent=1"') && hero.includes("Advent Takvimi"), "link in the header");
  assert.ok(hero.indexOf('class="lp-cta"') < hero.indexOf("lp-advent-hero"), "under the main button");
  assert.ok(/lp-advent-hero[\s\S]*<\/div>\n<\/div>\n<div class="legal-content/.test(out), "inner + outer hero divs still close");
  assert.strictEqual(advent.withHeroLink(out, "tr", dec), out, "not added twice");
  assert.strictEqual(advent.withHeroLink(page, "tr", jan7), page, "off after 6 Jan");
  assert.strictEqual(advent.withHeroLink("<p>no hero</p>", "en", dec), "<p>no hero</p>");
});

// adventDay is pure; the module's i18n import needs a browser-ish global.
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
Object.defineProperty(globalThis, "navigator", { value: { language: "en", languages: ["en"] }, configurable: true });
globalThis.document = { documentElement: { lang: "en" }, querySelectorAll: () => [], getElementById: () => null, addEventListener() {} };
globalThis.window = globalThis;
const { adventDay } = await import("../public/js/advent.js");
ok("which door is today (device's local date)", () => {
  assert.strictEqual(adventDay(new Date(2026, 10, 30)), 0);
  assert.strictEqual(adventDay(new Date(2026, 11, 1)), 1);
  assert.strictEqual(adventDay(new Date(2026, 11, 4)), 4);
  assert.strictEqual(adventDay(new Date(2026, 11, 24)), 24);
  assert.strictEqual(adventDay(new Date(2026, 11, 31)), 24);
  assert.strictEqual(adventDay(new Date(2027, 0, 6)), 24);
  assert.strictEqual(adventDay(new Date(2027, 0, 7)), 0);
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
console.log(`\nadvent + daily: ${n} passed`);
