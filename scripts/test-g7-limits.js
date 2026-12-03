"use strict";
// G7 (2026-12-03) generation limits, end to end through api/generate-image.js:
// per web session / app install, per-network ceiling, unverified per network,
// refunds, reroll cap, ready-made pictures, daily-budget alert. No network, no
// real database (in-memory fake with the SQL shapes lib/rate-limit.js issues),
// model calls stubbed, fixture gallery.
//   node scripts/test-g7-limits.js
const fs = require("fs");
const os = require("os");
const path = require("path");

let failures = 0, passed = 0;
function check(name, cond) {
  console.log(`  ${cond ? "ok  " : "FAIL"} ${name}`);
  cond ? passed++ : failures++;
}

// ── fixture gallery ────────────────────────────────────────────────────────────
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lala-g7-"));
process.env.LALABUBA_GALLERY_FILE = path.join(tmp, "gallery.json");
const fixture = {};
let n = 0;
const SUBJECTS = { cat: ["cat curled up sleeping", "kitten playing with yarn", "cat chasing a butterfly", "fluffy cat sitting"], dog: ["happy puppy"], car: ["sporty race car"], rocket: ["rocket landing on the moon"] };
for (const t of require("../lib/gallery").TOPICS) {
  fixture[t] = {};
  for (const d of ["easy", "medium", "hard"]) {
    fixture[t][d] = (SUBJECTS[t] || [`${t} picture`]).map((subject, i) => ({ subject, slug: `${t}-${d}-${i}`, url: `/img/g/${t}-${d}-${n++}.png` }));
  }
}
fs.writeFileSync(process.env.LALABUBA_GALLERY_FILE, JSON.stringify(fixture));

// ── fakes ──────────────────────────────────────────────────────────────────────
const rows = new Map();
const fakeDb = {
  async query(sql, p) {
    if (sql.includes("WITH up AS")) {
      const [bucket, key, ws, , n, prevWs] = p;
      const k = `${bucket}|${key}|${ws}`;
      rows.set(k, (rows.get(k) || 0) + n);
      return { rows: [{ cur: rows.get(k), prev: rows.get(`${bucket}|${key}|${prevWs}`) || 0 }] };
    }
    if (sql.includes("SELECT window_start, count")) {
      const [bucket, key, ws, prevWs] = p;
      const out = [];
      for (const w of [ws, prevWs]) { const c = rows.get(`${bucket}|${key}|${w}`); if (c) out.push({ window_start: String(w), count: c }); }
      return { rows: out };
    }
    return { rows: [] };
  },
  async getConfig() { return "{}"; },
};
const stub = (rel, exports) => { const p = path.join(__dirname, "..", rel); require.cache[p] = { id: p, filename: p, loaded: true, exports }; };
stub("lib/db.js", fakeDb);
const outcomes = [];
stub("lib/usage.js", { recordGeneration: (req, g) => { outcomes.push(g.outcome); } });
stub("lib/auth-stats.js", { record: () => {} });
stub("lib/moderation.js", {
  checkPrompt: async () => ({ allow: true }), checkTranslated: async () => ({ allow: true }), checkImage: async () => ({ allow: true }),
  isStruckOut: async () => false, addStrike: async () => {}, logBlock: () => {}, ModerationUnavailableError: class extends Error {},
});
stub("lib/translate.js", { translateToEnglish: async (s) => s });
stub("lib/image-providers.js", { buildPrompt: (s) => s, generateImage: async () => ({ buffer: Buffer.from("png"), contentType: "image/png", provider: "fake" }) });
stub("api/health-deep.js", { noteGeneration: () => {} });
const alerts = [];
stub("lib/email.js", { sendAdminAlert: async (subject, text) => { alerts.push({ subject, text }); return { ok: true }; } });

delete process.env.TURNSTILE_SECRET_KEY; // dev: Turnstile passes
const handler = require("../api/generate-image");
const rateLimit = require("../lib/rate-limit");
const genSession = require("../lib/gen-session");
const match = require("../lib/picture-match").match;

// Fake request/response.
async function call({ ip = "1.1.1.1", web = true, ticket, device, body = {} } = {}) {
  const headers = { "cf-connecting-ip": ip };
  if (web) headers.origin = "https://lalabuba.com";
  if (ticket) headers["x-gen-session"] = ticket;
  if (device) headers["x-device-id"] = device;
  const res = { statusCode: 200, headers: {}, body: null,
    setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, status(c) { this.statusCode = c; return this; },
    json(o) { this.body = o; return this; }, send(b) { this.body = b; return this; }, end() { return this; } };
  const req = { method: "POST", headers, socket: { remoteAddress: ip }, body: { subject: "a cat", difficulty: "easy", lang: "en", ...body } };
  await handler(req, res);
  return res;
}

