const fs   = require("fs");
const path = require("path");
const { clientIp } = require("../lib/client-ip");
const rateLimit = require("../lib/rate-limit");
const authStats = require("../lib/auth-stats");
const usage = require("../lib/usage");
const { verifyAppCheckToken } = require("../lib/app-check");
const { getSecurityConfig } = require("../lib/security-config");
const { sanitizeSubject, isAdminBlockedSubject } = require("../lib/content-safety");
const moderation = require("../lib/moderation");
const db = require("../lib/db");
const { buildPrompt, generateImage } = require("../lib/image-providers");
const { translateToEnglish } = require("../lib/translate");
const genSession = require("../lib/gen-session");
const pictureMatch = require("../lib/picture-match");

const HF_TOKEN = process.env.HF_TOKEN;
const HF_MODEL = process.env.HF_MODEL || "black-forest-labs/FLUX.1-schnell";
const IMAGE_PROVIDER = process.env.IMAGE_PROVIDER || "huggingface";

// Shared coloring images stored locally; expire after 7 days.
const COLORING_DIR  = path.join(__dirname, "../data/images/c");
const SHARE_TTL_MS  = 7 * 24 * 60 * 60 * 1000;

async function loadAdminBlockedSubjects() {
  try {
    const list = JSON.parse((await db.getConfig("blocked_subjects", "[]")) || "[]");
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function ensureColoringDir() {
  if (!fs.existsSync(COLORING_DIR)) fs.mkdirSync(COLORING_DIR, { recursive: true });
}

// Delete local images older than SHARE_TTL_MS. Fire-and-forget — never awaited.
function cleanupOldLocalImages() {
  try {
    if (!fs.existsSync(COLORING_DIR)) return;
    const cutoff = Date.now() - SHARE_TTL_MS;
    for (const file of fs.readdirSync(COLORING_DIR)) {
      const fp = path.join(COLORING_DIR, file);
      try {
        if (fs.statSync(fp).mtimeMs < cutoff) fs.unlinkSync(fp);
      } catch { /* ignore per-file errors */ }
    }
  } catch (err) {
    console.error("Local image cleanup error (non-fatal):", err.message);
  }
}

// ─── Turnstile verification ───────────────────────────────────────────────────
// Fails CLOSED: if a secret is configured but verification can't succeed (no
// token, rejected token, or Cloudflare unreachable after one retry) the request
// is blocked. The previous "unreachable → allow" behaviour let anyone bypass the
// bot check by making the siteverify call fail. Only an explicitly-unset secret
// (local dev) skips the check.
async function verifyTurnstile(token, ip) {
  const secret = process.env.TURNSTILE_SECRET_KEY;
  if (!secret) {
    // Dev-only escape hatch. In production a missing secret must NOT silently
    // turn off bot protection — fail closed and log loudly.
    if (process.env.APP_ENV === "prod" || process.env.NODE_ENV === "production") {
      console.error("SECURITY: TURNSTILE_SECRET_KEY unset in production — blocking web request");
      return false;
    }
    return true;
  }
  if (!token) {
    console.warn(`[turnstile] fail reason=no-token ip=${ip}`);
    return false;
  }
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ secret, response: token, remoteip: ip }),
        signal: AbortSignal.timeout(5000),
      });
      const data = await res.json();
      if (data.success !== true) {
        console.warn(`[turnstile] fail reason=${(data["error-codes"] || []).join(",") || "rejected"} ip=${ip}`);
      }
      return data.success === true;
    } catch {
      if (attempt === 1) {
        console.warn(`[turnstile] fail reason=unreachable ip=${ip}`);
        return false; // unreachable after a retry → fail closed
      }
    }
  }
  return false;
}

