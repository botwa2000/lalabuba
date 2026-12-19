"use strict";
// Nightly import of store numbers into store_daily / store_reviews
// (migration 010) for /admin/stats. Each source runs independently and writes
// its outcome to store_import_status, so the dashboard shows exactly which
// feeds are connected and why one is not.
//
//   iOS  ratings      public iTunes lookup per storefront     (no credentials)
//   iOS  reviews      ASC API customerReviews                 ASC_ISSUER_ID, ASC_KEY_ID, ASC_PRIVATE_KEY
//   iOS  downloads    ASC API salesReports (daily SUMMARY)    + ASC_VENDOR_NUMBER
//   iOS  sources      ASC Analytics Reports (App Downloads)   ASC key with Admin role
//   Android reviews   Play Developer API reviews.list          PLAY_SERVICE_ACCOUNT_JSON
//   Android installs, ratings, reviews history, acquisition
//                     Play bulk reports in Cloud Storage       + PLAY_REPORTS_BUCKET
//   Android rating, histogram, install count (until bulk reports exist)
//                     public Play listing                      (no credentials)
//   Android vitals    Play Developer Reporting API (crash/ANR)  PLAY_SERVICE_ACCOUNT_JSON + API enabled
//   Web search terms  Search Console query × page × country   PLAY_SERVICE_ACCOUNT_JSON (lib/search-terms.js)
//   Web edge traffic  Cloudflare GraphQL analytics             CF_ANALYTICS_TOKEN (+ optional CF_ZONE_ID)
//
// Runs once a day (04:30 UTC) under a Postgres advisory lock so only one
// replica imports; POST /api/admin/stats {action:"import"} runs it on demand.

const zlib = require("zlib");
const jwt = require("jsonwebtoken");
const db = require("./db");

const IOS_APP_ID = process.env.APP_STORE_APPLE_ID || "6761691648";
const ANDROID_PACKAGE = "com.lalabuba.lalabuba";
const ASC_API = "https://api.appstoreconnect.apple.com/v1";
const LOCK_ID = 7_300_210; // pg advisory lock key for the importer

// Every App Store storefront (ISO 3166-1 alpha-2). The iTunes lookup API is
// per-storefront, so the worldwide rating total is the sum over all of them.
const STOREFRONTS = (
  "ae ag ai al am ao ar at au az bb be bf bg bh bj bm bn bo br bs bt bw by bz ca cg ch ci cl cm cn co cr cv cy cz " +
  "de dk dm do dz ec ee eg es fi fj fm fr ga gb gd ge gh gm gr gt gw gy hk hn hr hu id ie il in iq is it jm jo jp " +
  "ke kg kh kn kr kw ky kz la lb lc lk lr lt lu lv ly ma md me mg mk ml mm mn mo mr ms mt mu mv mw mx my mz na ne " +
  "ng ni nl no np nr nz om pa pe pg ph pk pl pt pw py qa ro rs ru rw sa sb sc se sg si sk sl sn sr st sv sz tc td " +
  "th tj tm tn to tr tt tw tz ua ug us uy uz vc ve vg vn vu ws xk ye za zm zw"
).split(" ");

// ── helpers ───────────────────────────────────────────────────────────────────
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const isoDay = (d) => d.toISOString().slice(0, 10);
const daysAgo = (n) => isoDay(new Date(Date.now() - n * 86_400_000));

async function setStatus(source, ok, detail) {
  await db.query(
    `INSERT INTO store_import_status (source, ran_at, ok, detail) VALUES ($1, NOW(), $2, $3)
     ON CONFLICT (source) DO UPDATE SET ran_at = NOW(), ok = EXCLUDED.ok, detail = EXCLUDED.detail`,
    [source, ok, String(detail || "").slice(0, 500)]
  );
}

async function putMetric(day, platform, metric, value) {
  if (!Number.isFinite(Number(value))) return;
  await db.query(
    `INSERT INTO store_daily (day, platform, metric, value) VALUES ($1, $2, $3, $4)
     ON CONFLICT (day, platform, metric) DO UPDATE SET value = EXCLUDED.value`,
    [day, platform, metric.slice(0, 80), Number(value)]
  );
}

async function upsertReview(r) {
  await db.query(
    `INSERT INTO store_reviews (platform, review_id, created_at, rating, territory, lang, title, body, app_version, replied)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
     ON CONFLICT (platform, review_id) DO UPDATE SET
       rating = EXCLUDED.rating, title = EXCLUDED.title, body = EXCLUDED.body,
       app_version = COALESCE(EXCLUDED.app_version, store_reviews.app_version),
       replied = COALESCE(EXCLUDED.replied, store_reviews.replied)`,
    [r.platform, String(r.id).slice(0, 200), r.createdAt, r.rating, r.territory || null, r.lang || null,
     r.title ? String(r.title).slice(0, 300) : null, r.body ? String(r.body).slice(0, 4000) : null, r.version || null,
     typeof r.replied === "boolean" ? r.replied : null]
  );
}

// Minimal RFC 4180 parser (quoted fields, embedded commas/newlines) → array of objects.
function parseCsv(text, delimiter = ",") {
  const rows = [];
  let row = [], field = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else q = false; }
      else field += c;
    } else if (c === '"') q = true;
    else if (c === delimiter) { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field); field = "";
      if (row.length > 1 || row[0] !== "") rows.push(row);
      row = [];
    } else field += c;
  }
  if (field !== "" || row.length) { row.push(field); rows.push(row); }
  if (!rows.length) return [];
  const head = rows[0].map((h) => h.replace(/^﻿/, "").trim());
  return rows.slice(1).map((r) => Object.fromEntries(head.map((h, i) => [h, (r[i] ?? "").trim()])));
}

// Play bulk reports are UTF-16LE with BOM; ASC reports are gzip UTF-8 TSV.
function decodeText(buf) {
  if (buf[0] === 0x1f && buf[1] === 0x8b) buf = zlib.gunzipSync(buf);
  if (buf[0] === 0xff && buf[1] === 0xfe) return buf.slice(2).toString("utf16le");
  if (buf[0] === 0xfe && buf[1] === 0xff) return Buffer.from(buf.slice(2)).swap16().toString("utf16le");
  return buf.toString("utf8");
}

async function fetchJson(url, opts = {}) {
  const res = await fetch(url, { ...opts, signal: AbortSignal.timeout(30_000) });
  const text = await res.text();
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch { /* non-JSON */ }
  return { status: res.status, body, text };
}

