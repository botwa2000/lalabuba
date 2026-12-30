#!/usr/bin/env node
// Weekly parent pack (growth plan R4). Parts without a database run in `npm test`;
// with DATABASE_URL = a local database with "test" in its name, the whole cycle runs
// against real Postgres and a fake Brevo: sign-up → confirm → Friday send → unsubscribe,
// second run, refusals, limits, withdrawn pictures, retention.
"use strict";
const assert = require("assert");
const fs = require("fs"), os = require("os"), path = require("path"), https = require("https");
const { EventEmitter } = require("events");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lala-pack-"));
process.env.LALABUBA_DATA_DIR = tmp;
process.env.LALABUBA_GALLERY_FILE = path.join(tmp, "gallery.json");
process.env.JWT_SECRET = "test-secret";
process.env.BREVO_API_KEY = "test-key";
const i18n = require("../lib/coloring-i18n");
const { LANGS, text } = require("../lib/parent-pack-text");
const gallery = require("../lib/gallery");
const pack = require("../lib/parent-pack");
const pages = require("../lib/parent-pack-pages");
const { buildPdf } = require("../lib/pdf-pack");

let n = 0;
const t = async (name, fn) => { try { await fn(); n++; } catch (e) { console.error("FAIL", name, "\n", e.stack); process.exitCode = 1; } };
const pool = (() => {
  const out = [], topics = ["cat", "dog", "dragon", "unicorn", "rocket", "butterfly", "winter", "valentine", "easter", "carnival"];
  for (const topic of topics) for (const difficulty of ["easy", "medium", "hard"]) for (let i = 0; i < 12; i++) out.push({ topic, difficulty, url: `/img/g/${topic}-${difficulty}-${i}.png`, slug: `s${i}`, subject: `${topic} ${i}` });
  return out;
})();

