"use strict";
// Regression guard for the 2026-12-06/07 event-loop stalls: since L15 a sitemap build
// is ~17 MB of XML; built inline on the first request after the cache expired it held
// the only prod thread ~1.1-1.3 s and crawler pages were shed with 503.
//
// Checks, on a prod-sized fixture (never the live data/gallery.json):
//   1. the worker build is identical to the synchronous build
//   2. while the worker builds, the main event loop keeps ticking (no long stall)
//   3. a stale cache is served at once while ONE background rebuild runs
//   4. sitemapUrlsAsync() returns the same URLs as the sync API
//   5. /sitemap.xml, /sitemap-images.xml, /sitemaps/<file> serve the build (GET/HEAD/404)
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lala-sitemap-"));
const FILE = path.join(tmp, "gallery.json");
process.env.LALABUBA_GALLERY_FILE = FILE; // inherited by the worker thread

const TOPICS = require("../lib/gallery").TOPICS;
const fixture = {};
let n = 0;
for (const t of TOPICS) {
  fixture[t] = {};
  for (const d of ["easy", "medium", "hard"]) {
    fixture[t][d] = Array.from({ length: 3 }, (_, i) => ({
      id: `${t}-${d}-${i}`, subject: i % 3 ? `happy ${t} playing` : `${t}`,
      url: `/img/g/${t}-${d}-${100000 + n++}.png`, slug: `${t}-${d}${i ? "-" + (i + 1) : ""}`, date: "2026-11-01",
    }));
  }
}
fs.writeFileSync(FILE, JSON.stringify(fixture));

const sitemap = require("../lib/sitemap");

(async () => {
  // 1 + 2: worker build while measuring the main loop.
  let worst = 0, last = Date.now();
  const tick = setInterval(() => { const now = Date.now(); worst = Math.max(worst, now - last - 5); last = now; }, 5);
  const t0 = Date.now();
  const fromWorker = await sitemap.getSitemaps();
  clearInterval(tick);
  const workerMs = Date.now() - t0;
  assert.strictEqual(sitemap._workerBuilds(), 1, "first call builds in the worker");

  const sync = sitemap.buildAll();
  assert.ok(Object.keys(sync.files).length >= 12, "per-language files exist");
  assert.deepStrictEqual(Object.keys(fromWorker.files).sort(), Object.keys(sync.files).sort());
  for (const f of Object.keys(sync.files)) assert.strictEqual(fromWorker.files[f], sync.files[f], `${f} identical`);
  assert.strictEqual(fromWorker.index, sync.index);
  assert.strictEqual(fromWorker.imageIndex, sync.imageIndex);
  assert.deepStrictEqual(fromWorker.urls, sync.urls);
  const mb = Object.values(sync.files).reduce((a, x) => a + x.length, 0) / 1e6;
  // Receiving the strings is the only main-thread work; the build itself is off-thread.
  assert.ok(worst < 150, `main loop stalled ${worst} ms during a worker build (limit 150)`);

  // 3: stale-while-revalidate — age the cache, two requests, one rebuild, both immediate.
  fromWorker.at = 0;
  const a = Date.now();
  const r1 = await sitemap.getSitemaps();
  const r2 = await sitemap.getSitemaps();
  assert.ok(Date.now() - a < 50, "stale copy served immediately");
  assert.strictEqual(r1, fromWorker); assert.strictEqual(r2, fromWorker);
  await new Promise((r) => { const iv = setInterval(() => { if (sitemap._workerBuilds() >= 2) { clearInterval(iv); r(); } }, 10); });
  assert.strictEqual(sitemap._workerBuilds(), 2, "exactly one background rebuild");
  const fresh = await sitemap.getSitemaps();
  assert.notStrictEqual(fresh, fromWorker, "fresh copy replaces the stale one");

  // 4
  assert.deepStrictEqual(await sitemap.sitemapUrlsAsync(), sync.urls);

  // 5. the real routes through server.js (no database), on a cold cache
  sitemap._resetCache();
  const http = require("http");
  require("../lib/db").runMigrations = async () => {};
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
  const req = (method, u) => new Promise((resolve, reject) => {
    http.request({ host: "127.0.0.1", port, path: u, method }, (res) => {
      let b = ""; res.on("data", (c) => (b += c)); res.on("end", () => resolve({ status: res.statusCode, type: res.headers["content-type"], body: b }));
    }).on("error", reject).end();
  });
  const expect = {
    "/sitemap.xml": sync.index,
    "/sitemap-images.xml": sync.imageIndex,
    "/sitemaps/pages-de.xml": sync.files["pages-de.xml"],
    "/sitemaps/images-ru.xml": sync.files["images-ru.xml"],
  };
  for (const [u, body] of Object.entries(expect)) {
    const r = await req("GET", u);
    assert.strictEqual(r.status, 200, `${u} → ${r.status}`);
    assert.ok(/application\/xml/.test(r.type), `${u} content-type`);
    assert.strictEqual(r.body, body, `${u} body matches the build`);
  }
  const head = await req("HEAD", "/sitemaps/pages-en.xml");
  assert.strictEqual(head.status, 200); assert.strictEqual(head.body, "");
  assert.strictEqual((await req("GET", "/sitemaps/pages-xx.xml")).status, 404);

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`sitemap worker: OK (${mb.toFixed(1)} MB in ${workerMs} ms off-thread, main loop worst gap ${worst} ms; routes OK)`);
  process.exit(0); // server.js keeps timers alive
})().catch((e) => { console.error(e); process.exit(1); });