// Google's APIs answer the odd request with a transient 5xx ("Internal error
// encountered.") or time out. Retry those with exponential backoff + jitter;
// every other status (4xx, quota 429) is returned at once for the caller.
const RETRY_STATUS = new Set([500, 502, 503, 504]);
let retrySleep = (ms) => new Promise((res) => setTimeout(res, ms));
async function fetchJsonRetry(url, opts = {}, { retries = 4, baseMs = 1000 } = {}) {
  for (let attempt = 0; ; attempt++) {
    let r = null, err = null;
    try { r = await fetchJson(url, opts); } catch (e) { err = e; } // timeout / network error
    const transient = err || RETRY_STATUS.has(r.status);
    if (!transient || attempt >= retries) {
      if (err) throw err;
      return { ...r, attempts: attempt + 1 };
    }
    await retrySleep(baseMs * 2 ** attempt * (0.75 + Math.random() * 0.5)); // ~1 s, 2 s, 4 s, 8 s
  }
}

// ── App Store Connect ─────────────────────────────────────────────────────────
function ascConfigured() {
  return !!(process.env.ASC_ISSUER_ID && process.env.ASC_KEY_ID && process.env.ASC_PRIVATE_KEY);
}

// Accepts PEM with real or escaped newlines, or the bare base64 body.
function ascPem() {
  const raw = process.env.ASC_PRIVATE_KEY.replace(/\\n/g, "\n").trim().replace(/^"|"$/g, "");
  const body = raw.replace(/-----(BEGIN|END)[A-Z ]*-----/g, "").replace(/\s+/g, "");
  return `-----BEGIN PRIVATE KEY-----\n${body.match(/.{1,64}/g).join("\n")}\n-----END PRIVATE KEY-----\n`;
}

function ascToken() {
  const now = Math.floor(Date.now() / 1000);
  return jwt.sign(
    { iss: process.env.ASC_ISSUER_ID, iat: now, exp: now + 900, aud: "appstoreconnect-v1" },
    ascPem(),
    { algorithm: "ES256", keyid: process.env.ASC_KEY_ID, header: { typ: "JWT" } }
  );
}

async function asc(pathOrUrl, opts = {}) {
  const url = pathOrUrl.startsWith("http") ? pathOrUrl : ASC_API + pathOrUrl;
  return fetchJson(url, {
    ...opts,
    headers: { Authorization: `Bearer ${ascToken()}`, "Content-Type": "application/json", ...(opts.headers || {}) },
  });
}

async function ascRaw(path) {
  const res = await fetch(ASC_API + path, {
    headers: { Authorization: `Bearer ${ascToken()}`, Accept: "application/a-gzip" },
    signal: AbortSignal.timeout(60_000),
  });
  return { status: res.status, buf: Buffer.from(await res.arrayBuffer()) };
}

const ascErr = (r) => `HTTP ${r.status}: ${(r.body?.errors?.[0]?.detail || r.text || "").slice(0, 200)}`;

// Public worldwide rating count + weighted average (stars-only ratings included —
// the ASC API only exposes written reviews). No credentials needed.
async function importIosRatings() {
  let count = 0, weighted = 0, failures = 0, live = null;
  for (const cc of STOREFRONTS) {
    try {
      const r = await fetchJson(`https://itunes.apple.com/lookup?id=${IOS_APP_ID}&country=${cc}`);
      const app = r.body?.results?.[0];
      if (!live && app?.version && app.currentVersionReleaseDate) live = { version: app.version, at: app.currentVersionReleaseDate };
      const n = Number(app?.userRatingCount || 0);
      if (n > 0) {
        count += n;
        weighted += n * Number(app.averageUserRating || 0);
        await putMetric(daysAgo(0), "ios", `ratings_cc:${cc.toUpperCase()}`, n);
      }
    } catch { failures++; }
    await sleep(3200); // the iTunes lookup API allows ~20 calls/min
  }
  if (failures > STOREFRONTS.length / 2) throw new Error(`${failures}/${STOREFRONTS.length} storefront lookups failed`);
  await putMetric(daysAgo(0), "ios", "rating_count_total", count);
  if (count) await putMetric(daysAgo(0), "ios", "rating_avg_total", (weighted / count).toFixed(3));
  // Installs that ran this version before Apple released it were App Review / TestFlight.
  const reviewers = live ? await require("./usage").classifyPrereleaseIos(live.version, live.at) : 0;
  return `${count} ratings across ${STOREFRONTS.length} storefronts${failures ? `, ${failures} lookups failed` : ""}` +
    (live ? ` · live ${live.version}${reviewers ? `, ${reviewers} pre-release install(s) → review` : ""}` : "");
}

async function importAscReviews() {
  let url = `/apps/${IOS_APP_ID}/customerReviews?limit=200&sort=-createdDate&include=response`;
  let n = 0;
  while (url) {
    const r = await asc(url);
    if (r.status !== 200) throw new Error(ascErr(r));
    for (const rev of r.body.data) {
      const a = rev.attributes;
      await upsertReview({ platform: "ios", id: rev.id, createdAt: a.createdDate, rating: a.rating,
        territory: a.territory, title: a.title, body: a.body,
        replied: !!rev.relationships?.response?.data });
      n++;
    }
    url = r.body.links?.next || null;
  }
  return `${n} written reviews`;
}

// Product Type Identifiers (Apple "Sales and Trends" guide): first-time
// downloads, re-downloads and updates of a free iOS/universal app.
const PTI_DOWNLOAD = new Set(["1", "1F", "1T", "F1", "1E", "1EP", "1EU"]);
const PTI_REDOWNLOAD = new Set(["3", "3F", "3T", "F3"]);
const PTI_UPDATE = new Set(["7", "7F", "7T", "F7"]);

async function importAscSales() {
  const vendor = process.env.ASC_VENDOR_NUMBER;
  if (!vendor) throw new Error("ASC_VENDOR_NUMBER not set");
  // Reports for day D are published on D+1; fill every missing day of the last 35.
  const { rows } = await db.query(
    `SELECT day::text FROM store_daily WHERE platform = 'ios' AND metric = 'downloads' AND day >= $1`, [daysAgo(35)]);
  const have = new Set(rows.map((r) => r.day));
  let imported = 0;
  for (let i = 35; i >= 1; i--) {
    const day = daysAgo(i);
    if (have.has(day) && i > 3) continue; // re-pull the last 3 days: Apple restates late units
    const q = new URLSearchParams({
      "filter[frequency]": "DAILY", "filter[reportType]": "SALES", "filter[reportSubType]": "SUMMARY",
      "filter[vendorNumber]": vendor, "filter[reportDate]": day, "filter[version]": "1_1",
    });
    const r = await ascRaw(`/salesReports?${q}`);
    if (r.status === 404) {
      // "There were no sales for the date specified" — a real zero, unless the
      // report simply isn't published yet (yesterday before ~noon PT).
      if (i > 1) await putMetric(day, "ios", "downloads", 0);
      continue;
    }
    if (r.status !== 200) throw new Error(`salesReports ${day}: HTTP ${r.status} ${decodeText(r.buf).slice(0, 200)}`);
    const sums = { downloads: 0, redownloads: 0, updates: 0 };
    const byCc = {};
    for (const row of parseCsv(decodeText(r.buf), "\t")) {
      if (row["Apple Identifier"] !== IOS_APP_ID) continue;
      const units = Number(row.Units) || 0;
      const pti = row["Product Type Identifier"];
      if (PTI_DOWNLOAD.has(pti)) {
        sums.downloads += units;
        const cc = row["Country Code"];
        if (cc) byCc[cc] = (byCc[cc] || 0) + units;
      } else if (PTI_REDOWNLOAD.has(pti)) sums.redownloads += units;
      else if (PTI_UPDATE.has(pti)) sums.updates += units;
    }
    for (const [m, v] of Object.entries(sums)) await putMetric(day, "ios", m, v);
    for (const [cc, v] of Object.entries(byCc)) await putMetric(day, "ios", `dl_cc:${cc}`, v);
    imported++;
  }
  return `${imported} daily reports`;
}

