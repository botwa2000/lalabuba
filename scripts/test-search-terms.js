#!/usr/bin/env node
// Unit tests for the search-terms work list (lib/search-terms.js) — no DB, no network.
//   node scripts/test-search-terms.js
"use strict";
const assert = require("assert");
const st = require("../lib/search-terms");

let n = 0;
const t = (name, fn) => { fn(); n++; console.log("  ✓", name); };
const U = (p) => "https://lalabuba.com" + p;
const row = (query, page, impressions, clicks, position, type = "web") =>
  ({ search_type: type, query, page: U(page), impressions, clicks, pos: position * impressions });

console.log("search-terms.js");
t("pages: hub, topic and picture are told apart", () => {
  assert.strictEqual(st.describePage(U("/")).kind, "hub");
  assert.strictEqual(st.describePage(U("/de/ausmalbilder/")).kind, "hub");
  assert.strictEqual(st.describePage(U("/de/ausmalbilder/einhorn/")).kind, "topic");
  const pic = st.describePage(U("/de/ausmalbilder/einhorn/unicorn-hard-3/"));
  assert.strictEqual(pic.kind, "picture");
  assert.ok(pic.words.includes("einhorn"));
});
t("generic coloring words carry no topic", () => {
  assert.deepStrictEqual(st.topicWords("ausmalbilder kostenlos zum ausdrucken"), []);
  assert.deepStrictEqual(st.topicWords("Coloriage à imprimer gratuit"), []);
  assert.deepStrictEqual(st.topicWords("einhorn ausmalbilder"), ["einhorn"]);
  assert.deepStrictEqual(st.topicWords("раскраска дракон"), ["дракон"]);
});
t("inflected and non-Latin terms match their topic page", () => {
  const ru = st.describePage(U("/raskraski/drakon/"));
  assert.strictEqual(ru.kind, "topic");
  assert.ok(st.pageMatches(ru.words, st.topicWords("раскраски драконы"), "раскраски драконы"));
  const de = st.describePage(U("/de/ausmalbilder/einhorn/"));
  assert.ok(st.pageMatches(de.words, st.topicWords("einhörner ausmalen"), "einhörner ausmalen"));
  assert.ok(!st.pageMatches(de.words, st.topicWords("pferd ausmalbild"), "pferd ausmalbild"));
});
t("almost there: position 4–20 with ≥20 impressions", () => {
  const l = st.worklistFrom([row("einhorn ausmalbilder", "/de/ausmalbilder/einhorn/", 40, 1, 9.2)]);
  assert.deepStrictEqual(l.map((x) => x.kind), ["almost"]);
  assert.strictEqual(st.worklistFrom([row("einhorn ausmalbilder", "/de/ausmalbilder/einhorn/", 19, 0, 9)]).length, 0);
  assert.strictEqual(st.worklistFrom([row("einhorn ausmalbilder", "/de/ausmalbilder/einhorn/", 50, 0, 25)]).length, 0);
});
t("ranks but no clicks: position ≤5, CTR <2 %", () => {
  const l = st.worklistFrom([row("einhorn ausmalbilder", "/de/ausmalbilder/einhorn/", 100, 1, 3.1)]);
  assert.deepStrictEqual(l.map((x) => x.kind), ["noclick"]);
  assert.strictEqual(st.worklistFrom([row("einhorn ausmalbilder", "/de/ausmalbilder/einhorn/", 100, 5, 3.1)]).length, 0);
});
t("competing: 2+ of our pages with ≥5 impressions each", () => {
  const l = st.worklistFrom([
    row("einhorn ausmalbilder", "/de/ausmalbilder/einhorn/", 12, 0, 30),
    row("einhorn ausmalbilder", "/de/ausmalbilder/einhorn/unicorn-easy-1/", 8, 0, 35),
    row("einhorn ausmalbilder", "/de/", 2, 0, 40)]);
  const c = l.find((x) => x.kind === "competing");
  assert.ok(c);
  assert.strictEqual(c.pages.length, 2);
  assert.strictEqual(c.impressions, 22);
  assert.strictEqual(c.page, U("/de/ausmalbilder/einhorn/"));
});
t("missing page: only a hub or an unrelated page ranks", () => {
  const hubOnly = st.worklistFrom([row("pferd ausmalbilder", "/de/ausmalbilder/", 15, 0, 40)]);
  assert.deepStrictEqual(hubOnly.map((x) => x.kind), ["missing"]);
  const unrelated = st.worklistFrom([row("pferd ausmalbilder", "/de/ausmalbilder/einhorn/", 15, 0, 40)]);
  assert.deepStrictEqual(unrelated.map((x) => x.kind), ["missing"]);
  assert.strictEqual(st.worklistFrom([row("einhorn ausmalbilder", "/de/ausmalbilder/", 15, 0, 40)]).length
    + st.worklistFrom([row("einhorn ausmalbilder", "/de/ausmalbilder/einhorn/", 15, 0, 40)]).length, 1,
    "a hub ranking for a topic we have is missing; the topic page ranking is not");
  assert.strictEqual(st.worklistFrom([row("ausmalbilder kostenlos", "/de/ausmalbilder/", 50, 0, 40)]).length, 0, "generic term belongs on the hub");
});
t("web and image search are separate terms", () => {
  const l = st.worklistFrom([
    row("einhorn ausmalbilder", "/de/ausmalbilder/einhorn/", 12, 0, 30, "web"),
    row("einhorn ausmalbilder", "/de/ausmalbilder/einhorn/unicorn-easy-1/", 8, 0, 35, "image")]);
  assert.ok(!l.some((x) => x.kind === "competing"));
});
t("ranked by impressions, rank starts at 1", () => {
  const l = st.worklistFrom([
    row("einhorn ausmalbilder", "/de/ausmalbilder/einhorn/", 40, 1, 9),
    row("drachen ausmalbilder", "/de/ausmalbilder/drache/", 90, 1, 12)]);
  assert.deepStrictEqual(l.map((x) => [x.rank, x.query]), [[1, "drachen ausmalbilder"], [2, "einhorn ausmalbilder"]]);
});

console.log(`\n${n} search-terms tests passed`);
