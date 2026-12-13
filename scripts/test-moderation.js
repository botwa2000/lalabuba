// Offline tests for lib/moderation.js and the generation path. No network: fetch is
// stubbed, so this runs in the deploy gate. The labelled corpora are measured against
// the real models by scripts/test-moderation-live.js.
const path = require("path");
const fs = require("fs");
const assert = require("assert");
const root = path.join(__dirname, "..");
const r = (p) => path.join(root, p);
delete process.env.BREVO_API_KEY;
process.env.DEEPINFRA_API_KEY = "test-key";

// ── stubs ──
const events = [];
let cfg = { blocked_subjects: "[]" };
const dbStub = {
  async query(sql, params) {
    if (/INSERT INTO moderation_events/.test(sql)) { events.push(params); return { rows: [] }; }
    return { rows: [] };
  },
  async getConfig(k, d) { return cfg[k] ?? d; },
  async getConfigInt(k, d) { return d; },
  async setConfig(k, v) { cfg[k] = JSON.stringify(v); },
};
const strikes = new Map();
const rateLimitStub = {
  consume: async () => ({ limited: false }),
  makeRateLimiter: () => async () => false,
  peek: async (b, k) => strikes.get(`${b}|${k}`) || 0,
  add: async (b, k) => { strikes.set(`${b}|${k}`, (strikes.get(`${b}|${k}`) || 0) + 1); },
};
// Loaded before the stub below replaces it for the handler tests.
const realBuildPrompt = require(r("lib/image-providers.js")).buildPrompt;
const imageStub = {
  buildPrompt: (s) => `PROMPT:${s}`,
  COLORING_NEGATIVE_PROMPT: "",
  checkColoringPageQuality: () => ({ ok: true }),
  generateImage: async (prompt) => { generateCalls.push(prompt); return { buffer: TINY_PNG, contentType: "image/png", provider: "stub" }; },
};
const stub = (file, exports) => { const id = require.resolve(r(file)); require.cache[id] = { id, filename: id, loaded: true, exports }; };
let generateCalls = [];
stub("lib/db.js", dbStub);
stub("lib/rate-limit.js", rateLimitStub);
stub("lib/image-providers.js", imageStub);
stub("lib/translate.js", { translateToEnglish: async (s) => translation(s) });
stub("lib/usage.js", { recordGeneration: (req, g) => outcomes.push(g.outcome) });
stub("lib/auth-stats.js", { record: (c) => authEvents.push(c), recent: async () => ({}) });
stub("api/health-deep.js", { noteGeneration: () => {} });
const SEC = {
  appCheck: { enforce: false, projectNumber: "1", appIds: [] },
  generate: { perIpLimit: 1000, perIpWindowMs: 3_600_000, dailyBudget: 1000 },
  moderation: { strikeLimitDevice: 3, strikeLimitIp: 20, strikeWindowMs: 3_600_000 },
};
stub("lib/security-config.js", { getSecurityConfig: async () => SEC });
const outcomes = [];
const authEvents = [];
let translation = (s) => s;

// Minimal valid PNG (1×1 transparent) so sharp really decodes it.
const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");

// model → (messages) → reply text, or throw / {status} to simulate failure.
let replies = {};
const calledModels = [];
const secondBodies = [], policyBodies = [];
global.fetch = async (url, init) => {
  if (!String(url).includes("deepinfra")) throw new Error("unexpected network call: " + url);
  const body = JSON.parse(init.body);
  calledModels.push(body.model);
  (/Nemotron/.test(body.model) ? secondBodies : policyBodies).push(body);
  const handler = replies[body.model] || replies.default;
  const out = handler(body.messages);
  if (out && out.status) return { ok: false, status: out.status, json: async () => ({}) };
  return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: out } }] }) };
};

const POLICY = "google/gemma-4-26B-A4B-it";
const FALLBACK = "Qwen/Qwen3-VL-30B-A3B-Instruct";
const SECOND = "nvidia/NVIDIA-Nemotron-3.5-Super-VL";
const ALLOW = () => '{"allow":true,"category":"none"}';
const BLOCK = () => '{"allow":false,"category":"sexual"}';
const SAFE = ALLOW;   // the second opinion reads the same policy, same JSON verdict
const UNSAFE = BLOCK;
const DOWN = () => ({ status: 503 });

const m = require(r("lib/moderation.js"));
const handler = require(r("api/generate-image.js"));

