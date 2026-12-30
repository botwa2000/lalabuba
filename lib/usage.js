"use strict";
// First-party usage statistics (tables in migration 010). Powers /admin/stats.
//
// Privacy model (kids app — see docs/STORE_PRIVACY.md, public/privacy.html):
//   • No IP address, user agent or advertising ID is ever stored.
//   • Apps: the random per-install UUID they already send (X-Device-ID).
//   • Web with analytics consent: the random community ID from localStorage.
//   • Web without consent: a daily-rotating salted hash of (IP, user agent).
//     The salt is random, kept 2 days, then deleted — the hash can then never be
//     recomputed or linked across days. Counts unique visitors per day only.
//   • Country comes from Cloudflare's CF-IPCountry header (2 letters, aggregate).
//   • What children type (subject_raw) is nulled after 30 days.
//   • Store review and test devices are recognised by their network at request
//     time (the IP is checked, never stored) and tagged in `traffic`.
// Every write is fire-and-forget: statistics must never slow or fail a request.

const crypto = require("crypto");
const net = require("net");
const db = require("./db");
const { clientIp } = require("./client-ip");

const PLATFORMS = new Set(["web", "ios", "android"]);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VERSION_RE = /^[0-9A-Za-z.+_-]{1,32}$/;
const SHORT_RE = /^[a-z0-9_:-]{1,40}$/;

const RAW_SUBJECT_DAYS = 30;
const EVENT_RETENTION_DAYS = 400;  // 13 months: same-month-last-year comparisons

function header(req, name) {
  const v = req.headers[name];
  return typeof v === "string" ? v.trim() : "";
}

function cleanVersion(v) {
  const s = String(v || "").trim();
  return VERSION_RE.test(s) ? s : null;
}

function cleanUuid(v) {
  const s = String(v || "").trim().toLowerCase();
  return UUID_RE.test(s) ? s : null;
}

function cleanShort(v) {
  const s = String(v || "").trim().toLowerCase();
  return SHORT_RE.test(s) ? s : null;
}

function cleanLang(v) {
  const s = String(v || "").trim().toLowerCase().slice(0, 5);
  return /^[a-z]{2,3}(-[a-z]{2})?$/.test(s) ? s.slice(0, 2) : null;
}

function country(req) {
  const c = header(req, "cf-ipcountry").toUpperCase();
  return /^[A-Z]{2}$/.test(c) && c !== "XX" && c !== "T1" ? c : null;
}

// Platform of a request. Apps send X-Platform (ios|android) since 1.0.24; older
// app builds are identified by their verified App Check app ID when available
// (`1:<project>:ios:<hash>`), else reported as "app". A browser is recognised by
// any of Origin, Referer or Sec-Fetch-Site: sendBeacon from some browsers and
// in-app webviews omits Origin, and the native HTTP client sends none of them.
function isBrowser(req) {
  return !!(req.headers.origin || req.headers.referer || req.headers["sec-fetch-site"]);
}

function platformOf(req, appCheckAppId) {
  const h = header(req, "x-platform").toLowerCase();
  if (PLATFORMS.has(h)) return h;
  if (appCheckAppId) {
    if (appCheckAppId.includes(":ios:")) return "ios";
    if (appCheckAppId.includes(":android:")) return "android";
  }
  return isBrowser(req) ? "web" : "app";
}

// ── Daily salt for the unconsented-web visitor hash ──────────────────────────
let saltCache = { day: null, salt: null };

function utcDay(d = new Date()) {
  return d.toISOString().slice(0, 10);
}

async function todaysSalt() {
  const day = utcDay();
  if (saltCache.day === day) return saltCache.salt;
  // Shared across replicas: first writer wins, everyone reads the same salt.
  await db.query(
    "INSERT INTO usage_salts (day, salt) VALUES ($1, $2) ON CONFLICT (day) DO NOTHING",
    [day, crypto.randomBytes(32).toString("base64")]
  );
  const { rows } = await db.query("SELECT salt FROM usage_salts WHERE day = $1", [day]);
  saltCache = { day, salt: rows[0].salt };
  return saltCache.salt;
}

async function visitorHash(req) {
  const salt = await todaysSalt();
  return crypto.createHash("sha256")
    .update(`${salt}|${clientIp(req)}|${header(req, "user-agent")}|${header(req, "host")}`)
    .digest("base64url").slice(0, 22);
}