async function unit() {
  await t("dates: ISO weeks, Fridays, Berlin 07:00 in winter and summer time", () => {
    assert.equal(pack.weekOf("2027-01-15"), "2027-w02"); assert.equal(pack.weekOf("2027-01-01"), "2026-w53"); assert.equal(pack.weekOf("2028-12-29"), "2028-w52");
    assert.equal(pack.fridayFrom("2027-01-11"), "2027-01-15"); assert.equal(pack.fridayFrom("2027-01-15"), "2027-01-15");
    assert.equal(pack.dueFriday(new Date("2027-01-15T05:59:00Z")), null); assert.equal(pack.dueFriday(new Date("2027-01-15T06:00:00Z")), "2027-01-15");
    assert.equal(pack.dueFriday(new Date("2027-07-02T04:59:00Z")), null); assert.equal(pack.dueFriday(new Date("2027-07-02T05:00:00Z")), "2027-07-02");
    assert.equal(pack.dueFriday(new Date("2027-01-17T12:00:00Z")), "2027-01-15"); assert.equal(pack.dueFriday(new Date("2027-01-18T12:00:00Z")), null);
    assert.equal(pack.easter(2027), "2027-03-28"); assert.equal(pack.easter(2028), "2028-04-16");
  });
  await t("choice: 5 different pictures, 1 easy, 2 of the season, no repeat, same result twice", () => {
    const a = { week: "2027-w05", date: "2027-02-05", pool };
    const p = pack.choose(a);
    assert.equal(p.length, 5); assert.equal(new Set(p.map((x) => x.url)).size, 5);
    assert.deepEqual(p, pack.choose(a));
    assert.deepEqual(p.map((x) => x.role), ["easy", "season", "season", "evergreen", "evergreen"]);
    assert.equal(p[0].difficulty, "easy");
    for (const x of p.slice(1, 3)) assert.equal(gallery.TOPIC_META[x.topic].season, "february", x.topic);
    const q = pack.choose({ ...a, used: new Set(p.map((x) => x.url)) });
    assert(!q.some((x) => p.some((y) => y.url === x.url)));
    const kept = pack.choose({ ...a, used: new Set([p[1].url]), keep: p.filter((x) => x !== p[1]) });
    assert.equal(kept.length, 5); assert.equal(kept.filter((x) => p.includes(x)).length, 4);
  });
  await t("addresses and pages are checked", () => {
    assert.equal(pack.cleanEmail("  Mum@Example.COM "), "mum@example.com");
    for (const bad of ["", "a@b", "a b@c.de", "a@b..de", "x@y.de\nBcc: z@z.de", "<a@b.de>", "a".repeat(250) + "@b.de"]) assert.equal(pack.cleanEmail(bad), null, bad);
    assert.equal(pack.cleanPage("/de/ausmalbilder/katzen/"), "/de/ausmalbilder/katzen/"); assert.equal(pack.cleanPage("/x?email=a@b.de"), null); assert.equal(pack.cleanPage("https://x.de"), null);
  });
  await t("mails: plain text, 12 languages, one shared pack link, no personal data in it", () => {
    for (const lang of LANGS) {
      const row = { id: 7, email: "a@b.de", lang }, m = pack.packMail(row, "2027-w02"), c = pack.confirmMail(row), r = pack.renewMail(row);
      const links = m.text.match(/https:\S+/g);
      assert.equal(links[0], `https://lalabuba.com${pack.packPath(lang, "2027-w02")}?utm_source=parent-pack&utm_medium=email&utm_campaign=2027-w02`);
      assert.equal(links[1], m.unsubscribeUrl); assert(!/[<>]/.test(m.text + c.text + r.text)); assert(!m.text.includes("a@b.de"));
      assert(c.text.includes("/parent-pack/confirm?t=") && !c.unsubscribeUrl); assert(r.text.includes("/parent-pack/renew?t="));
    }
    assert.notEqual(pack.token("confirm", { id: 7, email: "a@b.de" }), pack.token("unsubscribe", { id: 7, email: "a@b.de" }));
  });
  await t("form: only while on, at the marker or before the topic links; never twice", () => {
    const html = `<main>x${pages.MARK}y<section class="lp-section lp-topic-nav">z</section></main>`;
    pack._on(false); assert.equal(pages.withForm(html, "de"), '<main>xy<section class="lp-section lp-topic-nav">z</section></main>');
    pack._on(true); const a = pages.withForm(html, "de"); assert.equal(a.split("data-pp").length, 2); assert(a.indexOf("data-pp") < a.indexOf(">z<")); assert(a.includes(text("de").formTitle));
    const b = pages.withForm(html.replace(pages.MARK, ""), "tr"); assert.equal(b.split("data-pp").length, 2); assert(b.indexOf("data-pp") < b.indexOf(">z<"));
    pack._on(false);
  });
  await t("mail-link pages: opening changes nothing without the button; privacy text everywhere", () => {
    assert(!pages.actionPage("confirm", "de", "1.x").includes("submit()")); assert(pages.actionPage("unsubscribe", "de", "1.x").includes("submit()"));
    assert(pages.actionPage("confirm", "de", '"><script>').includes("&quot;&gt;&lt;script&gt;"));
    for (const l of LANGS) { const h = pages.privacyPage(l); assert(h.includes("Brevo") && h.includes('content="noindex"') && !h.includes("/js/t.js")); assert(h.includes(`lang="${i18n.LANGS[l]?.htmlLang || l}"`)); }
  });
  await t("PDF: 5 A4 pages, valid cross-reference table, every language has its strips", async () => {
    const sharp = require("sharp"), files = [];
    for (let i = 0; i < 5; i++) { const f = path.join(tmp, `p${i}.png`); await sharp({ create: { width: 300 + i * 40, height: 300, channels: 3, background: { r: 255, g: 255, b: 255 } } }).png().toFile(f); files.push(f); }
    for (const l of LANGS) {
      const s = (await buildPdf(files, l, text(l).mSubject)).toString("latin1");
      assert.equal((s.match(/\/Type \/Page /g) || []).length, 5); assert(s.startsWith("%PDF-1.4") && s.endsWith("%%EOF\n"));
      const x = Number(/startxref\n(\d+)/.exec(s)[1]); assert.equal(s.slice(x, x + 4), "xref");
      s.slice(x).match(/^\d{10} 00000 n/gm).forEach((r, i) => assert(s.startsWith(`${i + 1} 0 obj`, Number(r.slice(0, 10)))));
    }
  });
}

