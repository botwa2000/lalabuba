"use strict";
// Regression guard for the 2026-11-28..30 prod outages: crawler bursts made every
// SEO page re-parse the 200 KB gallery.json ~70-260 times, the event loop stalled,
// /api/health timed out, Swarm killed the only replica and children's drawings got
// 502 → "The drawing service is busy". See lib/gallery.js + lib/load-guard.js.
//
// Checks, on a realistic fixture (never the live data/gallery.json):
//   1. the manifest is parsed ONCE no matter how many pages render
//   2. the shared snapshot is frozen; writers get a private copy; saves are seen
//   3. a change to the file by another process is picked up
//   4. real page renders (picture, topic, hub) stay within a CPU budget
//   5. load-guard: what may be shed, and how a restart is classified
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lala-gallery-"));
const FILE = path.join(tmp, "gallery.json");
process.env.LALABUBA_GALLERY_FILE = FILE;
process.env.LALABUBA_RUNTIME_STATE = path.join(tmp, "runtime-state.json"); // never the live data volume

// ~prod-sized fixture: every topic × 3 difficulties × 9 pictures.
const TOPICS = require("../lib/gallery").TOPICS; // module load reads nothing yet
const fixture = {};
let n = 0;
for (const t of TOPICS) {
  fixture[t] = {};
  for (const d of ["easy", "medium", "hard"]) {
    fixture[t][d] = Array.from({ length: 9 }, (_, i) => ({
      id: `${t}-${d}-${i}`, subject: i % 3 ? `happy ${t} playing` : `${t}`,
      url: `/img/g/${t}-${d}-${100000 + n++}.png`, slug: `${t}-${d}${i ? "-" + (i + 1) : ""}`, date: "2026-11-01",
    }));
  }
}
fs.writeFileSync(FILE, JSON.stringify(fixture, null, 2));
assert.ok(fs.statSync(FILE).size > 100_000, "fixture should be prod-sized");

const gallery = require("../lib/gallery");
const nav = require("../lib/topic-nav");

// 1. one parse for many reads
const before = gallery._galleryReads();
for (let i = 0; i < 500; i++) {
  for (const t of TOPICS.slice(0, 10)) { gallery.getAllForTopic(t); gallery.hasImages(t); }
  gallery.getGallery(); gallery.getImages("cat", "easy"); gallery.getTodayEntry();
}
nav.topicNavSection("de", "cat"); nav.topicNavSection("ru", "cat");
assert.ok(gallery._galleryReads() - before <= 1, `gallery.json parsed ${gallery._galleryReads() - before}x for 500 rounds — must be cached`);

// 2. frozen snapshot, private writable copy, saves visible at once
assert.ok(Object.isFrozen(gallery.getGallery()), "shared snapshot must be frozen");
assert.ok(Object.isFrozen(gallery.getAllForTopic("cat").easy[0]), "topic entries must be frozen");
assert.throws(() => { gallery.getGallery().cat.easy[0].slug = "x"; }, TypeError);
const copy = gallery.getGalleryForWrite();
assert.ok(!Object.isFrozen(copy) && !Object.isFrozen(copy.cat.easy[0]), "writer copy must be mutable");
copy.cat.easy[0].subject = "saved subject";
gallery.saveGallery(copy);
assert.strictEqual(gallery.getAllForTopic("cat").easy[0].subject, "saved subject", "a save must be visible immediately");

(async () => {
  // 3. another process rewrites the file (deploy / admin script): seen within the recheck window
  const ext = JSON.parse(fs.readFileSync(FILE, "utf8"));
  ext.cat.easy[0].subject = "external edit";
  fs.writeFileSync(FILE, JSON.stringify(ext));
  await new Promise((r) => setTimeout(r, 2100));
  assert.strictEqual(gallery.getAllForTopic("cat").easy[0].subject, "external edit", "external change must be picked up");

  // 4. real renders through server.js, without a database
  const db = require("../lib/db");
  db.runMigrations = async () => {};
  process.env.PORT = "0"; process.env.HOST = "127.0.0.1";
  const origListen = http.Server.prototype.listen;
  const listening = new Promise((resolve) => {
    http.Server.prototype.listen = function (...a) {
      const s = origListen.apply(this, a);
      this.once("listening", () => resolve(this.address().port));
      return s;
    };
  });
  require("../server.js");
  const port = await listening;
  http.Server.prototype.listen = origListen;

  const get = (u) => new Promise((resolve, reject) => {
    http.get({ host: "127.0.0.1", port, path: u }, (res) => { let b = ""; res.on("data", (c) => (b += c)); res.on("end", () => resolve({ status: res.statusCode, body: b })); }).on("error", reject);
  });
  const pages = {
    picture: `${nav.topicPageUrl("ru", "cat")}${fixture.cat.medium[1].slug}`,
    pictureDe: `${nav.topicPageUrl("de", "dragon")}${fixture.dragon.easy[0].slug}`,
    topic: nav.topicPageUrl("nl", "cat") || nav.topicPageUrl("en", "cat"),
    hubRu: "/raskraski",
    hubDe: "/de/ausmalbilder/",
  };
  for (const [k, u] of Object.entries(pages)) {
    const r = await get(u);
    assert.strictEqual(r.status, 200, `${k} ${u} → ${r.status}`);
  }
  const reads0 = gallery._galleryReads();
  const ROUNDS = 20;
  const t0 = process.hrtime.bigint();
  for (let i = 0; i < ROUNDS; i++) for (const u of Object.values(pages)) await get(u);
  const avgMs = Number(process.hrtime.bigint() - t0) / 1e6 / (ROUNDS * Object.keys(pages).length);
  assert.ok(gallery._galleryReads() - reads0 <= 1, `page renders re-parsed gallery.json ${gallery._galleryReads() - reads0}x`);
  // Before the fix: 60-230 ms per page on a dev box. Budget leaves room for slow CI.
  assert.ok(avgMs < 40, `SEO page render averaged ${avgMs.toFixed(1)} ms — over the 40 ms budget (crawler bursts stall prod)`);

  // 5. load guard
  const lg = require("../lib/load-guard");
  const R = (method, url) => ({ method, url });
  assert.ok(lg._isSheddable(R("GET", "/raskraski/koshka/cat-easy")));
  assert.ok(lg._isSheddable(R("GET", "/?d=easy&q=cat&s=1")));
  for (const [m, u] of [["POST", "/api/generate-image"], ["GET", "/api/health"], ["GET", "/api/drawing-config"],
    ["GET", "/js/main.js?v=1"], ["GET", "/img/g/x.png"], ["GET", "/admin/stats"], ["POST", "/raskraski"], ["GET", "/sitemap.xml"]]) {
    assert.ok(!lg._isSheddable(R(m, u)), `${m} ${u} must never be shed`);
  }
  const now = Date.now();
  assert.ok(lg._classifyPrevious({ commit: "abc", beatAt: now - 40_000 }, "abc", now), "same build, recent beat, no clean exit = unplanned");
  assert.strictEqual(lg._classifyPrevious({ commit: "abc", beatAt: now - 40_000, clean: true }, "abc", now), null, "SIGTERM = planned");
  assert.strictEqual(lg._classifyPrevious({ commit: "abc", beatAt: now - 40_000 }, "def", now), null, "new build = deploy");
  assert.strictEqual(lg._classifyPrevious({ commit: "abc", beatAt: now - 3600_000 }, "abc", now), null, "long gap = host maintenance");
  assert.strictEqual(lg._classifyPrevious(null, "abc", now), null);

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`test-gallery-cache: OK (1 parse, render avg ${avgMs.toFixed(1)} ms/page)`);
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