// Identity of a request: install_id when the client sent one (apps always, web
// only with consent), otherwise the daily visitor hash (web) / nothing.
async function identity(req, platform, bodyInstallId) {
  const installId = cleanUuid(bodyInstallId) || cleanUuid(header(req, "x-device-id"));
  if (installId) return { installId, visitorHash: null };
  if (platform === "web") return { installId: null, visitorHash: await visitorHash(req) };
  return { installId: null, visitorHash: null };
}

// ── Traffic class (migration 013) ────────────────────────────────────────────
// Only `human` rows reach the default dashboard numbers. Web visitors start
// `unengaged` and become human on their first interaction (`engage` event from
// t.js) or a drawing that passed the bot check; their earlier rows are upgraded
// then. `review` and `test` are decided by network and never upgraded.
const BOT_UA = /bot\b|bot\/|crawl|spider|slurp|preview|facebookexternalhit|embedly|whatsapp|telegram|skype|discord|headless|phantom|puppeteer|playwright|selenium|lighthouse|pagespeed|gtmetrix|curl\/|wget|python|httpclient|axios|node-fetch|go-http|java\//i;
const INTERNAL_COOKIE = "lb_int";

// Apple App Review runs on Apple's own network (17.0.0.0/8). Google Play's
// pre-launch report runs on Firebase Test Lab, whose device ranges Google
// publishes (firebase.google.com/docs/test-lab/android/get-started, updated
// about yearly).
const APPLE_NET = new net.BlockList();
APPLE_NET.addSubnet("17.0.0.0", 8, "ipv4");

const TEST_LAB_NET = new net.BlockList();
for (const cidr of [
  "70.32.128.0/19", "108.177.6.0/23", "108.177.18.192/26", "108.177.29.64/27",
  "108.177.31.160/27", "199.36.156.8/29", "199.36.156.16/28", "209.85.131.0/27",
  "70.32.128.48/28", "70.32.150.192/27", "108.177.24.160/27", "108.177.29.0/27",
  "108.177.25.128/27", "108.177.26.128/26", "108.177.29.192/26", "172.217.120.64/26",
  "172.217.120.128/26", "34.68.194.64/29", "34.69.234.64/29", "34.73.34.72/29",
  "34.73.178.72/29", "34.74.10.72/29", "34.136.2.136/29", "34.136.50.136/29",
  "34.145.234.144/29", "35.192.160.56/29", "35.196.166.80/29", "35.196.169.240/29",
  "35.203.128.0/28", "35.234.176.160/28", "35.243.2.0/27", "35.245.243.240/29",
  "199.192.115.0/30", "199.192.115.8/30", "199.192.115.16/29",
  "2001:4860:1008::/48", "2001:4860:1018::/48", "2001:4860:1019::/48", "2001:4860:1020::/48",
  "2001:4860:1022::/48", "2001:4860:101d::/48", "2001:4860:101e::/48", "2001:4860:1031::/48",
  "2001:4860:1037::/48", "2001:4860:1038::/48", "2001:4860:103a::/48",
]) {
  const [ip, bits] = cidr.split("/");
  TEST_LAB_NET.addSubnet(ip, Number(bits), ip.includes(":") ? "ipv6" : "ipv4");
}

const inNet = (list, ip) => {
  const family = net.isIPv4(ip) ? "ipv4" : net.isIPv6(ip) ? "ipv6" : null;
  return family ? list.check(ip, family) : false;
};

/** @returns {"review"|"test"|null} from the request's IP, which is not kept */
function storeNetwork(req) {
  const ip = clientIp(req);
  if (inNet(APPLE_NET, ip)) return "review";
  if (inNet(TEST_LAB_NET, ip)) return "test";
  return null;
}

function hasCookie(req, name) {
  return (req.headers.cookie || "").split(";").some((c) => c.trim().startsWith(`${name}=`));
}

function isInternal(req) {
  if (header(req, "x-internal") === "1") return true;   // debug/profile/emulator app builds
  if (hasCookie(req, INTERNAL_COOKIE)) return true;     // a browser that signed into /admin
  return require("./admin-auth").isAdminRequest(req);   // live admin session / X-Admin-Key
}

/** @returns {"internal"|"bot"|"review"|"test"|"unengaged"|"human"} before engagement upgrades */
function baseTraffic(req, platform, body = {}) {
  if (isInternal(req)) return "internal";
  const web = platform === "web";
  if (web) {
    const ua = header(req, "user-agent");
    // Checked before the network, so Applebot on 17.0.0.0/8 stays a bot.
    if (!ua || BOT_UA.test(ua) || body.wd === true) return "bot";
  }
  return storeNetwork(req) || (web ? "unengaged" : "human");
}