// ASC Analytics Reports: one ONGOING request per app delivers daily
// "App Downloads" reports with Source Type (search, browse, web referrer, app
// referrer, institutional) and Campaign (the ct= token in App Store links).
async function importAscAnalytics() {
  let r = await asc(`/apps/${IOS_APP_ID}/analyticsReportRequests?filter[accessType]=ONGOING`);
  if (r.status !== 200) throw new Error(ascErr(r));
  let reqId = r.body.data[0]?.id;
  if (!reqId) {
    r = await asc("/analyticsReportRequests", {
      method: "POST",
      body: JSON.stringify({ data: { type: "analyticsReportRequests", attributes: { accessType: "ONGOING" },
        relationships: { app: { data: { type: "apps", id: IOS_APP_ID } } } } }),
    });
    if (r.status !== 201) throw new Error(`create report request: ${ascErr(r)}`);
    return "ONGOING report request created — Apple delivers the first reports within ~48h";
  }
  r = await asc(`/analyticsReportRequests/${reqId}/reports?filter[category]=COMMERCE&limit=200`);
  if (r.status !== 200) throw new Error(ascErr(r));
  const report = r.body.data.find((x) => /download/i.test(x.attributes.name) && /standard/i.test(x.attributes.name));
  if (!report) return `no downloads report yet (have: ${r.body.data.map((x) => x.attributes.name).join(", ") || "none"})`;

  const done = new Set(JSON.parse((await db.getConfig("asc_analytics_done", "[]")) || "[]"));
  r = await asc(`/analyticsReports/${report.id}/instances?filter[granularity]=DAILY&limit=40`);
  if (r.status !== 200) throw new Error(ascErr(r));
  let processed = 0;
  for (const inst of r.body.data) {
    if (done.has(inst.id)) continue;
    const seg = await asc(`/analyticsReportInstances/${inst.id}/segments`);
    if (seg.status !== 200) throw new Error(ascErr(seg));
    const agg = {};
    for (const s of seg.body.data) {
      const file = await fetch(s.attributes.url, { signal: AbortSignal.timeout(60_000) });
      const rows = parseCsv(decodeText(Buffer.from(await file.arrayBuffer())), "\t");
      for (const row of rows) {
        if (row["App Apple Identifier"] && row["App Apple Identifier"] !== IOS_APP_ID) continue;
        if (row["Download Type"] && !/first/i.test(row["Download Type"])) continue;
        const day = row.Date;
        const n = Number(row.Counts || row.Count || 0);
        if (!day || !n) continue;
        const add = (k) => { agg[`${day}|${k}`] = (agg[`${day}|${k}`] || 0) + n; };
        if (row["Source Type"]) add(`src:${row["Source Type"]}`);
        if (row.Campaign && row.Campaign !== "-") add(`cmp:${row.Campaign}`);
        if (row["Source Info"] && /referrer/i.test(row["Source Type"] || "")) add(`ref:${row["Source Info"]}`);
      }
    }
    for (const [k, v] of Object.entries(agg)) {
      const [day, metric] = [k.slice(0, k.indexOf("|")), k.slice(k.indexOf("|") + 1)];
      await putMetric(day, "ios", metric, v);
    }
    done.add(inst.id);
    processed++;
  }
  await db.setConfig("asc_analytics_done", JSON.stringify([...done].slice(-200)));
  return `${processed} new daily instances of "${report.attributes.name}"`;
}

// ── Google Play ───────────────────────────────────────────────────────────────
function playSa() {
  const raw = process.env.PLAY_SERVICE_ACCOUNT_JSON;
  if (!raw) return null;
  // Stored base64-encoded: the private key's literal backslash-n escapes are refused by
  // scripts/remote-secret.sh (they once corrupted other secrets). Raw JSON also works.
  const text = raw.trim().startsWith("{") ? raw : Buffer.from(raw.trim(), "base64").toString("utf8");
  try { return JSON.parse(text); } catch { throw new Error("PLAY_SERVICE_ACCOUNT_JSON is not valid (base64) JSON"); }
}

const PLAY_SCOPES = "https://www.googleapis.com/auth/androidpublisher https://www.googleapis.com/auth/devstorage.read_only https://www.googleapis.com/auth/playdeveloperreporting";
const GSC_SCOPE = "https://www.googleapis.com/auth/webmasters.readonly";

// One cached token per scope set: Search Console is asked for on its own, so a
// missing Search Console grant can never break the Play feeds.
const googleTokens = new Map();
async function googleAccessToken(sa, scope = PLAY_SCOPES) {
  const cached = googleTokens.get(scope);
  if (cached && cached.exp > Date.now() + 60_000) return cached.value;
  const now = Math.floor(Date.now() / 1000);
  const assertion = jwt.sign({
    iss: sa.client_email, aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600, scope,
  }, sa.private_key, { algorithm: "RS256" });
  const r = await fetchJson("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }),
  });
  if (r.status !== 200) throw new Error(`Google OAuth: HTTP ${r.status} ${r.text.slice(0, 200)}`);
  googleTokens.set(scope, { value: r.body.access_token, exp: Date.now() + r.body.expires_in * 1000 });
  return r.body.access_token;
}

async function importPlayReviews() {
  const sa = playSa();
  if (!sa) throw new Error("PLAY_SERVICE_ACCOUNT_JSON not set");
  const token = await googleAccessToken(sa);
  let next = "", n = 0;
  do {
    const r = await fetchJson(`https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${ANDROID_PACKAGE}/reviews?maxResults=100${next ? `&token=${encodeURIComponent(next)}` : ""}`,
      { headers: { Authorization: `Bearer ${token}` } });
    if (r.status !== 200) throw new Error(`reviews.list: HTTP ${r.status} ${r.text.slice(0, 200)}`);
    for (const rev of r.body?.reviews || []) {
      const c = rev.comments?.find((x) => x.userComment)?.userComment;
      if (!c) continue;
      await upsertReview({ platform: "android", id: rev.reviewId,
        createdAt: new Date(Number(c.lastModified.seconds) * 1000), rating: c.starRating,
        lang: c.reviewerLanguage, body: c.text, version: c.appVersionName,
        replied: !!rev.comments?.some((x) => x.developerComment) });
      n++;
    }
    next = r.body?.tokenPagination?.nextPageToken || "";
  } while (next);
  return `${n} reviews from the last 7 days`;
}

