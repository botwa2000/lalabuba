"use strict";
// The public picture library's person-in-the-loop step (owner rule 2026-12-12):
// a new library / daily picture must pass both moderation layers on every run,
// lands in a private folder as `review: "pending"`, and reaches children and
// crawlers only after someone approves it in /admin/stats → Safety.
// Offline: image provider and moderation are stubbed; all data in a temp dir.
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { Readable } = require("stream");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lala-libreview-"));
process.env.LALABUBA_DATA_DIR = tmp;
process.env.LALABUBA_GALLERY_FILE = path.join(tmp, "gallery.json");
process.env.LALABUBA_RUNTIME_STATE = path.join(tmp, "runtime-state.json");
process.env.GALLERY_ADMIN_KEY = "test-admin-key";

const root = path.join(__dirname, "..");
const stub = (file, exports) => { const id = require.resolve(path.join(root, file)); require.cache[id] = { id, filename: id, loaded: true, exports }; };
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
stub("lib/image-providers.js", {
  buildPrompt: (s) => s,
  generateImage: async () => ({ buffer: PNG, contentType: "image/png", provider: "stub" }),
});
let verdict = { allow: true, category: null, runs: 3 };
let libraryChecks = 0;
class ModerationUnavailableError extends Error {}
stub("lib/moderation.js", {
  checkLibraryPicture: async () => { libraryChecks++; if (verdict instanceof Error) throw verdict; return verdict; },
  ModerationUnavailableError,
});

// 9 published pictures in cat/easy, so the slot is full before anything new arrives.
const published = Array.from({ length: 9 }, (_, i) => ({ id: `cat-easy-${i}`, subject: "cat", url: `/img/g/cat-easy-${i}.png`, slug: `cat-easy-${i}`, date: "2026-11-01" }));
fs.writeFileSync(process.env.LALABUBA_GALLERY_FILE, JSON.stringify({ cat: { easy: published } }));

const gallery = require("../lib/gallery");
const handler = require("../api/admin/library-review");

const G = path.join(tmp, "images", "g"), P = path.join(tmp, "library-pending"), Q = path.join(tmp, "reports", "quarantine");
const fileOf = (url) => url.split("/").pop();

async function call(method, query, body, key = "test-admin-key") {
  const req = Readable.from(body ? [JSON.stringify(body)] : []);
  req.method = method; req.url = "/api/admin/library-review" + (query || ""); req.headers = key ? { "x-admin-key": key } : {};
  const res = { status: 0, body: null, writeHead(s) { this.status = s; }, end(b) { this.body = b; } };
  await handler(req, res);
  let json = null; try { json = JSON.parse(res.body); } catch { /* image */ }
  return { status: res.status, json, raw: res.body };
}

let n = 0, failed = 0;
async function t(name, fn) {
  n++;
  try { await fn(); console.log("  ok  " + name); }
  catch (e) { failed++; console.log("FAIL  " + name + "\n      " + e.stack); }
}