// uid → day it was seen engaged; cleared at UTC midnight (visitor hashes rotate daily).
let engagedCache = { day: null, set: new Set() };
function cacheEngaged(uid) {
  const day = utcDay();
  if (engagedCache.day !== day) engagedCache = { day, set: new Set() };
  if (engagedCache.set.size > 50_000) engagedCache.set.clear();
  engagedCache.set.add(uid);
}

async function isEngaged(installId, vh) {
  const uid = installId || vh;
  if (!uid) return false;
  if (engagedCache.day === utcDay() && engagedCache.set.has(uid)) return true;
  const { rows } = await db.query(
    `SELECT 1 FROM usage_events
      WHERE traffic = 'human' AND platform = 'web' AND ts > NOW() - interval '1 day'
        AND (install_id = $1 OR visitor_hash = $2) LIMIT 1`, [installId, vh]);
  if (rows.length) cacheEngaged(uid);
  return rows.length > 0;
}

// First sign of a person: upgrade this visitor's earlier rows of the last day.
async function markEngaged(installId, vh) {
  cacheEngaged(installId || vh);
  const where = `traffic = 'unengaged' AND ts > NOW() - interval '1 day' AND (install_id = $1 OR visitor_hash = $2)`;
  await db.query(`UPDATE usage_events SET traffic = 'human' WHERE ${where}`, [installId, vh]);
  await db.query(`UPDATE generation_log SET traffic = 'human' WHERE ${where}`, [installId, vh]);
  if (installId) await db.query(`UPDATE usage_installs SET traffic = 'human' WHERE install_id = $1 AND traffic = 'unengaged'`, [installId]);
}

// Tapping OK on the consent notice changes a web visitor's identity in mid-visit:
// the tap itself ("engage") went out under the daily hash, everything after it under
// the new install ID, which then never engaged. Until 2026-12-27 such people stayed
// "left without interacting" even when they finished pictures. Same visit = same
// daily hash; only the yes/no is used, the pair is not stored.
async function engagedBeforeConsent(req, platform, installId) {
  if (platform !== "web" || !installId) return false;
  if (!(await isEngaged(null, await visitorHash(req)))) return false;
  await markEngaged(installId, null);
  return true;
}

function logErr(where) {
  return (err) => console.error(`[usage] ${where} failed:`, err.message);
}

// First/last sighting of an install. Acquisition is first-touch: an existing
// source is never overwritten (COALESCE keeps the stored value).
// Traffic: once internal always internal; a store reviewer/tester stays one
// (see classifyTesters); otherwise a human sighting wins.
function touchInstall(installId, platform, version, cc, acq = {}, traffic = "human") {
  if (!installId) return Promise.resolve();
  return db.query(
    `INSERT INTO usage_installs (install_id, platform, first_version, country, acq_source, acq_medium, acq_campaign, traffic)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     ON CONFLICT (install_id) DO UPDATE SET
       last_seen    = NOW(),
       platform     = CASE WHEN usage_installs.platform = 'app' THEN EXCLUDED.platform ELSE usage_installs.platform END,
       acq_source   = COALESCE(usage_installs.acq_source, EXCLUDED.acq_source),
       acq_medium   = COALESCE(usage_installs.acq_medium, EXCLUDED.acq_medium),
       acq_campaign = COALESCE(usage_installs.acq_campaign, EXCLUDED.acq_campaign),
       traffic      = CASE WHEN 'internal' IN (usage_installs.traffic, EXCLUDED.traffic) THEN 'internal'
                           WHEN usage_installs.traffic IN ('review', 'test') THEN usage_installs.traffic
                           WHEN EXCLUDED.traffic = 'human' THEN 'human' ELSE usage_installs.traffic END`,
    [installId, platform, version, cc, acq.source || null, acq.medium || null, acq.campaign || null, traffic]
  );
}

// ── Store reviewers / pre-launch robots outside the known networks ──────────
// Play review and pre-launch devices and Apple App Review often come from
// networks not on APPLE_NET / TEST_LAB_NET, so they first land as `human`.
// Two signals catch them: (A) an install that shows ≥ TESTER_LANGS distinct UI
// languages within its first hour (robots and reviewers walk the language
// picker; a family settles on one, maybe two), and (B) an iOS install first
// seen on a version before Apple released it (App Review / TestFlight, see
// store-import importIosRatings). Both are sticky: touchInstall keeps the class.
const TESTER_LANGS = 3;