async function gcsList(token, bucket, prefix) {
  const out = [];
  let pageToken = "";
  do {
    const r = await fetchJson(`https://storage.googleapis.com/storage/v1/b/${bucket}/o?prefix=${encodeURIComponent(prefix)}${pageToken ? `&pageToken=${pageToken}` : ""}`,
      { headers: { Authorization: `Bearer ${token}` } });
    if (r.status !== 200) throw new Error(`GCS list ${prefix}: HTTP ${r.status} ${r.text.slice(0, 200)}`);
    out.push(...(r.body.items || []).map((i) => i.name));
    pageToken = r.body.nextPageToken || "";
  } while (pageToken);
  return out;
}

async function gcsGet(token, bucket, name) {
  const res = await fetch(`https://storage.googleapis.com/storage/v1/b/${bucket}/o/${encodeURIComponent(name)}?alt=media`,
    { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(60_000) });
  if (res.status !== 200) throw Object.assign(new Error(`GCS get ${name}: HTTP ${res.status}`), { status: res.status });
  return decodeText(Buffer.from(await res.arrayBuffer()));
}

const num = (v) => { const n = Number(String(v || "").replace(/,/g, "")); return Number.isFinite(n) ? n : null; };

// Columns of stats/installs/installs_<pkg>_<yyyymm>_overview.csv (checked 2026-12-13):
//   "Daily User Installs"  = users installing for the first time on any device —
//                            Play Console's "User acquisitions". Reinstalls by the
//                            same Google account do not count. → `downloads`
//   "Install events"       = every install incl. reinstalls and extra devices → `install_events`
//   "Total User Installs" and "Daily Device Upgrades" are 0 on every row Play
//   exports for this app (they are not filled any more), so they are ignored;
//   the lifetime total is the running sum of Daily User Installs.
// app_version.csv: the first day a versionCode has Daily User Installs is the day
// real users got it from the store. Installs we saw on that build earlier were
// Play's reviewers and pre-launch robots (lib/usage.js signal E).
async function importPlayInstalls(token, bucket) {
  const notes = [];
  const names = await gcsList(token, bucket, `stats/installs/installs_${ANDROID_PACKAGE}_`);
  const overview = names.filter((n) => /_\d{6}_overview\.csv$/.test(n)).sort();
  if (!overview.length) return { notes: ["no Play installs report yet"], info: "" };
  let total = 0, lastDay = null;
  for (const name of overview) {
    const rows = parseCsv(await gcsGet(token, bucket, name)).filter((r) => r.Date).sort((a, b) => a.Date.localeCompare(b.Date));
    for (const row of rows) {
      const users = num(row["Daily User Installs"]) || 0;
      total += users;
      const pairs = { downloads: users, install_events: row["Install events"], uninstalls: row["Daily User Uninstalls"],
        active_devices: row["Active Device Installs"], updates: row["Update events"], installs_total: total };
      for (const [m, v] of Object.entries(pairs)) if (num(v) !== null) await putMetric(row.Date, "android", m, num(v));
      lastDay = row.Date;
    }
  }
  const publicSince = {};
  for (const name of names.filter((n) => /_\d{6}_app_version\.csv$/.test(n)).sort()) {
    try {
      for (const row of parseCsv(await gcsGet(token, bucket, name))) {
        const code = num(row["App Version Code"]);
        if (!row.Date || !code || !(num(row["Daily User Installs"]) > 0)) continue;
        if (!publicSince[code] || row.Date < publicSince[code]) publicSince[code] = row.Date;
      }
    } catch (e) { notes.push(e.message); }
  }
  for (const [code, day] of Object.entries(publicSince)) await putMetric(day, "android", `public_since:${code}`, Number(code));
  const firstDay = overview[0].match(/_(\d{4})(\d{2})_overview/).slice(1).join("-") + "-01";
  const moved = await require("./usage").classifyUnreleasedAndroid(publicSince, firstDay, lastDay);
  return { notes, info: ` · Play users ${total} lifetime to ${lastDay}${moved ? `, ${moved} installs seen before their build was public → review/test` : ""}` };
}