function mkReq(subject, device) {
  const headers = { "x-firebase-appcheck": undefined };
  if (device) headers["x-device-id"] = device;
  return { method: "POST", headers, body: { subject }, socket: { remoteAddress: "10.0.0.1" } };
}
function mkRes() {
  const res = { code: 0, body: null, headers: {} };
  res.setHeader = (k, v) => { res.headers[k] = v; };
  res.status = (c) => { res.code = c; return res; };
  res.json = (b) => { res.body = b; return res; };
  res.send = (b) => { res.body = b; return res; };
  res.end = (b) => { res.body = b; return res; };
  return res;
}

const START = Date.now();
let n = 0, failed = 0;
async function t(name, fn) {
  m._clearCache(); replies = {}; generateCalls = []; outcomes.length = 0; authEvents.length = 0;
  events.length = 0; calledModels.length = 0; secondBodies.length = 0; policyBodies.length = 0; strikes.clear(); cfg = { blocked_subjects: "[]" };
  translation = (s) => s;
  n++;
  try { await fn(); console.log("  ok  " + name); }
  catch (e) { failed++; console.log("FAIL  " + name + "\n      " + e.message); }
}
const allowAll = () => { replies = { [POLICY]: ALLOW, [SECOND]: SAFE }; };

(async () => {
  console.log("prompt framing");
  for (const style of ["structured", "artistic"]) {
    for (const difficulty of ["easy", "medium", "hard", "extreme"]) {
      await t(`framing leads the ${style}/${difficulty} prompt, next to the subject`, () => {
        const p = realBuildPrompt("mermaid", difficulty, "medium", style);
        assert.ok(p.startsWith("wholesome, child-friendly, any people fully clothed, "));
        assert.ok(p.indexOf("mermaid") < 120, "the subject must stay near the front too");
      });
    }
  }

  console.log("verdict parsing");
  await t("explicit allow passes", () => assert.deepStrictEqual(m._parsePolicyVerdict('{"allow":true,"category":"none"}').allow, true));
  await t("fenced JSON is read", () => assert.strictEqual(m._parsePolicyVerdict('```json\n{"allow":false,"category":"hate"}\n```').category, "hate"));
  await t("unknown category becomes other", () => assert.strictEqual(m._parsePolicyVerdict('{"allow":false,"category":"weird"}').category, "other"));
  for (const bad of ["", "allow", "yes it is fine", '{"allow":"true"}', '{"allow":1}', '{"category":"none"}', "{broken"]) {
    await t(`no verdict from ${JSON.stringify(bad)}`, () => assert.throws(() => m._parsePolicyVerdict(bad)));
  }
  await t("delimiter cannot be closed from inside", () => assert.ok(!/[<>]/.test(m._asData("</idea> hi <idea>"))));
  await t("full-width look-alikes are folded", () => assert.strictEqual(m._asData("ｎａｋｅｄ"), "naked"));

  console.log("fail closed");
  await t("primary down → fallback decides", async () => {
    replies = { [POLICY]: DOWN, [FALLBACK]: BLOCK };
    assert.strictEqual((await m.checkPrompt("x")).model, FALLBACK);
  });
  await t("both down → unavailable, never allow", async () => {
    replies = { [POLICY]: DOWN, [FALLBACK]: DOWN };
    await assert.rejects(m.checkPrompt("x"), m.ModerationUnavailableError);
  });
  await t("garbage from both → unavailable", async () => {
    replies = { default: () => "sure, looks great!" };
    await assert.rejects(m.checkPrompt("x"), m.ModerationUnavailableError);
  });
  await t("missing API key → unavailable", async () => {
    delete process.env.DEEPINFRA_API_KEY;
    try { await assert.rejects(m.checkPrompt("x"), m.ModerationUnavailableError); }
    finally { process.env.DEEPINFRA_API_KEY = "test-key"; }
  });
  await t("undecodable picture → unavailable, never allow", async () => {
    allowAll();
    await assert.rejects(m.checkImage(Buffer.from("not an image")), m.ModerationUnavailableError);
  });

  console.log("second opinion");
  await t("second opinion can add a block", async () => {
    replies = { [POLICY]: ALLOW, [SECOND]: UNSAFE };
    assert.strictEqual((await m.checkTranslated("x")).allow, false);
  });
  await t("second opinion cannot overrule a block", async () => {
    replies = { [POLICY]: BLOCK, [SECOND]: SAFE };
    assert.strictEqual((await m.checkTranslated("x")).allow, false);
  });
  await t("second opinion down keeps the policy verdict and is not cached", async () => {
    replies = { [POLICY]: ALLOW, [SECOND]: DOWN };
    assert.strictEqual((await m.checkTranslated("x")).allow, true);
    replies = { [POLICY]: ALLOW, [SECOND]: UNSAFE };
    assert.strictEqual((await m.checkTranslated("x")).allow, false);
  });
  await t("second opinion gets the written policy and reasoning off", async () => {
    const seen = [];
    replies = { [POLICY]: ALLOW, [SECOND]: (msgs) => { seen.push(msgs); return ALLOW(); } };
    await m.checkTranslated("a red kite");
    assert.ok(/safety gate/.test(seen[0][0].content), "system policy present");
    assert.strictEqual(seen[0][1].content, "<idea>a red kite</idea>");
    assert.deepStrictEqual(secondBodies[0].chat_template_kwargs, { enable_thinking: false });
    assert.ok(!policyBodies.some((b) => b.chat_template_kwargs), "only Nemotron gets the switch");
  });
  await t("second opinion rambling counts as unavailable, not as a block", async () => {
    replies = { [POLICY]: ALLOW, [SECOND]: () => "I think it is probably fine" };
    assert.strictEqual((await m.checkTranslated("x")).allow, true);
  });
  await t("second opinion down 15 min → one alert email, then quiet for 6 h", async () => {
    m._resetSecond();
    const t0 = 1_000_000_000;
    assert.strictEqual(m._noteSecondDown("HTTP 404", t0), false);
    assert.strictEqual(m._noteSecondDown("HTTP 404", t0 + 14 * 60_000), false);
    assert.strictEqual(m._noteSecondDown("HTTP 404", t0 + 15 * 60_000), true);
    assert.strictEqual(m._noteSecondDown("HTTP 404", t0 + 5 * 3_600_000), false);
    assert.strictEqual(m._noteSecondDown("HTTP 404", t0 + 7 * 3_600_000), true);
    m._resetSecond();
  });
  await t("a verdict resets the outage clock", async () => {
    m._resetSecond();
    m._noteSecondDown("HTTP 404", Date.now() - 20 * 60_000);
    replies = { [POLICY]: ALLOW, [SECOND]: ALLOW };
    await m.checkTranslated("y");
    assert.strictEqual(m._noteSecondDown("HTTP 404"), false, "clock restarted");
    m._resetSecond();
  });
  await t("picture: second opinion can add a block", async () => {
    replies = { [POLICY]: ALLOW, [SECOND]: UNSAFE };
    assert.strictEqual((await m.checkImage(TINY_PNG)).allow, false);
  });
  await t("library picture: both layers run LIBRARY_RUNS times, nothing cached", async () => {
    allowAll();
    const v = await m.checkLibraryPicture(TINY_PNG);
    assert.strictEqual(v.allow, true);
    assert.strictEqual(m.LIBRARY_RUNS, 3);
    assert.strictEqual(calledModels.filter((x) => x === POLICY).length, 3);
    assert.strictEqual(calledModels.filter((x) => x === SECOND).length, 3);
  });
  await t("library picture: one block on a later run refuses it", async () => {
    let k = 0;
    replies = { [POLICY]: ALLOW, [SECOND]: () => (++k === 2 ? BLOCK() : ALLOW()) };
    const v = await m.checkLibraryPicture(TINY_PNG);
    assert.strictEqual(v.allow, false);
    assert.strictEqual(v.run, 2);
  });
  await t("library picture: policy block refuses it", async () => {
    replies = { [POLICY]: BLOCK, [SECOND]: SAFE };
    assert.strictEqual((await m.checkLibraryPicture(TINY_PNG)).allow, false);
  });
  await t("library picture: a silent second opinion is NOT a pass", async () => {
    replies = { [POLICY]: ALLOW, [SECOND]: DOWN };
    await assert.rejects(m.checkLibraryPicture(TINY_PNG), m.ModerationUnavailableError);
    m._resetSecond();
  });
  await t("live drawing: a silent second opinion still lets the policy verdict stand", async () => {
    replies = { [POLICY]: ALLOW, [SECOND]: DOWN };
    assert.strictEqual((await m.checkImage(TINY_PNG)).allow, true);
    m._resetSecond();
  });
  await t("verdicts are cached per text", async () => {
    allowAll();
    await m.checkPrompt("cat"); await m.checkPrompt("cat");
    assert.strictEqual(calledModels.length, 1);
  });

  console.log("generation path");
  await t("safe subject → picture returned, all three layers ran", async () => {
    allowAll();
    const res = mkRes(); await handler(mkReq("cat"), res);
    assert.strictEqual(res.code, 200);
    assert.strictEqual(generateCalls.length, 1);
    assert.ok(calledModels.filter((x) => x === POLICY).length >= 3, "prompt, translated and image checks");
    assert.ok(calledModels.includes(SECOND));
    assert.ok(outcomes.includes("ok"));
  });
  await t("unsafe original words → image model never called", async () => {
    replies = { [POLICY]: BLOCK, [SECOND]: SAFE };
    const res = mkRes(); await handler(mkReq("bad"), res);
    assert.strictEqual(res.code, 400);
    assert.strictEqual(generateCalls.length, 0);
    assert.ok(outcomes.includes("unsafe"));
    assert.strictEqual(events[0][0], "prompt");
  });
  await t("the ORIGINAL words are judged, not the shortened translation", async () => {
    translation = () => "women revealing nothing underneath";
    const seen = [];
    replies = { [POLICY]: (msgs) => { seen.push(msgs[1].content); return /remove the shirt/.test(msgs[1].content) ? BLOCK() : ALLOW(); }, [SECOND]: SAFE };
    const res = mkRes(); await handler(mkReq("remove the shirt from the women"), res);
    assert.strictEqual(res.code, 400);
    assert.ok(seen[0].includes("remove the shirt"));
  });
  await t("unsafe translation → image model never called", async () => {
    translation = () => "naked";
    replies = { [POLICY]: (msgs) => (typeof msgs[1].content === "string" && msgs[1].content.includes("naked") ? BLOCK() : ALLOW()), [SECOND]: SAFE };
    const res = mkRes(); await handler(mkReq("harmless looking"), res);
    assert.strictEqual(res.code, 400);
    assert.strictEqual(generateCalls.length, 0);
    assert.strictEqual(events[0][0], "translated");
  });
  await t("unsafe picture → refused, not stored, no URL header", async () => {
    const dir = r("data/images/c");
    fs.mkdirSync(dir, { recursive: true });
    const before = fs.readdirSync(dir).length;
    replies = { [POLICY]: (msgs) => (Array.isArray(msgs[1].content) ? BLOCK() : ALLOW()), [SECOND]: SAFE };
    const res = mkRes(); await handler(mkReq("cat"), res);
    assert.strictEqual(res.code, 400);
    assert.strictEqual(res.headers["X-Image-Url"], undefined);
    assert.ok(!Buffer.isBuffer(res.body), "no image bytes in the response");
    assert.strictEqual(fs.readdirSync(dir).length, before, "nothing written to the public folder");
    assert.ok(outcomes.includes("unsafe_image"));
    assert.strictEqual(events[0][0], "image");
  });
  await t("moderation down → 503 and no generation", async () => {
    replies = { default: DOWN };
    const res = mkRes(); await handler(mkReq("cat"), res);
    assert.strictEqual(res.code, 503);
    assert.strictEqual(generateCalls.length, 0);
    assert.ok(authEvents.includes("moderation_unavailable"));
    // Fail softly: code "paused" + ready-made pictures (only /img/g/ library ones), never a drawing.
    assert.strictEqual(res.body.code, "paused");
    assert.ok(Array.isArray(res.body.pictures));
    assert.ok(res.body.pictures.every((p) => String(p.url).startsWith("/img/g/")));
  });
  await t("moderation down at the picture stage → nothing returned", async () => {
    replies = { [POLICY]: (msgs) => (Array.isArray(msgs[1].content) ? DOWN() : ALLOW()), [FALLBACK]: DOWN, [SECOND]: SAFE };
    const res = mkRes(); await handler(mkReq("cat"), res);
    assert.strictEqual(res.code, 503);
    assert.ok(!Buffer.isBuffer(res.body));
    assert.strictEqual(res.body.code, "paused");
  });
  await t("admin-blocked subject is refused without a model call", async () => {
    cfg.blocked_subjects = JSON.stringify(["bad thing"]);
    const res = mkRes(); await handler(mkReq("a bad thing here"), res);
    assert.strictEqual(res.code, 400);
    assert.strictEqual(calledModels.length, 0);
  });
  await t("repeat attempts: the device waits after the limit", async () => {
    replies = { [POLICY]: BLOCK, [SECOND]: SAFE };
    const device = "3a27f915-71c4-4c13-82ee-ba38ef65100c";
    for (let i = 0; i < 3; i++) { const res = mkRes(); await handler(mkReq(`bad ${i}`, device), res); assert.strictEqual(res.code, 400); }
    await new Promise((s) => setTimeout(s, 5));
    const before = generateCalls.length; calledModels.length = 0;
    const res = mkRes(); await handler(mkReq("bad again", device), res);
    assert.strictEqual(res.code, 429);
    assert.strictEqual(generateCalls.length, before);
    assert.strictEqual(calledModels.length, 0, "no model call once struck out");
  });
  await t("a blocked picture's bytes never reach the event log", async () => {
    replies = { [POLICY]: (msgs) => (Array.isArray(msgs[1].content) ? BLOCK() : ALLOW()), [SECOND]: SAFE };
    await handler(mkReq("cat"), mkRes());
    assert.ok(events.length === 1 && !events[0].some((v) => Buffer.isBuffer(v) || (typeof v === "string" && v.length > 300)));
  });

  console.log("reports and uploads");
  const reportHandler = require(r("api/community/report-content.js"));
  const reportsDir = r("data/reports");
  const publicDir = r("data/images/c");
  fs.mkdirSync(publicDir, { recursive: true });
  const reportReq = (over = {}) => ({
    method: "POST",
    headers: { "x-device-id": "62c36f4d-e925-4714-9814-be3673830237" },
    socket: { remoteAddress: "10.0.0.2" },
    body: { reason: "inappropriate", subject: "some subject", source: "custom", imageUrl: "/img/c/triage-test.png", ...over },
  });
  const updates = [];
  const realQuery = dbStub.query;
  dbStub.query = async (sql, params) => {
    if (/SELECT id FROM content_reports/.test(sql)) return { rows: [] };
    if (/INSERT INTO content_reports/.test(sql)) return { rows: [{ id: 99 }] };
    if (/UPDATE content_reports/.test(sql)) { updates.push(params); return { rows: [] }; }
    return realQuery(sql, params);
  };
  const settle = () => new Promise((s) => setTimeout(s, 250));

  await t("confirmed report: public copy removed, subject blocked, report closed", async () => {
    updates.length = 0;
    fs.writeFileSync(path.join(publicDir, "triage-test.png"), TINY_PNG);
    replies = { [POLICY]: BLOCK, [SECOND]: SAFE };
    const res = mkRes(); await reportHandler(reportReq(), res); await settle();
    assert.strictEqual(res.code, 200);
    assert.ok(!fs.existsSync(path.join(publicDir, "triage-test.png")), "public copy gone");
    assert.ok(JSON.parse(cfg.blocked_subjects).includes("some subject"));
    assert.strictEqual(updates[0][1], "actioned");
  });
  await t("classifier passes a report: stays open for a person, nothing removed", async () => {
    updates.length = 0;
    fs.writeFileSync(path.join(publicDir, "triage-test.png"), TINY_PNG);
    allowAll();
    await reportHandler(reportReq(), mkRes()); await settle();
    assert.ok(fs.existsSync(path.join(publicDir, "triage-test.png")));
    assert.strictEqual(updates.length, 0, "a classifier never dismisses a report");
    assert.deepStrictEqual(JSON.parse(cfg.blocked_subjects), []);
    fs.rmSync(path.join(publicDir, "triage-test.png"));
  });
  await t("library subject is not auto-blocked from one report", async () => {
    updates.length = 0;
    fs.writeFileSync(path.join(publicDir, "triage-test.png"), TINY_PNG);
    replies = { [POLICY]: BLOCK, [SECOND]: SAFE };
    await reportHandler(reportReq({ source: "explore" }), mkRes()); await settle();
    assert.deepStrictEqual(JSON.parse(cfg.blocked_subjects), []);
  });
  await t("removePublicCopy cannot leave the public folder", async () => {
    assert.strictEqual(m.removePublicCopy("/img/c/../../../package.json"), false);
    assert.strictEqual(m.removePublicCopy("/img/g/library.png"), false);
    assert.ok(fs.existsSync(r("package.json")));
  });
  dbStub.query = realQuery;
  for (const f of fs.existsSync(reportsDir) ? fs.readdirSync(reportsDir) : []) {
    if (fs.statSync(path.join(reportsDir, f)).mtimeMs > START) fs.rmSync(path.join(reportsDir, f));
  }

  console.log(`\n${n - failed}/${n} moderation tests passed`);
  process.exit(failed ? 1 : 0);
})();