(async () => {
  let a, b, d;

  await t("a refused picture stores nothing", async () => {
    verdict = { allow: false, category: "sexual", run: 2 };
    await assert.rejects(gallery.generateAndUpload("cat", "easy", "cat-easy"), /refused by moderation \(sexual, run 2\)/);
    assert.ok(!fs.existsSync(P) || !fs.readdirSync(P).length);
    assert.ok(!fs.existsSync(G) || !fs.readdirSync(G).length);
  });
  await t("a moderation outage stores nothing", async () => {
    verdict = new ModerationUnavailableError("second opinion gave no verdict on run 1");
    await assert.rejects(gallery.generateAndUpload("cat", "easy", "cat-easy"), ModerationUnavailableError);
    assert.ok(!fs.existsSync(P) || !fs.readdirSync(P).length);
  });

  await t("a passing picture goes to the PRIVATE folder, not the public one", async () => {
    verdict = { allow: true, category: null, runs: 3 };
    libraryChecks = 0;
    ({ url: a } = await gallery.generateAndUpload("cat", "easy", "cat-easy"));
    assert.strictEqual(libraryChecks, 1, "checkLibraryPicture (both layers × LIBRARY_RUNS) is the gate");
    assert.ok(fs.existsSync(path.join(P, fileOf(a))));
    assert.ok(!fs.existsSync(path.join(G, fileOf(a))), "never in the served folder before approval");
    await gallery.addToGallery("cat", "easy", "cat", a);
    ({ url: b } = await gallery.generateAndUpload("dog", "easy", "dog-easy"));
    await gallery.addToGallery("dog", "easy", "dog", b);
    ({ url: d } = await gallery.generateAndUpload("snow", "easy", "daily-easy"));
    await gallery.addDailyImage("snow", "easy", d);
  });

  await t("pending pictures are invisible to every public reader", () => {
    const pub = JSON.stringify(gallery.getGallery());
    for (const u of [a, b, d]) assert.ok(!pub.includes(u), u + " leaked into the public manifest");
    assert.strictEqual(gallery.getAllForTopic("cat").easy.length, 9);
    assert.ok(!gallery.getImages("cat", "easy").some((e) => e.url === a));
    assert.ok(!gallery.hasImages("dog"), "a topic with only pending pictures has no images");
    assert.ok(!JSON.stringify(gallery.getTodayEntry() || {}).includes(d));
  });

  await t("a pending picture never pushes a published one out", () => {
    const raw = gallery.getGalleryForWrite().cat.easy;
    assert.strictEqual(raw.length, 10);
    assert.strictEqual(raw.filter((e) => !e.review).length, 9);
    assert.strictEqual(gallery.slotCount("cat", "easy"), 10, "topup counts pending, so it does not refill");
    assert.strictEqual(gallery.slotCount("dog", "easy"), 1);
  });

  await t("the queue lists all three, with a private preview", async () => {
    const r = await call("GET");
    assert.strictEqual(r.status, 200);
    assert.deepStrictEqual(r.json.pending.map((p) => p.url).sort(), [a, b, d].sort());
    const img = await call("GET", "?preview=" + encodeURIComponent(a));
    assert.strictEqual(img.status, 200);
    assert.ok(Buffer.isBuffer(img.raw) && img.raw.equals(PNG));
  });

  await t("no admin key → 401; published or crafted urls → 404", async () => {
    assert.strictEqual((await call("GET", "", null, null)).status, 401);
    assert.strictEqual((await call("POST", "", { url: a, verdict: "approve" }, "wrong")).status, 401);
    assert.strictEqual((await call("GET", "?preview=" + encodeURIComponent("/img/g/cat-easy-0.png"))).status, 404);
    assert.strictEqual((await call("GET", "?preview=" + encodeURIComponent("/img/g/../../gallery.json"))).status, 404);
    assert.strictEqual((await call("POST", "", { url: "/img/g/cat-easy-0.png", verdict: "reject" })).status, 404);
    assert.strictEqual((await call("POST", "", { url: a, verdict: "maybe" })).status, 400);
  });

  await t("approve publishes: file to the served folder, entry live, slot back to 9", async () => {
    const r = await call("POST", "", { url: a, verdict: "approve" });
    assert.strictEqual(r.status, 200);
    assert.ok(fs.existsSync(path.join(G, fileOf(a))) && !fs.existsSync(path.join(P, fileOf(a))));
    const easy = gallery.getAllForTopic("cat").easy;
    assert.strictEqual(easy.length, 9);
    assert.strictEqual(easy[0].url, a, "the new picture is first");
    assert.strictEqual(easy[0].reviewed.length, 10);
    assert.ok(!easy.some((e) => e.url === "/img/g/cat-easy-8.png"), "oldest published one dropped");
    assert.strictEqual((await call("POST", "", { url: a, verdict: "approve" })).status, 404, "only once");
  });

  await t("approving the daily picture shows it on today's daily entry", async () => {
    assert.strictEqual((await call("POST", "", { url: d, verdict: "approve" })).status, 200);
    assert.ok(JSON.stringify(gallery.getTodayEntry()).includes(d));
  });

  await t("reject removes it and keeps the file only in quarantine", async () => {
    assert.strictEqual((await call("POST", "", { url: b, verdict: "reject" })).status, 200);
    assert.ok(!fs.existsSync(path.join(P, fileOf(b))) && !fs.existsSync(path.join(G, fileOf(b))));
    assert.ok(fs.existsSync(path.join(Q, "pending-" + fileOf(b))));
    assert.ok(!JSON.stringify(gallery.getGalleryForWrite()).includes(b));
    assert.strictEqual((await call("GET")).json.pending.length, 0);
  });

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`\n${n - failed}/${n} passed`);
  process.exit(failed ? 1 : 0);
})();