// Both review feeds must give a review the same key, or it is stored (and
// counted) twice: the API has reviewId, the monthly file only a Console link
// that carries it (…/review-details?reviewId=<id>&…). Star-only rows have no link.
function bulkReviewId(link, millis, rating) {
  const m = /[?&]reviewid=([^&#]+)/i.exec(link || "");
  return m ? decodeURIComponent(m[1]) : link || `bulk:${millis}:${rating}`;
}

// Ratings + reviews reports: every month Play has written, every run, so a
// missed week or a late connection loses nothing (the reviews API only reaches
// back 7 days; store_reviews keeps rows for good). Play creates these files only
// with the first rating / review, so "no file" is a fact about the app, not an
// error: the number of files is stored (report_files:*) and the panel says so.
async function importPlayRatingReports(token, bucket) {
  const notes = [], found = {};
  for (const [kind, prefix, match] of [
    ["ratings", `stats/ratings/ratings_${ANDROID_PACKAGE}_`, /_\d{6}_overview\.csv$/],
    ["reviews", `reviews/reviews_${ANDROID_PACKAGE}_`, /_\d{6}\.csv$/],
  ]) {
    let names;
    try { names = (await gcsList(token, bucket, prefix)).filter((n) => match.test(n)).sort(); }
    catch (e) { notes.push(e.message); continue; } // unknown, so nothing is stored as "none"
    found[kind] = names.length;
    await putMetric(daysAgo(0), "android", `report_files:${kind}`, names.length);
    for (const name of names) {
      try {
        for (const row of parseCsv(await gcsGet(token, bucket, name))) {
          if (kind === "ratings") { // daily + cumulative average; Play exports no rating count
            if (!row.Date) continue;
            if (num(row["Total Average Rating"])) await putMetric(row.Date, "android", "rating_avg_total", num(row["Total Average Rating"]));
            if (num(row["Daily Average Rating"])) await putMetric(row.Date, "android", "rating_avg_day", num(row["Daily Average Rating"]));
            continue;
          }
          const rating = num(row["Star Rating"]);
          const millis = num(row["Review Submit Millis Since Epoch"]);
          if (!rating || !millis) continue;
          await upsertReview({ platform: "android", id: bulkReviewId(row["Review Link"], millis, rating),
            createdAt: new Date(millis), rating, lang: row["Reviewer Language"], title: row["Review Title"],
            body: row["Review Text"], version: row["App Version Name"],
            replied: row["Developer Reply Text"] !== undefined ? !!row["Developer Reply Text"] : undefined });
        }
      } catch (e) { notes.push(e.message); }
    }
  }
  const info = Object.entries(found).map(([k, n]) => `${k}: ${n ? `${n} months` : "no Play report yet"}`).join(", ");
  return { notes, info };
}

// Store-listing acquisitions and visitors per traffic source / UTM campaign.
// stats/store_performance replaced acquisition/retained_installers, which Play
// no longer writes. With few installs Play reports every source as "Other".
async function importPlayStorePerformance(token, bucket) {
  const names = (await gcsList(token, bucket, `stats/store_performance/store_performance_${ANDROID_PACKAGE}_`))
    .filter((n) => /_traffic_source\.csv$/.test(n));
  const agg = {};
  const add = (day, label, n) => { if (n) agg[`${day}|${label}`] = (agg[`${day}|${label}`] || 0) + n; };
  for (const name of names) {
    for (const row of parseCsv(await gcsGet(token, bucket, name))) {
      if (!row.Date) continue;
      const got = num(row["Store listing acquisitions"]);
      add(row.Date, `src:${row["Traffic source"] || "Other"}`, got);
      const utm = [row["UTM source"], row["UTM campaign"]].filter((v) => v && v !== "Other");
      if (utm.length) add(row.Date, `cmp:${utm.join("/")}`, got);
      add(row.Date, "listing_visitors", num(row["Store listing visitors"]));
    }
  }
  for (const [k, v] of Object.entries(agg)) { const i = k.indexOf("|"); await putMetric(k.slice(0, i), "android", k.slice(i + 1), v); }
}

async function importPlayReports() {
  const sa = playSa();
  if (!sa) throw new Error("PLAY_SERVICE_ACCOUNT_JSON not set");
  const bucket = (process.env.PLAY_REPORTS_BUCKET || "").replace(/^gs:\/\//, "").replace(/\/.*$/, "");
  if (!bucket) throw new Error("PLAY_REPORTS_BUCKET not set");
  const token = await googleAccessToken(sa);
  const notes = [];
  let installsInfo = "", ratingsInfo = "", failed = 0;
  try { const r = await importPlayInstalls(token, bucket); notes.push(...r.notes); installsInfo = r.info; } catch (e) { failed++; notes.push(e.message); }
  const rr = await importPlayRatingReports(token, bucket);
  notes.push(...rr.notes); ratingsInfo = rr.info; if (!rr.info) failed++;
  try { await importPlayStorePerformance(token, bucket); } catch (e) { failed++; notes.push(e.message); }
  if (failed === 3) throw new Error(notes.slice(0, 3).join(" | ")); // nothing worked: no access
  return (notes.length ? `partial: ${notes.slice(0, 2).join(" | ")} · ` : "") + ratingsInfo + installsInfo;
}

// Play's production track: anything newer than its highest versionCode ran only
// on the alpha track or on Play's pre-launch robots, so installs first seen on
// such a build are moved to `test` (lib/usage.js signal D). Read-only: the edit
// is opened to read the track and deleted again, never committed.
async function importPlayTracks() {
  const sa = playSa();
  if (!sa) throw new Error("PLAY_SERVICE_ACCOUNT_JSON not set");
  const token = await googleAccessToken(sa);
  const headers = { Authorization: `Bearer ${token}` };
  const base = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${ANDROID_PACKAGE}/edits`;
  const edit = await fetchJson(base, { method: "POST", headers });
  if (edit.status !== 200) throw new Error(`edits.insert: HTTP ${edit.status} ${edit.text.slice(0, 200)}`);
  try {
    const t = await fetchJson(`${base}/${edit.body.id}/tracks/production`, { headers });
    if (t.status !== 200) throw new Error(`tracks.get production: HTTP ${t.status} ${t.text.slice(0, 200)}`);
    const codes = (t.body.releases || [])
      .filter((r) => ["completed", "inProgress", "halted"].includes(r.status))
      .flatMap((r) => r.versionCodes || []).map(Number).filter(Number.isFinite);
    if (!codes.length) return "no production release";
    const max = Math.max(...codes);
    const moved = await require("./usage").classifyPrereleaseAndroid(max);
    return `production up to ${max}; ${moved} pre-release installs moved to test`;
  } finally {
    await fetch(`${base}/${edit.body.id}`, { method: "DELETE", headers, signal: AbortSignal.timeout(30_000) }).catch(() => {});
  }
}

// Public Google Play listing: the store's own rating total, average and 1–5★
// histogram (the APIs expose neither the count nor the histogram). Parsed
// strictly: the JSON-LD SoftwareApplication block must be present or the run
// fails loudly instead of storing a wrong number. Play shows no aggregate
// rating until an app has enough ratings: that is "unknown" (count null, nothing
// stored), neither 0 nor an error.
function parsePlayListing(html) {
  const blocks = [...html.matchAll(/<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)]
    .map((m) => { try { return JSON.parse(m[1]); } catch { return null; } })
    .filter((j) => j && j["@type"] === "SoftwareApplication");
  if (!blocks.length) throw new Error("Play listing format changed: no SoftwareApplication JSON-LD");
  const agg = blocks[0].aggregateRating;
  const histogram = {};
  for (const m of html.matchAll(/aria-label="([\d,.]+) reviews? for star rating ([1-5])"/g)) {
    histogram[m[2]] = Number(m[1].replace(/[,.]/g, ""));
  }
  // Installs: the visible "10+ Downloads" bucket, and the page data's
  // ["10+",10,16] triple (bucket, bucket floor, exact install count). Only the
  // triple whose label matches the visible bucket is trusted.
  let installs = null;
  const shown = html.match(/>([\d,.]+[KMB]?\+)<\/div><div[^>]*>Downloads</);
  if (shown) {
    const label = shown[1].replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const exact = html.match(new RegExp(`"${label}",(\\d+),(\\d+)`));
    installs = { bucket: shown[1], min: exact ? Number(exact[1]) : null, exact: exact ? Number(exact[2]) : null };
  }
  return {
    name: blocks[0].name,
    count: agg ? Number(agg.ratingCount) : null,
    avg: agg ? Number(agg.ratingValue) : null,
    histogram,
    installs,
  };
}

async function playReportsOk() {
  const { rows } = await db.query(
    `SELECT ok FROM store_import_status WHERE source = 'play_reports' AND ran_at > NOW() - interval '1 day'`);
  return rows.length > 0 && rows[0].ok === true;
}

async function importPlayListing() {
  const res = await fetch(`https://play.google.com/store/apps/details?id=${ANDROID_PACKAGE}&hl=en&gl=US`, {
    headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0 Safari/537.36", "Accept-Language": "en-US" },
    signal: AbortSignal.timeout(30_000),
  });
  if (res.status !== 200) throw new Error(`Play listing HTTP ${res.status}`);
  const r = parsePlayListing(await res.text());
  const day = daysAgo(0);
  if (r.count !== null) await putMetric(day, "android", "rating_count_total", r.count);
  if (r.avg !== null) await putMetric(day, "android", "rating_avg_total", r.avg);
  for (const [star, n] of Object.entries(r.histogram)) await putMetric(day, "android", `hist:${star}`, n);
  let inst = "no public install count";
  if (r.installs && r.installs.exact != null) {
    await putMetric(day, "android", "installs_public", r.installs.exact);
    // Without the Play bulk reports (exact daily installs) the public count is
    // the best source: lifetime total, and its growth since the previous
    // snapshot = downloads for today. Bulk reports own both, but only once they
    // actually import: a configured bucket that answers 403 must not leave the
    // dashboard without any Android downloads (play_reports runs first).
    if (!(await playReportsOk())) {
      await putMetric(day, "android", "installs_total", r.installs.exact);
      const { rows } = await db.query(
        `SELECT value FROM store_daily WHERE platform = 'android' AND metric = 'installs_public' AND day < $1
          ORDER BY day DESC LIMIT 1`, [day]);
      if (rows.length) await putMetric(day, "android", "downloads", Math.max(0, r.installs.exact - Number(rows[0].value)));
    }
    inst = `${r.installs.exact} installs (${r.installs.bucket})`;
  } else if (r.installs) inst = `installs ${r.installs.bucket}`;
  return (r.count
    ? `${r.count} ratings, ★${r.avg.toFixed(2)}`
    : "Play shows no public rating yet") + ` · ${inst}`;
}

// ── Android vitals: Play Developer Reporting API ──────────────────────────────
// Daily crash + ANR rates (the Play Console "Android vitals" numbers), same
// service account as the reviews feed. Needs the API enabled once in the
// service account's Google Cloud project.
async function playVitalsQuery(token, set, metrics) {
  const base = `https://playdeveloperreporting.googleapis.com/v1beta1/apps/${ANDROID_PACKAGE}/${set}`;
  const meta = await fetchJson(base, { headers: { Authorization: `Bearer ${token}` } });
  if (meta.status === 403 && /has not been used|is disabled/.test(meta.text)) {
    const m = meta.text.match(/project[= ](\d+)/);
    throw new Error(`Play Developer Reporting API is off — enable it: https://console.developers.google.com/apis/api/playdeveloperreporting.googleapis.com/overview${m ? `?project=${m[1]}` : ""}`);
  }
  if (meta.status !== 200) throw new Error(`${set}: HTTP ${meta.status} ${meta.text.slice(0, 160)}`);
  const fresh = (meta.body.freshnessInfo?.freshnesses || []).find((f) => f.aggregationPeriod === "DAILY");
  if (!fresh) return [];
  const end = fresh.latestEndTime;
  const startDate = new Date(Date.UTC(end.year, end.month - 1, end.day) - 30 * 86_400_000);
  const r = await fetchJson(`${base}:query`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      timelineSpec: {
        aggregationPeriod: "DAILY",
        startTime: { year: startDate.getUTCFullYear(), month: startDate.getUTCMonth() + 1, day: startDate.getUTCDate(), timeZone: end.timeZone },
        endTime: end,
      },
      metrics,
      pageSize: 100,
    }),
  });
  if (r.status !== 200) throw new Error(`${set}:query HTTP ${r.status} ${r.text.slice(0, 160)}`);
  return r.body.rows || [];
}