// ── Whole cycle ──────────────────────────────────────────────────────────────
async function cycle() {
  const db = require("../lib/db");
  const sent = []; let answer = () => 201;
  const real = https.request;
  https.request = (o, cb) => {
    const req = new EventEmitter(); let body = "";
    req.write = (b) => { body += b; }; req.setTimeout = () => req; req.destroy = (e) => e && req.emit("error", e);
    req.end = (b) => { if (b) body += b; setImmediate(() => {
      const m = JSON.parse(body), code = answer(m);
      if (!code) return req.emit("error", new Error("no answer"));
      if (code < 300) sent.push(m);
      const res = new EventEmitter(); res.statusCode = code; res.resume = () => {}; res.setEncoding = () => {}; cb(res); res.emit("data", "{}"); res.emit("end");
    }); };
    return req;
  };
  let dead = [];
  global.fetch = async () => ({ ok: true, json: async () => ({ events: dead.map((email) => ({ email })) }) });
  const q = async (s, p) => (await db.query(s, p)).rows;
  const reset = async () => { sent.length = 0; answer = () => 201; dead = []; await db.query("TRUNCATE parent_pack_subscribers, parent_pack_issues, parent_pack_counts, rate_limit_counters"); };
  // Real subjects, so every language has a label.
  const src = process.env.PACK_TEST_GALLERY && JSON.parse(fs.readFileSync(process.env.PACK_TEST_GALLERY, "utf8"));
  assert(src, "PACK_TEST_GALLERY (a copy of data/gallery.json) is needed for the cycle");
  fs.writeFileSync(process.env.LALABUBA_GALLERY_FILE, JSON.stringify(src));
  await db.runMigrations(); await db.runMigrations();
  const FRI = new Date("2027-01-15T07:00:00Z");
  const parent = async (address, lang = "de") => {
    assert.equal(await pack.subscribe({ address, lang, page: "/de/ausmalbilder/katzen/", ip: "ip-" + address }), "ok");
    return (await q("SELECT * FROM parent_pack_subscribers WHERE email = $1", [address]))[0];
  };
  const confirmed = async (a, l) => { const r = await parent(a, l); assert(await pack.confirm(pack.token("confirm", r))); await db.query("UPDATE parent_pack_subscribers SET confirmed_at = NOW() - interval '1 day' WHERE id = $1", [r.id]); return r; };

  await t("switch: refused until the test mail was checked", async () => {
    await db.query("DELETE FROM config WHERE key LIKE 'parent_pack%'");
    assert.deepEqual(await pack.setEnabled(true), { ok: false, error: "mail_not_checked" }); assert.equal(pack.enabled(), false);
    assert.equal(await pack.subscribe({ address: "a@b.de", ip: "x" }), "off"); assert.equal(sent.length, 0);
    await db.setConfig("parent_pack_mail_checked", "true"); assert.deepEqual(await pack.setEnabled(true), { ok: true }); assert.equal(pack.enabled(), true);
  });
  await t("sign-up → confirm: one mail, wrong links refused, repeated confirm counted once", async () => {
    await reset(); const r = await parent("a@b.de");
    assert.equal(sent.length, 1); assert.equal(sent[0].to[0].email, "a@b.de"); assert(sent[0].textContent && !sent[0].htmlContent && !sent[0].headers);
    assert.equal(r.confirmed_at, null);
    for (const bad of ["", "1.x", pack.token("unsubscribe", r), pack.token("confirm", { ...r, id: 999 })]) assert.equal(await pack.confirm(bad), null);
    assert(await pack.confirm(pack.token("confirm", r))); assert(await pack.confirm(pack.token("confirm", r)));
    assert.deepEqual((await q("SELECT kind, n FROM parent_pack_counts ORDER BY kind")).map((x) => `${x.kind}${x.n}`), ["confirmed1", "requested1"]);
    assert.equal(await pack.subscribe({ address: "A@B.de ", lang: "en", ip: "y" }), "ok"); assert.equal(sent.length, 1); // known address: same answer, no mail
  });
  await t("limits: 5 per connection and hour, 2 mails per address and day", async () => {
    await reset();
    for (let i = 0; i < 5; i++) assert.equal(await pack.subscribe({ address: `p${i}@b.de`, ip: "same" }), "ok");
    assert.equal(await pack.subscribe({ address: "p9@b.de", ip: "same" }), "limited");
    for (let i = 0; i < 4; i++) await pack.subscribe({ address: "victim@b.de", ip: "i" + i });
    assert.equal(sent.filter((m) => m.to[0].email === "victim@b.de").length, 2);
  });
  await t("Friday: confirmed parents get one mail each; not before 07:00; a second run sends nothing", async () => {
    await reset(); await confirmed("a@b.de", "de"); await confirmed("c@d.fr", "fr"); await parent("never@b.de");
    await pack.ensureIssue("2027-01-15"); sent.length = 0;
    assert.equal(await pack.sendDue(new Date("2027-01-15T05:00:00Z")), null);
    assert.equal((await pack.visibleIssue("2027-w02")), null); assert((await pack.visibleIssue("2027-w02", { admin: true })).pictures.length === 5);
    assert.deepEqual(await pack.sendDue(FRI), { week: "2027-w02", sent: 2, failed: 0 });
    assert.deepEqual(sent.map((m) => m.to[0].email).sort(), ["a@b.de", "c@d.fr"]);
    const m = sent.find((x) => x.to[0].email === "c@d.fr"); assert(m.textContent.includes("/pages-a-colorier/pack/2027-w02/")); assert(/^<https:.*unsubscribe\?t=/.test(m.headers["List-Unsubscribe"])); assert.equal(m.headers["List-Unsubscribe-Post"], "List-Unsubscribe=One-Click");
    assert.equal(await pack.sendDue(FRI), null); assert.equal(sent.length, 2);
    assert.equal((await pack.issue("2027-w02")).recipients, 2); assert.equal((await pack.visibleIssue("2027-w02")).pictures.length, 5);
    assert.equal(await pack.takeOut("2027-w02", (await pack.issue("2027-w02")).pictures[0].url), null); // out = fixed
  });
  await t("Brevo refuses: 400 skips one parent, 429 is tried again, no answer is never sent twice", async () => {
    await reset(); await confirmed("bad@b.de"); await confirmed("ok@b.de"); await confirmed("busy@b.de"); await confirmed("silent@b.de"); await pack.ensureIssue("2027-01-15"); sent.length = 0;
    let busy = 1; answer = (m) => { const a = m.to[0].email; return a === "bad@b.de" ? 400 : a === "silent@b.de" ? 0 : a === "busy@b.de" && busy-- > 0 ? 429 : 201; };
    await pack.sendDue(FRI); assert.deepEqual(sent.map((m) => m.to[0].email), ["ok@b.de"]);
    for (let i = 0; i < 4; i++) await pack.sendDue(FRI);
    assert.deepEqual(sent.map((m) => m.to[0].email).sort(), ["busy@b.de", "ok@b.de"]); assert((await pack.issue("2027-w02")).sent_at);
  });
  await t("not planned or incomplete: nothing goes out, one alert", async () => {
    await reset(); await confirmed("a@b.de"); sent.length = 0; assert.equal(await pack.sendDue(FRI), null);
    await pack.ensureIssue("2027-01-15"); const all = pack.candidates().map((p) => p.url);
    await db.query("UPDATE parent_pack_issues SET pictures = '[]', excluded = $1", [JSON.stringify(all)]);
    assert.equal((await pack.sendDue(FRI)).incomplete, true); await pack.sendDue(FRI); await new Promise((r) => setTimeout(r, 50));
    assert.deepEqual(sent.map((m) => m.to[0].email), ["info@lalabuba.com"]);
  });
  await t("take out: the next choice moves up, no repeat in the following pack", async () => {
    await reset(); const a = await pack.ensureIssue("2027-01-15"), u = a.pictures[1].url, b = await pack.takeOut("2027-w02", u);
    assert.equal(b.pictures.length, 5); assert(!b.pictures.some((p) => p.url === u)); assert.equal(b.pictures.filter((p) => a.pictures.some((x) => x.url === p.url)).length, 4);
    const c = await pack.ensureIssue("2027-01-22"); assert(!c.pictures.some((p) => b.pictures.some((x) => x.url === p.url)));
  });
  await t("unsubscribe deletes the row; retention: 72 h, 12 months, 30 days, bounces", async () => {
    await reset(); const r = await confirmed("a@b.de"); assert(await pack.unsubscribe(pack.token("unsubscribe", r))); assert.equal((await q("SELECT 1 FROM parent_pack_subscribers")).length, 0); assert.equal(await pack.unsubscribe(pack.token("unsubscribe", r)), null);
    await parent("old@b.de"); await parent("new@b.de"); await confirmed("year@b.de"); await confirmed("silent@b.de"); await confirmed("gone@b.de"); sent.length = 0;
    await db.query("UPDATE parent_pack_subscribers SET confirmed_at = NOW() WHERE email = 'gone@b.de'");
    await db.query("UPDATE parent_pack_subscribers SET requested_at = NOW() - interval '73 hours' WHERE email = 'old@b.de'");
    await db.query("UPDATE parent_pack_subscribers SET confirmed_at = NOW() - interval '13 months' WHERE email IN ('year@b.de','silent@b.de')");
    await db.query("UPDATE parent_pack_subscribers SET renew_asked_at = NOW() - interval '31 days' WHERE email = 'silent@b.de'"); dead = ["gone@b.de"];
    await pack.retention(); await pack.retention();
    assert.deepEqual((await q("SELECT email FROM parent_pack_subscribers ORDER BY 1")).map((x) => x.email), ["new@b.de", "year@b.de"]);
    assert.deepEqual(sent.map((m) => m.to[0].email), ["year@b.de"]);
    const y = (await q("SELECT * FROM parent_pack_subscribers WHERE email = 'year@b.de'"))[0]; assert(await pack.renew(pack.token("renew", y)));
    assert.equal((await q("SELECT renew_asked_at FROM parent_pack_subscribers WHERE email = 'year@b.de'"))[0].renew_asked_at, null);
  });
  await t("numbers: no address in them; /admin/stats part answers", async () => {
    const s = (await require("../lib/stats").getStats({ parts: "parentPack" })).parentPack; assert(!JSON.stringify(s).includes("@")); assert.equal(s.enabled, true); assert(s.planned.length >= 1 && s.totals.unsubscribed === 1);
  });
  await t("switch off: no mail, sign-up closed, links still work", async () => {
    await reset(); const r = await confirmed("a@b.de"); await pack.ensureIssue("2027-01-15"); sent.length = 0; await pack.setEnabled(false);
    assert.equal(await pack.sendDue(FRI), null); assert.equal(sent.length, 0); assert(await pack.unsubscribe(pack.token("unsubscribe", r)));
  });
  https.request = real;
}

(async () => {
  await unit();
  if (process.env.DATABASE_URL) {
    const u = new URL(process.env.DATABASE_URL);
    if (!["localhost", "127.0.0.1"].includes(u.hostname) || !/test/.test(u.pathname)) { console.error("Refusing: needs a local database with 'test' in its name."); process.exit(1); }
    await cycle();
  } else console.log("(whole cycle skipped: set DATABASE_URL to a throwaway local test database + PACK_TEST_GALLERY)");
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(process.exitCode ? "FAILED" : `parent pack: ${n} checks passed`);
  process.exit(process.exitCode || 0);
})();