// ─── Request authentication ───────────────────────────────────────────────────
// Every generation must carry a PROOF, never an absence:
//   web    (has Origin)  → Cloudflare Turnstile token
//   native (no Origin)   → Firebase App Check token (Play Integrity / App Attest)
// A native request with no App Check token is an "unattested" legacy app build:
// allowed + counted while security_config.appCheck.enforce is false (monitor),
// rejected once it is true. A present-but-invalid token is always rejected.
// Returns { ok } or { ok:false, status, error }.
async function authenticate(req, body, ip, sec) {
  if (req.headers.origin) {
    const ok = await verifyTurnstile(body.turnstileToken, ip);
    authStats.record(ok ? "web_turnstile_ok" : "web_turnstile_fail");
    return ok ? { ok: true, kind: "web" } : { ok: false, status: 403, error: "Bot check failed — please try again." };
  }

  const token = req.headers["x-firebase-appcheck"];
  const enforce = sec.appCheck.enforce === true;
  if (!token) {
    authStats.record(enforce ? "native_unattested_blocked" : "native_unattested_allowed");
    return enforce
      ? { ok: false, status: 403, error: "Please update Lalabuba to the latest version to keep drawing." }
      : { ok: true, kind: "unverified" };
  }

  const result = await verifyAppCheckToken(String(token), sec.appCheck);
  if (result.ok) {
    authStats.record("native_attested");
    return { ok: true, kind: "app", appId: result.appId };
  }
  if (result.reason === "unavailable") {
    // Google's keys could not be loaded at all — not the caller's fault.
    authStats.record("native_attest_unavailable");
    return enforce
      ? { ok: false, status: 503, error: "Security check is temporarily unavailable — please try again in a moment." }
      : { ok: true, kind: "unverified" };
  }
  authStats.record("native_attest_invalid");
  console.warn(`[app-check] rejected token reason=${result.reason} ip=${ip}`);
  return { ok: false, status: 403, error: "Request blocked — please update the app and try again." };
}

const UNSAFE_MESSAGE = "Please choose a fun topic for kids — animals, vehicles, fantasy creatures, food…";
const UNAVAILABLE_MESSAGE = "Our safety helper is taking a nap — please try again in a moment! 🎨";
const STRUCK_OUT_MESSAGE = "Let's take a little break — please try again later with a fun topic for kids!";
const RATE_LIMITED_MESSAGE = "You've drawn lots of pictures! New drawings are back soon — color a ready-made one meanwhile.";
const REROLL_CAP_MESSAGE = "Still not the one? Try different words — or color one of these.";
// Fail softly (2026-12-13): when new drawings can't be made (moderation or every
// picture provider unavailable, e.g. DeepInfra out of credit; or the daily budget
// is spent), the child gets code "paused" + up to 3 matching ready-made pictures
// (published, already reviewed library pictures). Moderation stays fail-closed:
// no generated picture is ever returned without a verdict. Status codes are
// unchanged, so older app builds keep showing the message as before.
const PAUSED_MESSAGE = "Drawing is paused right now. Color one of these ready-made pictures meanwhile:";

// ─── G7 limits (2026-12-03) ───────────────────────────────────────────────────
// Every request:            perIpCeiling per network (school / family WiFi) — before auth
// Verified callers:         perSessionLimit per web Turnstile session (lib/gen-session.js)
//                           or per attested app install (App Check + X-Device-ID)
// Unverified (native, no App Check token while enforce is off): perIpLimit per network
// Denied requests are refunded, so tapping again does not extend the wait.
function callerKey(req, auth) {
  if (auth.kind === "web") {
    const sid = genSession.verify(req.headers["x-gen-session"]);
    if (sid) return { who: `web:${sid}`, ticket: req.headers["x-gen-session"] };
    const s = genSession.issue();
    return { who: `web:${s.id}`, ticket: s.ticket };
  }
  if (auth.kind === "app") {
    const dev = String(req.headers["x-device-id"] || "");
    if (/^[A-Za-z0-9_-]{8,64}$/.test(dev)) return { who: `app:${dev}` };
  }
  return { who: null };
}

const langOf = (body) => (typeof body?.lang === "string" && /^[a-z]{2}$/.test(body.lang) ? body.lang : "en");
const subjectKey = (s) => pictureMatch._fold(s).slice(0, 120);