async function importPlayVitals() {
  const sa = playSa();
  const token = await googleAccessToken(sa);
  let days = 0;
  const sets = [
    ["crashRateMetricSet", { crashRate: "crash_rate", userPerceivedCrashRate: "crash_rate_user", distinctUsers: "vitals_users" }],
    ["anrRateMetricSet", { anrRate: "anr_rate", userPerceivedAnrRate: "anr_rate_user" }],
  ];
  for (const [set, map] of sets) {
    const rows = await playVitalsQuery(token, set, Object.keys(map));
    for (const row of rows) {
      const t = row.startTime;
      const day = `${t.year}-${String(t.month).padStart(2, "0")}-${String(t.day).padStart(2, "0")}`;
      for (const m of row.metrics || []) {
        const v = m.decimalValue?.value;
        if (map[m.metric] && v != null) await putMetric(day, "android", map[m.metric], Number(v));
      }
    }
    days = Math.max(days, rows.length);
  }
  return days ? `${days} days of crash + ANR rates` : "no vitals yet (Play reports them once enough users are active)";
}

// ── Web traffic: Cloudflare zone analytics (GraphQL) ──────────────────────────
// Everything that reached lalabuba.com at the edge — humans AND bots, before
// first-party tracking existed — so it complements (not replaces) the beacon.
// Needs an API token with Zone → Analytics → Read for the lalabuba.com zone.
async function importCfTraffic() {
  const headers = { Authorization: `Bearer ${process.env.CF_ANALYTICS_TOKEN}`, "Content-Type": "application/json" };
  let zone = process.env.CF_ZONE_ID;
  if (!zone) {
    const z = await fetchJson("https://api.cloudflare.com/client/v4/zones?name=lalabuba.com", { headers });
    zone = z.body?.result?.[0]?.id;
    if (!zone) throw new Error("token cannot see the lalabuba.com zone (needs Zone → Analytics → Read, or set CF_ZONE_ID)");
  }
  const query = `query($zone: String!, $from: Date!, $to: Date!) { viewer { zones(filter: { zoneTag: $zone }) {
    httpRequests1dGroups(limit: 40, orderBy: [date_ASC], filter: { date_geq: $from, date_leq: $to }) {
      dimensions { date }
      sum { requests pageViews cachedRequests threats countryMap { clientCountryName requests } }
      uniq { uniques } } } } }`;
  const r = await fetchJson("https://api.cloudflare.com/client/v4/graphql", {
    method: "POST", headers,
    body: JSON.stringify({ query, variables: { zone, from: daysAgo(30), to: daysAgo(0) } }),
  });
  if (r.status !== 200 || r.body?.errors?.length) {
    throw new Error(`Cloudflare GraphQL: ${r.status} ${(r.body?.errors || []).map((e) => e.message).join("; ").slice(0, 200)}`);
  }
  const groups = r.body.data.viewer.zones[0]?.httpRequests1dGroups || [];
  for (const g of groups) {
    const day = g.dimensions.date;
    await putMetric(day, "web", "cf_requests", g.sum.requests);
    await putMetric(day, "web", "cf_pageviews", g.sum.pageViews);
    await putMetric(day, "web", "cf_cached", g.sum.cachedRequests);
    await putMetric(day, "web", "cf_threats", g.sum.threats);
    await putMetric(day, "web", "cf_uniques", g.uniq.uniques);
    for (const c of g.sum.countryMap || []) {
      if (c.clientCountryName) await putMetric(day, "web", `cf_cc:${c.clientCountryName}`, c.requests);
    }
  }
  return `${groups.length} days of edge traffic`;
}