/** Move installs (and their events and drawings) from human/unengaged to `cls`. */
async function reclassifyInstalls(ids, cls) {
  if (!ids.length) return 0;
  const where = `install_id = ANY($1::uuid[]) AND traffic IN ('human', 'unengaged')`;
  await db.query(`UPDATE usage_events   SET traffic = $2 WHERE ${where}`, [ids, cls]);
  await db.query(`UPDATE generation_log SET traffic = $2 WHERE ${where}`, [ids, cls]);
  const r = await db.query(`UPDATE usage_installs SET traffic = $2 WHERE ${where}`, [ids, cls]);
  return r.rowCount;
}

// A native install's stored class wins over a fresh `human` guess.
async function installTraffic(installId, platform, traffic) {
  if (traffic !== "human" || !installId || platform === "web") return traffic;
  const { rows } = await db.query("SELECT traffic FROM usage_installs WHERE install_id = $1", [installId]);
  const t = rows[0]?.traffic;
  return t === "review" || t === "test" ? t : traffic;
}

// Signal A, checked after each native batch while the install is < 1 h old.
async function checkLanguageWalk(installId, platform) {
  if (!installId || platform === "web") return;
  const { rows } = await db.query(
    `SELECT 1 FROM usage_installs i
      WHERE i.install_id = $1 AND i.traffic = 'human' AND i.first_seen > NOW() - interval '1 hour'
        AND (SELECT count(DISTINCT e.lang) FROM usage_events e
              WHERE e.install_id = i.install_id AND e.ts < i.first_seen + interval '1 hour') >= $2`,
    [installId, TESTER_LANGS]);
  if (rows.length) await reclassifyInstalls([installId], "test");
}

// Signal C: Play pre-launch robots (and App Review) type the review login,
// e.g. `appreview@example.com`, into every text field, the drawing box
// included. An app install whose drawing subject is an email address is one.
const LOGIN_SUBJECT = /^\s*[^\s@]+@[^\s@]+\.[a-z]{2,}\s*$/i;
const isLoginSubject = (s) => LOGIN_SUBJECT.test(String(s || ""));

/**
 * Signal D: Android installs first seen on a build newer than anything in
 * Play's production track. Only the alpha track (team) and Play's pre-launch
 * robots ever run such a build. Called by store-import with the highest
 * production versionCode; a later production release does not undo it.
 */
async function classifyPrereleaseAndroid(maxProductionCode) {
  if (!Number.isFinite(maxProductionCode) || maxProductionCode <= 0) return 0;
  const { rows } = await db.query(
    `SELECT install_id FROM usage_installs
      WHERE platform = 'android' AND traffic IN ('human', 'unengaged')
        AND split_part(first_version, '+', 2) ~ '^[0-9]+$'
        AND split_part(first_version, '+', 2)::int > $1`,
    [maxProductionCode]);
  return reclassifyInstalls(rows.map((r) => r.install_id), "test");
}

/**
 * Signal E: Android installs first seen on a build before real users could get
 * it from Play. `publicSince` = { versionCode: "YYYY-MM-DD" }, the first day Play's
 * app_version report counts Daily User Installs for that build. Before that day
 * only Play's reviewers and pre-launch robots run it (the 11-23..12-09 "IN
 * cluster", the US review devices, builds like 1.0.28/1.0.30/1.0.31 that were
 * replaced while still in review). A build with no public install yet counts as
 * unreleased only up to `lastDay` (the report's last day: it lags 2–5 days, so a
 * fresh release must not be judged on missing data). Robots that left within
 * 2 minutes without colouring → `test`, the rest (reviewers) → `review`.
 */
async function classifyUnreleasedAndroid(publicSince, firstDay, lastDay) {
  if (!firstDay || !lastDay) return 0;
  const codes = Object.keys(publicSince).map(Number);
  const days = codes.map((c) => publicSince[c]);
  const { rows } = await db.query(
    `WITH p AS (SELECT * FROM unnest($1::int[], $2::date[]) AS t(code, day))
     SELECT i.install_id,
            (EXTRACT(EPOCH FROM (i.last_seen - i.first_seen)) < 120
              AND NOT EXISTS (SELECT 1 FROM usage_events e WHERE e.install_id = i.install_id AND e.event IN ('first_fill', 'complete'))
              AND NOT EXISTS (SELECT 1 FROM generation_log g WHERE g.install_id = i.install_id)) AS robot
       FROM usage_installs i LEFT JOIN p ON p.code = (CASE WHEN split_part(i.first_version, '+', 2) ~ '^[0-9]+$' THEN split_part(i.first_version, '+', 2)::int END)
      WHERE i.platform = 'android' AND i.traffic IN ('human', 'unengaged')
        AND split_part(i.first_version, '+', 2) ~ '^[0-9]+$'
        AND i.first_seen >= $3::date
        AND ((p.day IS NOT NULL AND i.first_seen < p.day) OR (p.day IS NULL AND i.first_seen < $4::date + 1))`,
    [codes, days, firstDay, lastDay]);
  const robots = rows.filter((r) => r.robot).map((r) => r.install_id);
  const reviewers = rows.filter((r) => !r.robot).map((r) => r.install_id);
  return (await reclassifyInstalls(robots, "test")) + (await reclassifyInstalls(reviewers, "review"));
}