// Once per UTC day when the day's generations reach budgetAlertPct of the cap.
async function maybeBudgetAlert(count, g) {
  const at = Math.ceil(g.dailyBudget * g.budgetAlertPct / 100);
  if (count < at) return;
  const n = await rateLimit.add("alert:budget", "daily", 86_400_000, { fixed: true });
  if (n !== 1) return;
  const text = `Lalabuba has made ${Math.round(count)} of its ${g.dailyBudget} drawings for today (UTC), ${g.budgetAlertPct} % of the daily cap.\n\n` +
    `At ${g.dailyBudget} every drawing request is refused with "Lalabuba is very busy today" until midnight UTC.\n` +
    `Check /admin/stats (real traffic or a bot?). To raise the cap: POST /api/admin/security {"generate":{"dailyBudget":N}}.`;
  console.warn(`[generate] daily budget ${g.budgetAlertPct}% reached (${Math.round(count)}/${g.dailyBudget}) — alert sent`);
  try { await require("../lib/email").sendAdminAlert(`Lalabuba: ${g.budgetAlertPct}% of today's drawing budget used`, text); }
  catch (e) { console.error("[generate] budget alert failed:", e.message); }
}

const ALLOWED_ORIGINS = [
  "https://lalabuba.com",
  "https://www.lalabuba.com",
  "https://dev.lalabuba.com",
  "http://localhost:3000",
];