// ── Google Search Console (read-only) ───────────────────────────────────────
// Same service account as Play, given "Restricted" access to the lalabuba.com
// property (docs/STATS-SEARCH-CONSOLE.md). Scope webmasters.readonly: it reads
// search performance and inspects URLs, never changes anything.
const SITE_HOST = "lalabuba.com";
const GSC_INSPECT_PER_RUN = 500;   // of the API's 2,000/day; ~3,200 URLs → a full pass in a week
const GSC_INSPECT_WORKERS = 6;  // each inspection takes ~6 s; 6 in flight ≈ 500 URLs in ~10 min
const GSC_MAX_FAILED_IN_A_ROW = 5; // Google is down rather than flaky: stop, try again tomorrow

async function gscSite(token, sa) {
  const r = await fetchJsonRetry("https://www.googleapis.com/webmasters/v3/sites", { headers: { Authorization: `Bearer ${token}` } });
  if (r.status === 403 && /has not been used|is disabled/i.test(r.text)) {
    const m = /project[= ](\d+)/.exec(r.text);
    throw new Error(`Search Console API is off: enable it at https://console.developers.google.com/apis/api/searchconsole.googleapis.com/overview${m ? `?project=${m[1]}` : ""}`);
  }
  if (r.status !== 200) throw new Error(`Search Console sites: HTTP ${r.status} ${r.text.slice(0, 200)}`);
  const sites = (r.body?.siteEntry || []).filter((x) => x.permissionLevel !== "siteUnverifiedUser");
  const want = process.env.GSC_SITE_URL;
  const site = (want && sites.find((x) => x.siteUrl === want))
    || sites.find((x) => x.siteUrl === `sc-domain:${SITE_HOST}`)
    || sites.find((x) => x.siteUrl.replace(/\/+$/, "") === `https://${SITE_HOST}`);
  if (!site) throw new Error(`no access to the ${SITE_HOST} property yet: add ${sa.client_email} in Search Console → Settings → Users and permissions (Restricted)`);
  return site.siteUrl;
}

async function importSearchConsole() {
  const sa = playSa();
  if (!sa) throw new Error("PLAY_SERVICE_ACCOUNT_JSON not set");
  const token = await googleAccessToken(sa, GSC_SCOPE);
  const site = await gscSite(token, sa);
  const auth = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };

  // Performance per page and day, last 30 days (fresh days included; later nights
  // overwrite them as Google finalises the numbers).
  let rows = 0;
  for (let startRow = 0; ; startRow += 25_000) {
    const r = await fetchJsonRetry(`https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(site)}/searchAnalytics/query`, {
      method: "POST", headers: auth,
      body: JSON.stringify({ startDate: daysAgo(30), endDate: daysAgo(0), dimensions: ["date", "page"], dataState: "all", rowLimit: 25_000, startRow }),
    });
    if (r.status !== 200) throw new Error(`Search Analytics: HTTP ${r.status} ${r.text.slice(0, 200)}`);
    const list = r.body?.rows || [];
    for (const x of list) {
      await db.query(
        `INSERT INTO gsc_pages (day, page, clicks, impressions, position_sum) VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (day, page) DO UPDATE SET clicks = EXCLUDED.clicks, impressions = EXCLUDED.impressions, position_sum = EXCLUDED.position_sum`,
        [x.keys[0], String(x.keys[1]).slice(0, 500), Math.round(x.clicks), Math.round(x.impressions), x.position * x.impressions]);
    }
    rows += list.length;
    if (list.length < 25_000) break;
  }

  // Index status: the sitemap URLs never checked or checked longest ago first.
  const urls = await require("./sitemap").sitemapUrlsAsync();
  const { rows: seen } = await db.query("SELECT page, checked_at FROM gsc_index");
  const at = new Map(seen.map((x) => [x.page, new Date(x.checked_at).getTime()]));
  const queue = urls.slice().sort((a, b) => (at.get(a) || 0) - (at.get(b) || 0)).slice(0, GSC_INSPECT_PER_RUN);
  // A few requests in flight (each takes seconds); stays far below the 600/min limit.
  // A URL that still answers 5xx after the retries is skipped (it stays first in
  // the queue for the next night); only a run of them, or a 4xx, stops the run.
  let inspected = 0, skipped = 0, retried = 0, failedInARow = 0, quota = false, failure = null;
  const next = queue.slice();
  const worker = async () => {
    while (next.length && !quota && !failure) {
      const url = next.shift();
      let r;
      try {
        r = await fetchJsonRetry("https://searchconsole.googleapis.com/v1/urlInspection/index:inspect", {
          method: "POST", headers: auth, body: JSON.stringify({ inspectionUrl: url, siteUrl: site }),
        });
      } catch (e) {
        r = { status: 0, text: e.message, attempts: 5 };
      }
      if (r.attempts > 1) retried++;
      if (r.status === 429) { quota = true; break; }   // daily quota: carry on tomorrow
      if (r.status === 0 || RETRY_STATUS.has(r.status)) {
        skipped++;
        if (++failedInARow >= GSC_MAX_FAILED_IN_A_ROW) failure = `URL Inspection: HTTP ${r.status || "error"} ${String(r.text).slice(0, 200)} (${failedInARow} URLs in a row)`;
        continue;
      }
      if (r.status !== 200) { failure = `URL Inspection: HTTP ${r.status} ${r.text.slice(0, 200)}`; break; }
      failedInARow = 0;
      const st = r.body?.inspectionResult?.indexStatusResult || {};
      await db.query(
        `INSERT INTO gsc_index (page, checked_at, verdict, coverage, last_crawl) VALUES ($1, NOW(), $2, $3, $4)
         ON CONFLICT (page) DO UPDATE SET checked_at = NOW(), verdict = EXCLUDED.verdict, coverage = EXCLUDED.coverage, last_crawl = EXCLUDED.last_crawl`,
        [url, st.verdict || null, st.coverageState || null, st.lastCrawlTime || null]);
      inspected++;
      await new Promise((res) => setTimeout(res, 150));
    }
  };
  await Promise.all(Array.from({ length: GSC_INSPECT_WORKERS }, worker));
  if (failure && !inspected) throw new Error(failure);
  return `${rows} page-days, ${inspected} of ${urls.length} sitemap URLs inspected (${site})${retried ? `; ${retried} retried after a 5xx` : ""}${skipped ? `; ${skipped} skipped (5xx after retries)` : ""}${quota ? "; daily quota reached" : ""}${failure ? "; stopped: " + failure : ""}`;
}