/** Signal B: iOS installs first seen on `version` before Apple released it. */
async function classifyPrereleaseIos(version, releasedAt) {
  const { rows } = await db.query(
    `SELECT install_id FROM usage_installs
      WHERE platform = 'ios' AND traffic IN ('human', 'unengaged')
        AND split_part(first_version, '+', 1) = $1 AND first_seen < $2`,
    [version, releasedAt]);
  return reclassifyInstalls(rows.map((r) => r.install_id), "review");
}

/**
 * Signal F: browsers driven by a script. From 2026-12-15 a crawler from China
 * loaded ~90 picture pages a day and fired a trusted input event ~0.65 s after
 * load, so t.js sent "engage" and every visit counted as a person. Its whole day
 * is one page view with the engage within 2 s and nothing else, not even the
 * page_leave a real browser sends. Only finished UTC days are judged, so a visit
 * still under way is never hit. Outside that crawler about 3 visits a week match.
 * Called nightly by store-import; returns the number of visitors moved to `bot`.
 */
async function classifyScriptedWeb(days = 30) {
  const { rows } = await db.query(
    `WITH v AS (
       SELECT visitor_hash, (ts AT TIME ZONE 'UTC')::date AS d
         FROM usage_events
        WHERE platform = 'web' AND traffic = 'human' AND visitor_hash IS NOT NULL
          AND ts >= (date_trunc('day', NOW() AT TIME ZONE 'UTC') - $1::int * interval '1 day') AT TIME ZONE 'UTC'
          AND ts < date_trunc('day', NOW() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
        GROUP BY 1, 2
       HAVING bool_and(install_id IS NULL)
          AND bool_and(event IN ('app_open', 'page_view', 'engage'))
          AND count(*) FILTER (WHERE event = 'page_view') = 1
          AND min(ts) FILTER (WHERE event = 'engage') - min(ts) FILTER (WHERE event = 'page_view') < interval '2 seconds'
     ), moved AS (
       UPDATE usage_events e SET traffic = 'bot' FROM v
        WHERE e.platform = 'web' AND e.traffic = 'human' AND e.visitor_hash = v.visitor_hash
          AND (e.ts AT TIME ZONE 'UTC')::date = v.d
          AND NOT EXISTS (SELECT 1 FROM generation_log g WHERE g.visitor_hash = v.visitor_hash)
       RETURNING e.visitor_hash
     ) SELECT COUNT(DISTINCT visitor_hash)::int AS n FROM moved`, [days]);
  return rows[0].n;
}

/**
 * Record one generation attempt. Never throws, never awaited by the caller.
 * @param {object} req  the HTTP request
 * @param {object} g    { outcome, subjectRaw?, subjectEn?, difficulty?, source?, lang?, provider?, latencyMs?, appCheckAppId? }
 */