module.exports = async (req, res) => {
  let pausedPictures = () => []; // set once the subject is known
  const origin = req.headers.origin;
  if (ALLOWED_ORIGINS.includes(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-Device-ID, X-Platform, X-App-Version, X-Gen-Session");
  }

  if (req.method === "OPTIONS") {
    res.status(204).end();
    return;
  }

  if (req.method !== "POST") {
    res.status(405).json({ error: "Method not allowed." });
    return;
  }

  const ip  = clientIp(req);
  const sec = await getSecurityConfig();
  const g   = sec.generate;
  // Paused, not a dead end: minutes to wait + ready-made pictures that fit the words.
  const tooMany = (retryAfterMs, scope) => {
    const b = req.body || {};
    const retryAfterSec = Math.max(60, Math.ceil((retryAfterMs || g.perIpWindowMs) / 1000));
    authStats.record("rate_limited");
    usage.recordGeneration(req, { outcome: "rate_limited" });
    console.warn(`[generate] rate_limited scope=${scope} retryAfter=${retryAfterSec}s`);
    res.setHeader("Retry-After", String(retryAfterSec));
    let pictures = [];
    try { pictures = pictureMatch.match(sanitizeSubject(b.subject) || "", langOf(b), 3, { difficulty: b.difficulty }); }
    catch (e) { console.error("[generate] picture match failed:", e.message); }
    res.status(429).json({ error: RATE_LIMITED_MESSAGE, code: "rate_limited", retryAfterSec, pictures });
  };
  const net = await rateLimit.consume("generate:net", ip, g.perIpCeiling, g.perIpWindowMs, { refundDenied: true });
  if (net.limited) { tooMany(net.retryAfterMs, "network"); return; }

  // Filled in as the request progresses so every exit records one generation_log row.
  const log = { outcome: "fail" };
  const t0 = Date.now();
  try {
    const body = req.body || {};
    console.log(`[generate] ${ip} origin=${req.headers.origin || '(native)'} appcheck=${req.headers['x-firebase-appcheck'] ? 'yes' : 'no'} subject=${JSON.stringify(body.subject)} diff=${body.difficulty}`);

    const auth = await authenticate(req, body, ip, sec);
    log.appCheckAppId = auth.appId;
    if (!auth.ok) {
      usage.recordGeneration(req, { ...log, outcome: "blocked" });
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    const caller = callerKey(req, auth);
    if (caller.ticket) {
      res.setHeader("X-Gen-Session", caller.ticket);
      res.setHeader("Access-Control-Expose-Headers", "X-Gen-Session");
    }
    const perCaller = caller.who
      ? await rateLimit.consume("generate:who", caller.who, g.perSessionLimit, g.perIpWindowMs, { refundDenied: true })
      : await rateLimit.consume("generate:ip", ip, g.perIpLimit, g.perIpWindowMs, { refundDenied: true });
    if (perCaller.limited) {
      await rateLimit.add("generate:net", ip, g.perIpWindowMs, { n: -1 }); // not drawn: give the network its slot back
      tooMany(perCaller.retryAfterMs, caller.who ? caller.who.split(":")[0] : "unverified");
      return;
    }
    const subject    = sanitizeSubject(body.subject);
    const difficulty = ["easy", "medium", "hard", "extreme"].includes(body.difficulty) ? body.difficulty : "medium";
    const size       = ["small", "medium", "large", "xxl"].includes(body.size) ? body.size : "medium";
    const artStyle   = body.artStyle === "artistic" ? "artistic" : "structured";
    const width      = [512, 768, 1024].includes(body.width)  ? body.width  : 1024;
    const height     = [512, 768, 1024].includes(body.height) ? body.height : 1024;
    const seedRaw    = Number(body.seed);
    const seed       = (Number.isFinite(seedRaw) && seedRaw > 0) ? Math.floor(seedRaw) : Math.floor(Math.random() * 2_000_000_000);

    if (!subject) {
      res.status(400).json({ error: "Please provide a subject to draw." });
      return;
    }
    log.subjectRaw = subject;
    log.difficulty = difficulty;
    // Ready-made pictures matching the child's words, for the "paused" answers.
    pausedPictures = () => {
      try { return pictureMatch.match(subject, langOf(body), 3, { difficulty }); }
      catch (e) { console.error("[generate] picture match failed:", e.message); return []; }
    };

    // Refuses, records the refusal and counts it towards the repeat-attempt limit.
    const refuse = (stage, verdict, outcome = "unsafe") => {
      moderation.logBlock(req, { stage, verdict, subject, subjectEn: log.subjectEn });
      moderation.addStrike(req, ip, sec.moderation).catch((e) => console.error("[moderation] strike failed:", e.message));
      usage.recordGeneration(req, { ...log, outcome, latencyMs: Date.now() - t0 });
      console.warn(`[moderation] blocked stage=${stage} category=${verdict.category} model=${verdict.model || "-"}`);
      // code lets the apps show a localised message + safe one-tap ideas instead of a dead end.
      res.status(400).json({ error: UNSAFE_MESSAGE, code: "unsafe" });
    };

    if (await moderation.isStruckOut(req, ip, sec.moderation)) {
      usage.recordGeneration(req, { ...log, outcome: "rate_limited" });
      res.status(429).json({ error: STRUCK_OUT_MESSAGE });
      return;
    }

    // Subjects an admin blocked after reviewing in-app content reports
    // (api/admin/content-reports.js). Config is cached in-process for 60s.
    const adminBlocked = await loadAdminBlockedSubjects();
    if (isAdminBlockedSubject(subject, adminBlocked)) {
      refuse("prompt", { category: "admin" });
      return;
    }

    // Layer 1: the child's ORIGINAL words. This must run before translation, which
    // can shorten a request (2026-11-03: "remove the shirt from the women revealing
    // nothing underneath" reached the image model as "women revealing nothing
    // underneath").
    const promptVerdict = await moderation.checkPrompt(subject);
    if (!promptVerdict.allow) {
      refuse("prompt", promptVerdict);
      return;
    }

    // Reroll cap: the same words drawn 1 + rerollMax times this hour → offer
    // matching ready-made pictures + "try different words" instead of drawing
    // again. Only for clients that can show it (body.caps), so older app builds
    // keep their behaviour.
    const caps = Array.isArray(body.caps) ? body.caps : [];
    const rerollKey = caller.who && caps.includes("reroll_cap") && subjectKey(subject) ? `${caller.who}|${subjectKey(subject)}` : null;
    if (rerollKey && (await rateLimit.peek("generate:reroll", rerollKey, g.perIpWindowMs)) >= g.rerollMax + 1 - 1e-9) {
      usage.recordGeneration(req, { ...log, outcome: "reroll_cap", latencyMs: Date.now() - t0 });
      await rateLimit.add(caller.who ? "generate:who" : "generate:ip", caller.who || ip, g.perIpWindowMs, { n: -1 }); // nothing drawn
      await rateLimit.add("generate:net", ip, g.perIpWindowMs, { n: -1 });
      let pictures = [];
      try { pictures = pictureMatch.match(subject, langOf(body), 3, { difficulty }); }
      catch (e) { console.error("[generate] picture match failed:", e.message); }
      res.status(409).json({ error: REROLL_CAP_MESSAGE, code: "reroll_cap", pictures });
      return;
    }

    // Global daily spend cap across every caller (hard UTC-day window). Counted
    // only for requests that passed auth + validation, i.e. real generations.
    const budget = await rateLimit.consume("generate:budget", "global", g.dailyBudget, 86_400_000, { fixed: true });
    if (budget.limited) {
      authStats.record("budget_exhausted");
      usage.recordGeneration(req, { ...log, outcome: "budget" });
      console.error(`[generate] daily budget exhausted (${g.dailyBudget}) — refusing generation`);
      res.status(503).json({ error: "Lalabuba is very busy today — please try again tomorrow! 🎨", code: "paused", pictures: pausedPictures() });
      return;
    }
    maybeBudgetAlert(budget.count, g).catch((e) => console.error("[generate] budget alert:", e.message));

    const englishSubject = await translateToEnglish(subject);
    log.subjectEn = englishSubject;
    // Layer 2: the exact English the image model will see, with a second opinion
    // from an independent vendor's classifier.
    if (isAdminBlockedSubject(englishSubject, adminBlocked)) {
      refuse("translated", { category: "admin" });
      return;
    }
    const translatedVerdict = await moderation.checkTranslated(englishSubject);
    if (!translatedVerdict.allow) {
      refuse("translated", translatedVerdict);
      return;
    }

    const prompt = buildPrompt(englishSubject, difficulty, size, artStyle);
    const generated = await generateImage(prompt, width, height, seed, {
      provider: IMAGE_PROVIDER,
      hfToken: HF_TOKEN,
      hfModel: HF_MODEL,
      difficulty,
    });

    // Layer 3: the finished picture. Nothing is stored or returned before this
    // passes, and a blocked picture is discarded here, never written anywhere.
    const imageVerdict = await moderation.checkImage(generated.buffer);
    if (!imageVerdict.allow) {
      refuse("image", imageVerdict, "unsafe_image");
      return;
    }

    // Save generated image locally for sharing; clean up expired files asynchronously.
    let imageUrl = null;
    try {
      ensureColoringDir();
      const ext      = generated.contentType === "image/jpeg" ? "jpg" : "png";
      const rand     = Math.random().toString(36).slice(2, 8);
      const filename = `${seed}-${rand}.${ext}`;
      fs.writeFileSync(path.join(COLORING_DIR, filename), generated.buffer);
      imageUrl = `/img/c/${filename}`;
      cleanupOldLocalImages(); // fire-and-forget
    } catch (fileErr) {
      console.error("Local image save failed (non-fatal):", fileErr.message);
    }

    if (rerollKey) rateLimit.add("generate:reroll", rerollKey, g.perIpWindowMs).catch(() => {});
    const exposedHeaders = ["X-Image-Seed"];
    if (caller.ticket) exposedHeaders.push("X-Gen-Session");
    res.setHeader("Content-Type", generated.contentType);
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Image-Seed", String(seed));
    if (imageUrl) {
      res.setHeader("X-Image-Url", imageUrl);
      exposedHeaders.push("X-Image-Url");
    }
    res.setHeader("Access-Control-Expose-Headers", exposedHeaders.join(", "));
    res.status(200).send(generated.buffer);
    require("./health-deep").noteGeneration(true);
    usage.recordGeneration(req, { ...log, outcome: "ok", provider: generated.provider, latencyMs: Date.now() - t0, imagePath: imageUrl });
  } catch (error) {
    // No verdict means no picture. This is a safety outage, not a provider failure,
    // so it does not count against provider health.
    if (error instanceof moderation.ModerationUnavailableError) {
      authStats.record("moderation_unavailable");
      usage.recordGeneration(req, { ...log, outcome: "moderation_unavailable", latencyMs: Date.now() - t0 });
      console.error("[moderation] FAIL CLOSED:", error.message);
      res.status(503).json({ error: UNAVAILABLE_MESSAGE, code: "paused", pictures: pausedPictures() });
      return;
    }
    require("./health-deep").noteGeneration(false);
    usage.recordGeneration(req, { ...log, outcome: "fail", latencyMs: Date.now() - t0 });
    // Log the real error server-side; never echo provider URLs, status bodies,
    // or stack details (which may contain keys/internal hosts) to the client.
    console.error("generate-image error:", error && error.message ? error.message : error);
    res.status(500).json({
      error: "The drawing service is busy right now — please try again in a moment! 🎨",
      code: "paused", pictures: pausedPictures(),
    });
  }
};

// Exposed for scripts/test-request-security.js only.
module.exports._authenticate = authenticate;
module.exports._callerKey = callerKey;
module.exports._maybeBudgetAlert = maybeBudgetAlert;