(async () => {
  const W = 3_600_000;
  console.log("retry-after maths");
  check("still room → 0", rateLimit.retryAfterMs(5, 0, 0, W, 30) === 0);
  check("full window, no prev → next window + share", rateLimit.retryAfterMs(30, 0, 0, W, 30) === W + Math.ceil(W / 30));
  check("prev decays mid-window", rateLimit.retryAfterMs(10, 40, W / 2, W, 30) > 0 && rateLimit.retryAfterMs(10, 40, W / 2, W, 30) < W / 2);
  check("fixed window → until window end", rateLimit.retryAfterMs(5, 0, W / 4, W, 3, true) === W - W / 4);

  console.log("web session ticket");
  const s = genSession.issue();
  check("valid ticket verifies", genSession.verify(s.ticket) === s.id);
  check("tampered ticket rejected", genSession.verify(s.ticket.slice(0, -1) + (s.ticket.endsWith("A") ? "B" : "A")) === null);
  check("expired ticket rejected", genSession.verify(s.ticket, Date.now() + genSession.TTL_MS + 1000) === null);
  check("junk rejected", genSession.verify("x.y.z") === null && genSession.verify(undefined) === null);

  console.log("ready-made pictures");
  const es = match("Huella de gato", "es");
  check("3 pictures", es.length === 3);
  check("Spanish words find cat pictures", es.every((p) => p.topic === "cat"));
  check("different subjects", new Set(es.map((p) => p.subject)).size === 3);
  check("no match → still 3 easy pictures", match("zzqx", "de").length === 3);

  console.log("web: per session, network ceiling 60");
  let r = await call({ ip: "2.2.2.2", body: { subject: "dog 0" } });
  const ticket = r.headers["x-gen-session"];
  check("first drawing ok + ticket issued", r.statusCode === 200 && genSession.verify(ticket));
  let okCount = 1;
  for (let i = 1; i < 35; i++) { r = await call({ ip: "2.2.2.2", ticket, body: { subject: `dog ${i}` } }); if (r.statusCode === 200) okCount++; else break; }
  check("30 per session", okCount === 30);
  check("31st: 429 rate_limited", r.statusCode === 429 && r.body.code === "rate_limited");
  check("minutes to wait given", r.body.retryAfterSec >= 60 && r.headers["retry-after"] === String(r.body.retryAfterSec));
  check("3 ready-made pictures", Array.isArray(r.body.pictures) && r.body.pictures.length === 3);
  const before = r.body.retryAfterSec;
  for (let i = 0; i < 5; i++) r = await call({ ip: "2.2.2.2", ticket, body: { subject: "dog again" } });
  check("tapping again does not extend the wait", r.statusCode === 429 && r.body.retryAfterSec <= before);
  // Same network, new sessions (siblings / classmates): up to the 60 ceiling.
  let net = 30, last;
  for (let i = 0; i < 40; i++) { last = await call({ ip: "2.2.2.2", body: { subject: `cat ${i}` } }); if (last.statusCode === 200) net++; else break; }
  check("network ceiling 60", net === 60);
  check("ceiling answer is rate_limited too", last.statusCode === 429 && last.body.code === "rate_limited");

  console.log("app: unverified stays 15 per network");
  let un = 0;
  for (let i = 0; i < 20; i++) { r = await call({ ip: "3.3.3.3", web: false, device: "dev-aaaaaaaa", body: { subject: `car ${i}` } }); if (r.statusCode === 200) un++; else break; }
  check("15 unverified drawings, then 429", un === 15 && r.statusCode === 429);
  check("attested install counts per install", handler._callerKey({ headers: { "x-device-id": "abcd-1234-efgh" } }, { kind: "app" }).who === "app:abcd-1234-efgh");
  check("attested without device id → unverified bucket", handler._callerKey({ headers: {} }, { kind: "app" }).who === null);
  check("unverified native → network bucket", handler._callerKey({ headers: { "x-device-id": "abcd-1234-efgh" } }, { kind: "unverified" }).who === null);

  console.log("reroll cap");
  r = await call({ ip: "4.4.4.4", body: { subject: "Huella de gato", lang: "es", caps: ["reroll_cap"] } });
  const t4 = r.headers["x-gen-session"];
  let drawn = 1;
  for (let i = 0; i < 4; i++) { r = await call({ ip: "4.4.4.4", ticket: t4, body: { subject: "huella  de GATO", lang: "es", caps: ["reroll_cap"] } }); if (r.statusCode === 200) drawn++; else break; }
  check("original + 3 re-rolls drawn", drawn === 4);
  check("then 409 reroll_cap", r.statusCode === 409 && r.body.code === "reroll_cap");
  check("with 3 matching pictures", r.body.pictures.length === 3 && r.body.pictures.every((p) => p.topic === "cat"));
  check("logged as reroll_cap", outcomes.includes("reroll_cap"));
  r = await call({ ip: "4.4.4.4", ticket: t4, body: { subject: "rocket", caps: ["reroll_cap"] } });
  check("different words still draw", r.statusCode === 200);
  let old = 0;
  for (let i = 0; i < 6; i++) { r = await call({ ip: "5.5.5.5", body: { subject: "same thing" } }); if (r.statusCode === 200) old++; }
  check("clients without caps (older apps) are not capped", old === 6);

  console.log("daily budget alert");
  const g = { dailyBudget: 1000, budgetAlertPct: 70 };
  await handler._maybeBudgetAlert(699, g);
  check("no alert below 70 %", alerts.length === 0);
  await handler._maybeBudgetAlert(700, g);
  await handler._maybeBudgetAlert(850, g);
  check("one alert at 70 %, once per day", alerts.length === 1 && /70%/.test(alerts[0].subject));

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(failures ? `\n${failures} G7 check(s) FAILED` : `\nG7 limits: ${passed} passed`);
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