function recordGeneration(req, g) {
  (async () => {
    const platform = platformOf(req, g.appCheckAppId);
    const body = req.body || {};
    const { installId, visitorHash: vh } = await identity(req, platform, body.installId);
    const version = cleanVersion(header(req, "x-app-version"));
    const cc = country(req);
    // A drawing that passed the bot check proves a person; a blocked one counts
    // only for a visitor who already interacted.
    let traffic = baseTraffic(req, platform, body);
    if (traffic === "unengaged") {
      if (g.outcome !== "blocked") { traffic = "human"; await markEngaged(installId, vh); }
      else if (await isEngaged(installId, vh) || await engagedBeforeConsent(req, platform, installId)) traffic = "human";
    }
    traffic = await installTraffic(installId, platform, traffic);
    const robotLogin = platform !== "web" && !!installId && isLoginSubject(g.subjectRaw);
    if (robotLogin && (traffic === "human" || traffic === "unengaged")) traffic = "test";
    await db.query(
      `INSERT INTO generation_log
         (platform, app_version, install_id, visitor_hash, subject_raw, subject_en, lang, difficulty, source, provider, latency_ms, outcome, country, image_path, traffic)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
      [platform, version, installId, vh,
       g.subjectRaw ? String(g.subjectRaw).slice(0, 200) : null,
       g.subjectEn ? String(g.subjectEn).toLowerCase().slice(0, 200) : null,
       cleanLang(body.lang) || cleanLang(header(req, "accept-language")),
       g.difficulty || null,
       cleanShort(body.source),
       g.provider || null,
       Number.isFinite(g.latencyMs) ? Math.round(g.latencyMs) : null,
       g.outcome, cc, g.imagePath || null, traffic]
    );
    await touchInstall(installId, platform, version, cc, {}, traffic);
    if (robotLogin) await reclassifyInstalls([installId], "test"); // its earlier rows too
  })().catch(logErr("recordGeneration"));
}

// Everything a stats writer needs to know about the caller (api/feedback.js,
// api/contact.js reuse it so feedback follows the same privacy rules).
async function requestContext(req, bodyInstallId, bodyLang) {
  const platform = platformOf(req);
  const { installId, visitorHash: vh } = await identity(req, platform, bodyInstallId);
  return {
    platform, installId, visitorHash: vh,
    version: cleanVersion(header(req, "x-app-version")),
    lang: cleanLang(bodyLang) || cleanLang(header(req, "accept-language")),
    country: country(req),
  };
}

// ── Client events (POST /api/t) ──────────────────────────────────────────────
// The whitelist is the contract with the clients (public/js/t.js and the
// Flutter UsageService). Unknown events are dropped, never stored.
const EVENTS = new Set([
  "app_open",        // app cold start / resume; web: first page view of a visit
  "page_view",       // web page (path)
  "screen_view",     // app screen (route template)
  "complete",        // a picture was finished
  "save", "print", "share", "share_art", "community_share",
  "pack_download",   // web: printable pack PDF downloaded (growth plan L9) or weekly parent pack opened (R4); the page path says which
  "pack_form",       // web: sign-up form of the weekly parent pack was on screen; props.act = shown (R4)
  "challenge_create", "challenge_open",
  "page_cta_open",   // web: arrived via a coloring-page link (/?s=1 without seed); props.lp = that page
  "picture_open",    // a picture is on the canvas (props.source: library | generated)
  "first_fill",      // first colour put into the current picture
  "gallery_open", "scene_open", "journal_open",
  "report_content", "review_prompt", "review_store_open", "feedback_open",
  "engage",          // web: first tap / scroll / key of a page — marks the visitor human
  "error",           // props.reason = error class (never the message), screen = where
  "page_leave",      // web: page left; props secs / depth (scroll %) / dev (phone|tablet|desktop), all bucketed
  "abandon",         // a started picture left unfinished; props.pct = % of its areas coloured (bucketed)
  // Lever events (growth plan M3, 2026-12-04): one per return ritual. The store
  // rating prompt keeps its existing names (review_prompt / review_store_open).
  "daily_open",      // today's picture opened (R2)
  "advent_door",     // Advent door opened; props.day = 1–24, props.again = opened on an earlier day too (R1)
  "teaser_click",    // "tomorrow" teaser tapped (R2)
  "gallery_resume",  // a saved, unfinished picture continued (R3)
  "book_progress",   // colouring book step; props.count = pictures in the book (R6)
  "app_banner",      // web → app banner; props.act = shown | click | dismiss (G5)
  "reminder",        // app daily reminder set by a grown-up; props.act = on | off | open (R5)
]);
const MAX_EVENTS_PER_BATCH = 50;
// Props are an allow-list too: small enums/flags only. Free text (a subject, a
// name) can never be stored through an event, whatever a client sends.
const PROP_KEYS = new Set(["difficulty", "source", "fatal", "reason", "mode", "count", "lp", "cid", "pct", "secs", "depth", "dev", "via", "ret", "day", "act", "again", "ask"]);
// cid = a challenge link's random id (share.js / Flutter challenge URL), so opens can be counted per link.
const CID_RE = /^[a-z0-9]{6,16}$/;
// lp = the lalabuba.com page a coloring-page click came from: a site path, never a URL or query.
const cleanLandingPath = (v) => (v === "(direct)" ? v
  : /^\/[\w\/.\-]{0,119}$/.test(v) ? v.replace(/(.)\/$/, "$1") : null);

function cleanScreen(s) {
  const v = String(s || "").trim();
  if (!v) return null;
  // Web paths keep only the path (no query/hash); app routes are templates.
  return v.split(/[?#]/)[0].replace(/[^\w/:.\-]/g, "").slice(0, 120) || null;
}

function cleanProps(p) {
  if (!p || typeof p !== "object" || Array.isArray(p)) return null;
  const out = {};
  let n = 0;
  for (const [k, v] of Object.entries(p)) {
    if (n >= 8 || !PROP_KEYS.has(k)) continue;
    if (k === "lp") {
      const lp = typeof v === "string" ? cleanLandingPath(v) : null;
      if (lp) { out.lp = lp; n++; }
      continue;
    }
    if (k === "cid") {
      if (typeof v === "string" && CID_RE.test(v)) { out.cid = v; n++; }
      continue;
    }
    // Numbers the dashboard casts to float: anything else is dropped, never stored.
    if (k === "pct" || k === "secs" || k === "depth") {
      if (typeof v === "number" && Number.isFinite(v) && v >= 0) { out[k] = Math.min(Math.round(v), k === "secs" ? 3600 : 100); n++; }
      continue;
    }
    // via = how a challenge link left the page (web share.js, 2026-11-28).
    // ask = which of the app's two automatic store-rating asks this was (review_prompt).
    if (k === "ask") {
      if (v === 1 || v === 2 || v === "1" || v === "2") { out.ask = String(v); n++; }
      continue;
    }
    if (k === "via") {
      if (v === "share" || v === "whatsapp" || v === "copy") { out.via = v; n++; }
      continue;
    }
    if (k === "day") {
      if (Number.isInteger(v) && v >= 1 && v <= 31) { out.day = v; n++; }
      continue;
    }
    if (k === "act") {
      // on | off | open = the app's daily reminder (R5, app 1.0.33+; dropped here until 2026-12-27).
      if (["shown", "click", "dismiss", "accepted", "declined", "on", "off", "open"].includes(v)) { out.act = v; n++; }
      continue;
    }
    // ret = web visit with analytics consent: new / back after 1 day / 2–7 / 8+ days (M2).
    if (k === "ret") {
      if (v === "new" || v === "d1" || v === "d2_7" || v === "d8") { out.ret = v; n++; }
      continue;
    }
    if (k === "dev") {
      if (v === "phone" || v === "tablet" || v === "desktop") { out.dev = v; n++; }
      continue;
    }
    if (k === "reason" && typeof v === "string") {
      // An error class / refusal code, never a message: short slug only.
      const r = v.toLowerCase().replace(/[^a-z0-9_:.-]/g, "_").slice(0, 40);
      if (r) { out.reason = r; n++; }
      continue;
    }
    if (typeof v === "number" && Number.isFinite(v)) out[k] = v;
    else if (typeof v === "boolean") out[k] = v;
    else if (typeof v === "string") out[k] = v.slice(0, 80);
    else continue;
    n++;
  }
  return n ? out : null;
}

// Referrer → bare host (no path, never the full URL); own domain is not a referrer.
function referrerHost(ref) {
  try {
    const h = new URL(String(ref)).hostname.toLowerCase().replace(/^www\./, "");
    return h && !h.endsWith("lalabuba.com") ? h.slice(0, 80) : null;
  } catch { return null; }
}

function acquisitionOf(body) {
  const a = body.acq && typeof body.acq === "object" ? body.acq : {};
  const source = cleanShort(a.utm_source) || cleanShort(a.source) || referrerHost(a.referrer);
  return {
    source,
    medium: cleanShort(a.utm_medium) || cleanShort(a.medium) || (referrerHost(a.referrer) ? "referral" : null),
    campaign: cleanShort(a.utm_campaign) || cleanShort(a.campaign),
  };
}

/**
 * Store a batch from POST /api/t. Body:
 *   { iid?, v?, lang?, acq?: {utm_source, utm_medium, utm_campaign, referrer, source, medium, campaign},
 *     events: [{ e, s?, p?, t? }] }
 * Returns the number of accepted events.
 */
async function recordEvents(req, body) {
  const platform = platformOf(req);
  const list = Array.isArray(body.events) ? body.events.slice(0, MAX_EVENTS_PER_BATCH) : [];
  const now = Date.now();
  const rows = [];
  for (const ev of list) {
    if (!ev || !EVENTS.has(ev.e)) continue;
    // Client timestamps (queued offline) are accepted up to 3 days back, never future.
    const t = Number(ev.t);
    const ts = Number.isFinite(t) && t <= now && t > now - 3 * 86_400_000 ? new Date(t) : new Date(now);
    rows.push({ e: ev.e, s: cleanScreen(ev.s), p: cleanProps(ev.p), ts });
  }
  if (!rows.length) return 0;

  const { installId, visitorHash: vh } = await identity(req, platform, body.iid);
  const version = cleanVersion(body.v) || cleanVersion(header(req, "x-app-version"));
  const lang = cleanLang(body.lang);
  const cc = country(req);
  const acq = acquisitionOf(body);
  if (acq.source || acq.campaign) {
    // Acquisition is also counted per visit (unconsented web has no install row).
    rows[0].p = { ...(rows[0].p || {}), acq_source: acq.source || "", acq_medium: acq.medium || "", acq_campaign: acq.campaign || "" };
  }

  let traffic = baseTraffic(req, platform, body);
  if (traffic === "unengaged") {
    if (rows.some((r) => r.e === "engage")) { traffic = "human"; await markEngaged(installId, vh); }
    else if (await isEngaged(installId, vh) || await engagedBeforeConsent(req, platform, installId)) traffic = "human";
  }
  traffic = await installTraffic(installId, platform, traffic);

  const values = [];
  const params = [];
  rows.forEach((r, i) => {
    const o = i * 11;
    values.push(`($${o + 1},$${o + 2},$${o + 3},$${o + 4},$${o + 5},$${o + 6},$${o + 7},$${o + 8},$${o + 9},$${o + 10},$${o + 11})`);
    params.push(r.ts, platform, version, installId, vh, r.e, r.s, r.p ? JSON.stringify(r.p) : null, lang, cc, traffic);
  });
  await db.query(
    `INSERT INTO usage_events (ts, platform, app_version, install_id, visitor_hash, event, screen, props, lang, country, traffic)
     VALUES ${values.join(",")}`,
    params
  );
  await touchInstall(installId, platform, version, cc, acq, traffic);
  if (traffic === "human") await checkLanguageWalk(installId, platform);
  return rows.length;
}

// "Delete account" in the apps / web (DELETE /api/community/profile): erase every
// statistics row tied to this install. Prompts already nulled stay anonymous.
async function forgetInstall(rawId) {
  const id = cleanUuid(rawId);
  if (!id) return;
  await db.query("DELETE FROM usage_events WHERE install_id = $1", [id]);
  await db.query("DELETE FROM generation_log WHERE install_id = $1", [id]);
  await db.query("DELETE FROM usage_installs WHERE install_id = $1", [id]);
  await db.query("DELETE FROM feedback WHERE install_id = $1", [id]);
  await db.query("DELETE FROM moderation_events WHERE install_id = $1", [id]);
}

// ── Retention ────────────────────────────────────────────────────────────────
async function purge() {
  try {
    await db.query(
      `UPDATE generation_log SET subject_raw = NULL
       WHERE subject_raw IS NOT NULL AND ts < NOW() - ($1 || ' days')::interval`, [RAW_SUBJECT_DAYS]);
    await db.query(`DELETE FROM generation_log WHERE ts < NOW() - ($1 || ' days')::interval`, [EVENT_RETENTION_DAYS]);
    await db.query(`DELETE FROM usage_events WHERE ts < NOW() - ($1 || ' days')::interval`, [EVENT_RETENTION_DAYS]);
    await db.query(`DELETE FROM usage_installs WHERE last_seen < NOW() - ($1 || ' days')::interval`, [EVENT_RETENTION_DAYS]);
    await db.query(`DELETE FROM feedback WHERE ts < NOW() - ($1 || ' days')::interval`, [EVENT_RETENTION_DAYS]);
    await db.query(`DELETE FROM moderation_events WHERE ts < NOW() - ($1 || ' days')::interval`, [RAW_SUBJECT_DAYS]);
    await db.query(`DELETE FROM usage_salts WHERE day < (NOW() AT TIME ZONE 'UTC')::date - 1`);
  } catch (err) {
    console.error("[usage] purge failed:", err.message);
  }
}

module.exports = {
  recordGeneration, recordEvents, purge, forgetInstall, platformOf, requestContext,
  EVENTS, RAW_SUBJECT_DAYS, INTERNAL_COOKIE, classifyPrereleaseIos, classifyPrereleaseAndroid, classifyUnreleasedAndroid, classifyScriptedWeb, isLoginSubject, TESTER_LANGS,
  // test hooks
  _baseTraffic: baseTraffic, _cleanProps: cleanProps, _cleanScreen: cleanScreen, _acquisitionOf: acquisitionOf, _referrerHost: referrerHost,
};