// Search terms (query × page × country, web + image search) and the SEO work
// list built from them — lib/search-terms.js. Same read-only property access.
async function importSearchTerms() {
  const sa = playSa();
  if (!sa) throw new Error("PLAY_SERVICE_ACCOUNT_JSON not set");
  const token = await googleAccessToken(sa, GSC_SCOPE);
  const site = await gscSite(token, sa);
  const terms = require("./search-terms");
  const imported = await terms.importQueries({ site, fetchJson: fetchJsonRetry,
    auth: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" } });
  return `${imported}; ${await terms.buildWorklist()}`;
}

// ── orchestration ─────────────────────────────────────────────────────────────
const SOURCES = [
  { id: "play_reviews", needs: () => !!process.env.PLAY_SERVICE_ACCOUNT_JSON || "PLAY_SERVICE_ACCOUNT_JSON", run: importPlayReviews },
  { id: "search_console", needs: () => !!process.env.PLAY_SERVICE_ACCOUNT_JSON || "PLAY_SERVICE_ACCOUNT_JSON", run: importSearchConsole },
  { id: "search_terms", needs: () => !!process.env.PLAY_SERVICE_ACCOUNT_JSON || "PLAY_SERVICE_ACCOUNT_JSON", run: importSearchTerms },
  { id: "play_tracks", needs: () => !!process.env.PLAY_SERVICE_ACCOUNT_JSON || "PLAY_SERVICE_ACCOUNT_JSON", run: importPlayTracks },
  { id: "play_reports", needs: () => !!(process.env.PLAY_SERVICE_ACCOUNT_JSON && process.env.PLAY_REPORTS_BUCKET) || "PLAY_SERVICE_ACCOUNT_JSON + PLAY_REPORTS_BUCKET", run: importPlayReports },
  { id: "asc_reviews", needs: () => ascConfigured() || "ASC_ISSUER_ID + ASC_KEY_ID + ASC_PRIVATE_KEY", run: importAscReviews },
  { id: "asc_sales", needs: () => (ascConfigured() && !!process.env.ASC_VENDOR_NUMBER) || "ASC key + ASC_VENDOR_NUMBER", run: importAscSales },
  { id: "asc_analytics", needs: () => ascConfigured() || "ASC key (Admin role)", run: importAscAnalytics },
  { id: "ios_ratings", needs: () => true, run: importIosRatings },
  { id: "play_listing", needs: () => true, run: importPlayListing },
  { id: "play_vitals", needs: () => !!process.env.PLAY_SERVICE_ACCOUNT_JSON || "PLAY_SERVICE_ACCOUNT_JSON", run: importPlayVitals },
  { id: "cf_traffic", needs: () => !!process.env.CF_ANALYTICS_TOKEN || "CF_ANALYTICS_TOKEN (Cloudflare API token: Zone → Analytics → Read)", run: importCfTraffic },
  // Before the digest, so its numbers leave scripted browsers out.
  { id: "web_bots", needs: () => true, run: async () => `${await require("./usage").classifyScriptedWeb()} scripted web visitors moved to bot` },
  // Last: the digest reads what the imports above just wrote.
  { id: "monday_digest", needs: () => !!process.env.BREVO_API_KEY || "BREVO_API_KEY", run: sendMondayDigest },
];

// Monday digest (owner, 2026-12-19): after Monday's nightly import, the last
// complete week vs the one before goes to the admin alert inbox. Once per week:
// the sent week is kept in this source's status detail, so a second run on the
// same Monday (boot catch-up, ↻ Store import) does not send it again.
async function sendMondayDigest({ now = new Date(), send } = {}) {
  const { digest, _mondayOf } = require("./stats-extra");
  const week = _mondayOf(new Date(_mondayOf(now).getTime() - 7 * 86_400_000)).toISOString().slice(0, 10);
  const { rows } = await db.query("SELECT detail FROM store_import_status WHERE source = 'monday_digest'");
  const prev = rows[0]?.detail || "";
  if (prev.startsWith(`sent for week ${week}`)) return prev;
  if (now.getUTCDay() !== 1) return `${prev.startsWith("sent for week") ? prev.split(" · ")[0] + " · " : ""}next: Monday`;
  const d = await digest("traffic = 'human'", now);
  const r = await (send || require("./email").sendAdminAlert)(`Lalabuba week ${d.period}`, d.text);
  if (!r || r.ok === false) throw new Error("email not sent");
  return `sent for week ${week}`;
}

let running = false;

async function runAll({ only } = {}) {
  if (running) return { skipped: "already running" };
  running = true;
  const client = await db.getPool().connect();
  try {
    const { rows } = await client.query("SELECT pg_try_advisory_lock($1) AS got", [LOCK_ID]);
    if (!rows[0].got) return { skipped: "another replica is importing" };
    const results = {};
    try {
      for (const s of SOURCES) {
        if (only && !only.includes(s.id)) continue;
        const ready = s.needs();
        if (ready !== true) { await setStatus(s.id, false, `not configured — needs ${ready}`); results[s.id] = "not configured"; continue; }
        try {
          const detail = await s.run();
          await setStatus(s.id, true, detail);
          results[s.id] = detail;
        } catch (err) {
          console.error(`[store-import] ${s.id}:`, err.message);
          await setStatus(s.id, false, err.message);
          results[s.id] = `error: ${err.message}`;
        }
      }
    } finally {
      await client.query("SELECT pg_advisory_unlock($1)", [LOCK_ID]);
    }
    console.log("[store-import] done", JSON.stringify(results));
    return results;
  } finally {
    client.release();
    running = false;
  }
}

// Daily at 04:30 UTC; also once ~2 min after boot if the last run is >20h old
// (deploys must not skip a night, and must not re-import on every restart).
function start() {
  const scheduleNext = () => {
    const now = new Date();
    const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 4, 30));
    if (next <= now) next.setUTCDate(next.getUTCDate() + 1);
    setTimeout(() => { runAll().catch(() => {}).finally(scheduleNext); }, next - now);
  };
  scheduleNext();
  setTimeout(async () => {
    try {
      const { rows } = await db.query("SELECT MAX(ran_at) AS last FROM store_import_status");
      const last = rows[0]?.last ? new Date(rows[0].last).getTime() : 0;
      if (Date.now() - last > 20 * 3600_000) await runAll();
    } catch (err) { console.error("[store-import] boot check:", err.message); }
  }, 2 * 60_000);
}

module.exports = { runAll, start, SOURCES, _sendMondayDigest: sendMondayDigest, _importPlayInstalls: importPlayInstalls, _importPlayRatingReports: importPlayRatingReports, _importPlayStorePerformance: importPlayStorePerformance, _bulkReviewId: bulkReviewId, _parseCsv: parseCsv, _decodeText: decodeText, _parsePlayListing: parsePlayListing,
  _fetchJsonRetry: fetchJsonRetry, _setRetrySleep: (fn) => { retrySleep = fn; } };
