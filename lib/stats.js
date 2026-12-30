"use strict";
// Aggregations behind GET /api/admin/stats (rendered by lib/render-admin-stats.js).
// All days are UTC. `platform` filters every section: all | web | ios | android.
// `traffic` = human (default) counts people only; all counts every row, so what
// the default leaves out (bots, store review, test devices, ...) can be inspected.
// `bucket` = day | week | month groups the charts and the activity table.
// "app" rows are native requests from builds older than 1.0.24 that sent no
// X-Platform header and no verifiable App Check token.

const db = require("./db");
const authStats = require("./auth-stats");
const rateLimit = require("./rate-limit");
const { getSecurityConfig } = require("./security-config");

// Periods: rolling (today, 7d, 30d, 90d, 12m — ending today), calendar (day, week =
// Mon–Sun, month — around the anchor date `at`, default today), ytd, and
// custom `from`..`to` (inclusive). A period never runs past today; the
// comparison period has the same length, starting at the previous day / week /
// month / year (ytd: same dates last year), otherwise right before `from`.
const ROLLING = { today: 1, "7d": 7, "30d": 30, "90d": 90, "12m": 365 };
const RANGES = [...Object.keys(ROLLING), "day", "week", "month", "ytd", "custom"];
const PLATFORMS = ["all", "web", "ios", "android"];
const TRAFFIC = ["human", "all"];
const BUCKETS = ["day", "week", "month"];
const DAY_MS = 86_400_000;
const MAX_DAYS = 400;  // event retention (lib/usage.js)

function parseDay(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s || ""))) return null;
  const d = new Date(`${s}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s ? null : d;
}

function rangeWindow(range, { at, from: fromArg, to: toArg } = {}) {
  const today = new Date(); today.setUTCHours(0, 0, 0, 0);
  const tomorrow = new Date(today.getTime() + DAY_MS);
  const anchor = new Date(Math.min((parseDay(at) || today).getTime(), today.getTime()));
  const y = anchor.getUTCFullYear(), m = anchor.getUTCMonth();
  let from, prevFrom, customTo;
  if (range === "day") {
    from = anchor; prevFrom = new Date(from.getTime() - DAY_MS);
  } else if (range === "week") {
    from = new Date(anchor.getTime() - ((anchor.getUTCDay() + 6) % 7) * DAY_MS);
    prevFrom = new Date(from.getTime() - 7 * DAY_MS);
  } else if (range === "month") {
    from = new Date(Date.UTC(y, m, 1)); prevFrom = new Date(Date.UTC(y, m - 1, 1));
  } else if (range === "ytd") {
    from = new Date(Date.UTC(today.getUTCFullYear(), 0, 1));
    prevFrom = new Date(Date.UTC(today.getUTCFullYear() - 1, 0, 1));
  } else if (range === "custom") {
    let a = parseDay(fromArg) || today, b = parseDay(toArg) || today;
    if (a > b) [a, b] = [b, a];
    if (b > today) b = today;
    if (a > b) a = b;
    if ((b - a) / DAY_MS >= MAX_DAYS) a = new Date(b.getTime() - (MAX_DAYS - 1) * DAY_MS);
    from = a; customTo = new Date(b.getTime() + DAY_MS);
    prevFrom = new Date(from.getTime() - (customTo - from));
  } else {
    const days = ROLLING[range] || 7;
    from = new Date(today.getTime() - (days - 1) * DAY_MS);
    prevFrom = new Date(from.getTime() - days * DAY_MS);
  }
  const end = { day: 1, week: 7 }[range];
  let to = end ? new Date(from.getTime() + end * DAY_MS)
    : range === "month" ? new Date(Date.UTC(y, m + 1, 1))
    : range === "custom" ? customTo
    : tomorrow;
  if (to > tomorrow) to = tomorrow;
  const span = to - from;
  const prevTo = new Date(Math.min(prevFrom.getTime() + span, from.getTime()));
  return { range, days: Math.max(1, Math.round(span / DAY_MS)), from, to, prevFrom, prevTo };
}

const defaultBucket = (days) => (days <= 31 ? "day" : days <= 120 ? "week" : "month");

// Row filter for the traffic mode. Only these two constants ever reach the SQL.
const trafficFilter = (traffic) => (traffic === "all" ? "TRUE" : "traffic = 'human'");

// Same day expression everywhere, truncated to the bucket in parameter $n. COUNT
// (DISTINCT uid) runs on these groups: a week's actives are never summed days.
const per = (col, n) => `date_trunc($${n}, (${col} AT TIME ZONE 'UTC')::date::timestamp)::date::text`;

/** Start of the bucket containing a UTC day (weeks start on Monday, like date_trunc). */
function bucketStart(day, bucket) {
  if (bucket === "month") return `${day.slice(0, 7)}-01`;
  const d = new Date(`${day}T00:00:00Z`);
  if (bucket === "week") d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

/** Start days of the buckets a window touches, oldest first. */
function bucketList(w, bucket) {
  const out = new Set();
  for (let d = new Date(w.from); d < w.to; d = new Date(d.getTime() + DAY_MS)) out.add(bucketStart(d.toISOString().slice(0, 10), bucket));
  return [...out];
}

// Usage rows before the first tracked bucket are unknown, not zero. Store
// downloads come from the stores and keep their numbers.
const USAGE_COLUMNS = ["users", "web", "ios", "android", "newUsers", "pageViews", "screenViews", "drawings", "failed", "completed"];
const isTracked = (period, since, bucket) => !!since && period >= bucketStart(since.slice(0, 10), bucket);
function markTracked(row, since, bucket) {
  const tracked = isTracked(row.day, since, bucket);
  return tracked ? { ...row, tracked } : { ...row, tracked, ...Object.fromEntries(USAGE_COLUMNS.map((k) => [k, null])) };
}

// Days of a window that had tracking at all: averages must not divide by the
// untracked ones.
function trackedDays(from, to, since) {
  const start = since ? Math.max(from.getTime(), Date.parse(`${since.slice(0, 10)}T00:00:00Z`)) : from.getTime();
  return Math.max(1, Math.round((to.getTime() - start) / DAY_MS));
}

const int = (v) => Number(v || 0);

// Union of every row that proves a user was active.
const activity = (T) => `
  SELECT ts, platform, COALESCE(install_id::text, visitor_hash) AS uid, install_id
    FROM usage_events  WHERE ts >= $1 AND ts < $2 AND ($3 = 'all' OR platform = $3) AND ${T}
  UNION ALL
  SELECT ts, platform, COALESCE(install_id::text, visitor_hash) AS uid, install_id
    FROM generation_log WHERE ts >= $1 AND ts < $2 AND ($3 = 'all' OR platform = $3) AND ${T}`;

async function kpis(w, p, T, since) {
  const one = async (from, to) => {
    const [act, gen, ev, inst] = await Promise.all([
      // Unconsented web visitors rotate their hash daily, so a multi-day distinct
      // count is "visitor-days" for them; installs are counted once.
      db.query(`SELECT COUNT(DISTINCT uid) AS users,
                       COUNT(DISTINCT (uid, (ts AT TIME ZONE 'UTC')::date)) AS user_days
                  FROM (${activity(T)}) a WHERE uid IS NOT NULL`, [from, to, p]),
      db.query(`SELECT COUNT(*) FILTER (WHERE outcome = 'ok') AS ok,
                       COUNT(*) FILTER (WHERE outcome = 'fail') AS fail,
                       COUNT(*) AS attempts
                  FROM generation_log WHERE ts >= $1 AND ts < $2 AND ($3 = 'all' OR platform = $3) AND ${T}`, [from, to, p]),
      db.query(`SELECT COUNT(*) FILTER (WHERE event = 'complete') AS completed
                  FROM usage_events WHERE ts >= $1 AND ts < $2 AND ($3 = 'all' OR platform = $3) AND ${T}`, [from, to, p]),
      db.query(`SELECT COUNT(*) AS n FROM usage_installs
                 WHERE first_seen >= $1 AND first_seen < $2 AND ($3 = 'all' OR platform = $3) AND ${T}`, [from, to, p]),
    ]);
    const days = trackedDays(from, to, since);
    return {
      activeUsers: int(act.rows[0].users),
      avgDailyUsers: Math.round(10 * int(act.rows[0].user_days) / days) / 10,
      newUsers: int(inst.rows[0].n),
      drawings: int(gen.rows[0].ok),
      failed: int(gen.rows[0].fail),
      attempts: int(gen.rows[0].attempts),
      completed: int(ev.rows[0].completed),
    };
  };
  const [cur, prev] = await Promise.all([one(w.from, w.to), one(w.prevFrom, w.prevTo)]);
  return { cur, prev };
}

async function store(w, p) {
  const plats = p === "all" ? ["ios", "android"] : p === "web" ? [] : [p];
  if (!plats.length) return { downloads: {}, prevDownloads: {}, reviews: null };
  const dl = await db.query(
    `SELECT platform,
            SUM(value) FILTER (WHERE day >= $1::date AND day < $3::date) AS cur,
            SUM(value) FILTER (WHERE day >= $2::date AND day < $5::date) AS prev
       FROM store_daily WHERE metric = 'downloads' AND day >= $2::date AND day < $3::date AND platform = ANY($4)
      GROUP BY platform`, [w.from, w.prevFrom, w.to, plats, w.prevTo]);
  const downloads = {}, prevDownloads = {};
  for (const r of dl.rows) { downloads[r.platform] = int(r.cur); prevDownloads[r.platform] = int(r.prev); }

  // Until 2026-12-20 "Play shows no public rating" was stored as 0 ratings. Play
  // never publishes a 0, so those rows mean "unknown" and are left out below.
  const KNOWN = "NOT (platform = 'android' AND metric = 'rating_count_total' AND value = 0)";
  // Latest value of each cumulative rating metric per platform.
  const latest = await db.query(
    `SELECT DISTINCT ON (platform, metric) platform, metric, value, day::text
       FROM store_daily WHERE metric IN ('rating_count_total', 'rating_avg_total', 'installs_total', 'installs_public', 'active_devices',
          'report_files:ratings', 'report_files:reviews')
        AND platform = ANY($1) AND ${KNOWN}
      ORDER BY platform, metric, day DESC`, [plats]);
  const written = await db.query(
    `SELECT platform, COUNT(*) FILTER (WHERE COALESCE(title, '') || COALESCE(body, '') <> '') AS n, COUNT(*) AS rows, AVG(rating)::float AS avg,
            COUNT(*) FILTER (WHERE created_at >= $2 AND COALESCE(title, '') || COALESCE(body, '') <> '') AS n_period
       FROM store_reviews WHERE platform = ANY($1) GROUP BY platform`, [plats, w.from]);
  const recent = await db.query(
    `SELECT platform, created_at, rating, territory, lang, title, body, app_version, replied
       FROM store_reviews WHERE platform = ANY($1) ORDER BY created_at DESC LIMIT 8`, [plats]);
  // Store's own 1–5★ histogram (Play listing), else counted from written reviews.
  const hist = await db.query(
    `SELECT DISTINCT ON (platform, metric) platform, metric, value FROM store_daily
      WHERE metric LIKE 'hist:%' AND platform = ANY($1) ORDER BY platform, metric, day DESC`, [plats]);
  const writtenHist = await db.query(
    `SELECT platform, rating, COUNT(*) AS n FROM store_reviews WHERE platform = ANY($1) GROUP BY 1, 2`, [plats]);
  const replied = await db.query(
    `SELECT platform, COUNT(*) FILTER (WHERE replied) AS replied, COUNT(*) FILTER (WHERE replied IS NOT NULL) AS known
       FROM store_reviews WHERE platform = ANY($1) GROUP BY 1`, [plats]);
  // Daily rating snapshots inside the range + the last snapshot before it (delta base).
  const trend = await db.query(
    `SELECT day::text, platform, metric, value FROM store_daily
      WHERE metric IN ('rating_count_total', 'rating_avg_total') AND platform = ANY($1)
        AND day >= $2::date AND day < $3::date AND ${KNOWN} ORDER BY day`, [plats, w.from, w.to]);
  const base = await db.query(
    `SELECT DISTINCT ON (platform, metric) platform, metric, value FROM store_daily
      WHERE metric IN ('rating_count_total', 'rating_avg_total') AND platform = ANY($1) AND day < $2::date AND ${KNOWN}
      ORDER BY platform, metric, day DESC`, [plats, w.from]);
  const countries = await db.query(
    `SELECT DISTINCT ON (metric) substring(metric FROM 12) AS country, value FROM store_daily
      WHERE platform = 'ios' AND metric LIKE 'ratings_cc:%' AND 'ios' = ANY($1)
        AND day = (SELECT MAX(day) FROM store_daily WHERE platform = 'ios' AND metric = 'rating_count_total')
      ORDER BY metric, day DESC`, [plats]);

  const per = {};
  for (const pl of plats) per[pl] = { ratings: null, avg: null, written: 0, reviewRows: 0, writtenAvg: null, writtenPeriod: 0, installsTotal: null, activeDevices: null,
    histogram: null, histogramSource: null, replied: 0, repliedKnown: 0, ratingsAtStart: null, avgAtStart: null };
  for (const r of hist.rows) (per[r.platform].histogram ||= {})[r.metric.slice(5)] = int(r.value);
  for (const t of Object.values(per)) if (t.histogram) t.histogramSource = "store";
  for (const r of writtenHist.rows) {
    const t = per[r.platform];
    if (t.histogramSource === "store") continue;
    (t.histogram ||= {})[String(r.rating)] = int(r.n);
    t.histogramSource = "written reviews";
  }
  for (const r of replied.rows) Object.assign(per[r.platform], { replied: int(r.replied), repliedKnown: int(r.known) });
  for (const r of base.rows) {
    if (r.metric === "rating_count_total") per[r.platform].ratingsAtStart = int(r.value);
    if (r.metric === "rating_avg_total") per[r.platform].avgAtStart = Number(r.value);
  }
  for (const r of latest.rows) {
    const t = per[r.platform];
    if (r.metric === "rating_count_total") t.ratings = int(r.value);
    if (r.metric === "rating_avg_total") t.avg = Number(r.value);
    if (r.metric === "active_devices") t.activeDevices = int(r.value);
    if (r.metric.startsWith("report_files:")) { (t.reportFiles ||= {})[r.metric.slice(13)] = int(r.value); t.reportsCheckedOn = r.day; }
    // Lifetime installs. Android: Play's report (running sum of "Daily User
    // Installs" = User acquisitions, store-import importPlayInstalls) as of its
    // last day; the public listing figure only when no report has been imported.
    if (r.metric === "installs_total") { t.installsTotal = int(r.value); t.installsAsOf = r.day; t.installsSource = "report"; }
    if (r.metric === "installs_public") { t.installsPublic = int(r.value); t.installsPublicAsOf = r.day; }
  }
  for (const r of written.rows) {
    Object.assign(per[r.platform], { written: int(r.n), reviewRows: int(r.rows), writtenAvg: r.avg, writtenPeriod: int(r.n_period) });
  }
  for (const t of Object.values(per)) {
    if (t.installsTotal == null && t.installsPublic != null) { t.installsTotal = t.installsPublic; t.installsAsOf = t.installsPublicAsOf; t.installsSource = "listing"; }
  }
  // Android new installs per Monday week: Play's User acquisitions vs our install
  // IDs by class. Real = traffic human; reinstalls and cleared app data make new
  // IDs that Play does not count again.
  let androidWeeks = [];
  if (plats.includes("android")) {
    const aw = await db.query(
      `WITH wk AS (SELECT generate_series(date_trunc('week', NOW() - interval '9 weeks'), date_trunc('week', NOW()), interval '1 week')::date AS w)
       SELECT wk.w::text AS week,
              (SELECT SUM(value) FROM store_daily s WHERE s.platform = 'android' AND s.metric = 'downloads' AND s.day >= wk.w AND s.day < wk.w + 7) AS play,
              (SELECT MAX(day)::text FROM store_daily s WHERE s.platform = 'android' AND s.metric = 'downloads' AND s.day >= wk.w AND s.day < wk.w + 7) AS play_to,
              (SELECT COUNT(*) FROM usage_installs i WHERE i.platform = 'android' AND i.traffic = 'human' AND i.first_seen >= wk.w AND i.first_seen < wk.w + 7) AS real,
              (SELECT COUNT(*) FROM usage_installs i WHERE i.platform = 'android' AND i.traffic IN ('review', 'test') AND i.first_seen >= wk.w AND i.first_seen < wk.w + 7) AS store,
              (SELECT COUNT(*) FROM usage_installs i WHERE i.platform = 'android' AND i.traffic = 'internal' AND i.first_seen >= wk.w AND i.first_seen < wk.w + 7) AS team
         FROM wk ORDER BY wk.w DESC`);
    androidWeeks = aw.rows.map((r) => ({ week: r.week, play: r.play == null ? null : int(r.play), playTo: r.play_to, real: int(r.real), store: int(r.store), team: int(r.team) }));
  }
  // No store total yet → the imported reviews are the floor.
  // Play hides its public total until an app has enough ratings, so written
  // reviews can exceed the listing's 0 — the larger number is the honest one.
  for (const t of Object.values(per)) {
    // Nothing published and no review → stays null ("no ratings yet"), never a 0.
    if (t.reviewRows > (t.ratings || 0)) { t.ratings = t.reviewRows; t.ratingsIsWrittenOnly = true; }
    if (t.avg === null) t.avg = t.writtenAvg;
  }
  const trendByDay = {};
  for (const r of trend.rows) {
    const d = (trendByDay[r.day] ||= { day: r.day });
    d[`${r.platform}_${r.metric === "rating_count_total" ? "count" : "avg"}`] = Number(r.value);
  }
  const total = Object.values(per).reduce((a, t) => a + (t.ratings || 0), 0);
  const wsum = Object.values(per).reduce((a, t) => a + (t.ratings || 0) * (t.avg || 0), 0);
  return {
    downloads, prevDownloads,
    reviews: {
      total, avg: total ? wsum / total : null, perPlatform: per, recent: recent.rows,
      totalAtStart: Object.values(per).reduce((a, t) => a + (t.ratingsAtStart || 0), 0),
      trend: Object.values(trendByDay),
      iosCountries: countries.rows.map((r) => ({ country: r.country, n: int(r.value) })).sort((a, b) => b.n - a.n),
      androidWeeks,
    },
  };
}

async function series(w, p, T, bucket, since) {
  const args = [w.from, w.to, p, bucket];
  const [dau, total, gen, dl] = await Promise.all([
    db.query(`SELECT ${per("ts", 4)} AS day, platform, COUNT(DISTINCT uid) AS n
                FROM (${activity(T)}) a WHERE uid IS NOT NULL GROUP BY 1, 2 ORDER BY 1`, args),
    db.query(`SELECT ${per("ts", 4)} AS day, COUNT(DISTINCT uid) AS n
                FROM (${activity(T)}) a WHERE uid IS NOT NULL GROUP BY 1`, args),
    db.query(`SELECT ${per("ts", 4)} AS day, platform,
                     COUNT(*) FILTER (WHERE outcome = 'ok') AS ok,
                     COUNT(*) FILTER (WHERE outcome = 'fail') AS fail
                FROM generation_log WHERE ts >= $1 AND ts < $2 AND ($3 = 'all' OR platform = $3) AND ${T}
               GROUP BY 1, 2 ORDER BY 1`, args),
    db.query(`SELECT date_trunc($4, day::timestamp)::date::text AS day, platform, SUM(value) AS value FROM store_daily
               WHERE metric = 'downloads' AND day >= $1::date AND day < $2::date AND ($3 = 'all' OR platform = $3)
               GROUP BY 1, 2 ORDER BY 1`, args),
  ]);
  const days = bucketList(w, bucket);
  const fold = (rows, key) => {
    const m = {};
    for (const r of rows) ((m[r.day] ||= {})[r.platform] = int(r[key]));
    return days.map((day) => ({ day, ...(m[day] || {}) }));
  };
  const fails = {};
  for (const r of gen.rows) fails[r.day] = (fails[r.day] || 0) + int(r.fail);
  const totals = Object.fromEntries(total.rows.map((r) => [r.day, int(r.n)]));
  const tracked = (x) => ({ ...x, tracked: isTracked(x.day, since, bucket) });
  return {
    days,
    // _total = distinct people of the bucket, what the tooltip and table report.
    activeUsers: fold(dau.rows, "n").map((x) => tracked({ ...x, _total: totals[x.day] || 0 })),
    drawings: fold(gen.rows, "ok").map((x) => tracked({ ...x, _fail: fails[x.day] || 0 })),
    downloads: fold(dl.rows, "value"),
  };
}

async function prompts(w, p, T) {
  const [top, bySource, latest] = await Promise.all([
    db.query(`SELECT COALESCE(subject_en, lower(subject_raw)) AS subject, COUNT(*) AS n,
                     COUNT(*) FILTER (WHERE platform = 'web') AS web,
                     COUNT(*) FILTER (WHERE platform = 'ios') AS ios,
                     COUNT(*) FILTER (WHERE platform = 'android') AS android,
                     COUNT(*) FILTER (WHERE platform = 'app') AS app
                FROM generation_log WHERE outcome = 'ok' AND ts >= $1 AND ts < $2 AND ($3 = 'all' OR platform = $3) AND ${T}
               GROUP BY 1 ORDER BY n DESC LIMIT 25`, [w.from, w.to, p]),
    db.query(`SELECT COALESCE(source, 'unknown') AS source, COUNT(*) AS n
                FROM generation_log WHERE outcome = 'ok' AND ts >= $1 AND ts < $2 AND ($3 = 'all' OR platform = $3) AND ${T}
               GROUP BY 1 ORDER BY n DESC`, [w.from, w.to, p]),
    // Typed text only (not card/daily picks), newest first; raw text exists for 30 days.
    db.query(`SELECT ts, platform, subject_raw, subject_en, lang, outcome, source
                FROM generation_log
               WHERE subject_raw IS NOT NULL AND COALESCE(source, 'custom') IN ('custom', 'voice')
                 AND ($1 = 'all' OR platform = $1) AND ${T}
               ORDER BY ts DESC LIMIT 50`, [p]),
  ]);
  return { top: top.rows, bySource: bySource.rows, latestTyped: latest.rows };
}

async function usage(w, p, T) {
  const [core, screens, pages, actions, landing] = await Promise.all([
    // Drawing is the core action: every request by where it started, with a
    // ROLLUP row for all of them (percentiles cannot be summed in the page).
    db.query(`SELECT COALESCE(source, 'unknown') AS source, GROUPING(COALESCE(source, 'unknown')) AS is_total, COUNT(*) AS n,
                     COUNT(*) FILTER (WHERE outcome = 'ok') AS ok,
                     COUNT(*) FILTER (WHERE outcome = 'fail') AS fail,
                     COUNT(*) FILTER (WHERE outcome NOT IN ('ok', 'fail')) AS rejected,
                     percentile_cont(0.5)  WITHIN GROUP (ORDER BY latency_ms) FILTER (WHERE outcome = 'ok') AS p50,
                     percentile_cont(0.95) WITHIN GROUP (ORDER BY latency_ms) FILTER (WHERE outcome = 'ok') AS p95,
                     COUNT(*) FILTER (WHERE platform = 'web') AS web,
                     COUNT(*) FILTER (WHERE platform = 'ios') AS ios,
                     COUNT(*) FILTER (WHERE platform = 'android') AS android,
                     COUNT(*) FILTER (WHERE platform = 'app') AS app
                FROM generation_log WHERE ts >= $1 AND ts < $2 AND ($3 = 'all' OR platform = $3) AND ${T}
               GROUP BY ROLLUP (COALESCE(source, 'unknown')) ORDER BY is_total, n DESC`, [w.from, w.to, p]),
    db.query(`SELECT screen, COUNT(*) AS n, COUNT(DISTINCT COALESCE(install_id::text, visitor_hash)) AS users
                FROM usage_events WHERE event = 'screen_view' AND ts >= $1 AND ts < $2 AND ($3 = 'all' OR platform = $3) AND ${T}
               GROUP BY 1 ORDER BY n DESC LIMIT 15`, [w.from, w.to, p]),
    db.query(`SELECT screen, COUNT(*) AS n, COUNT(DISTINCT COALESCE(install_id::text, visitor_hash)) AS users
                FROM usage_events WHERE event = 'page_view' AND ts >= $1 AND ts < $2 AND ($3 = 'all' OR platform = $3) AND ${T}
               GROUP BY 1 ORDER BY n DESC LIMIT 15`, [w.from, w.to, p]),
    db.query(`SELECT event, platform, COUNT(*) AS n
                FROM usage_events WHERE event NOT IN ('page_view', 'screen_view', 'app_open', 'engage')
                 AND ts >= $1 AND ts < $2 AND ($3 = 'all' OR platform = $3) AND ${T}
               GROUP BY 1, 2 ORDER BY 1`, [w.from, w.to, p]),
    // Coloring-page funnel per landing page (web): visitors of the page → its
    // "color" click → picture on the canvas → first colour → finished. The later
    // steps carry props.lp (public/js/t.js); paths are compared without the
    // trailing slash because page_view keeps whatever form the URL had.
    db.query(`WITH steps AS (
                SELECT props->>'lp' AS lp,
                       COUNT(*) FILTER (WHERE event = 'page_cta_open') AS cta,
                       COUNT(*) FILTER (WHERE event = 'picture_open')  AS opened,
                       COUNT(*) FILTER (WHERE event = 'first_fill')    AS filled,
                       COUNT(*) FILTER (WHERE event = 'complete')      AS completed
                  FROM usage_events
                 WHERE event IN ('page_cta_open', 'picture_open', 'first_fill', 'complete') AND props ? 'lp'
                   AND ts >= $1 AND ts < $2 AND ($3 = 'all' OR platform = $3) AND ${T}
                 GROUP BY 1),
              views AS (
                SELECT rtrim(screen, '/') AS lp, COUNT(DISTINCT COALESCE(install_id::text, visitor_hash)) AS visitors
                  FROM usage_events
                 WHERE event = 'page_view' AND platform = 'web' AND screen <> '/'
                   AND ts >= $1 AND ts < $2 AND ($3 = 'all' OR platform = $3) AND ${T}
                 GROUP BY 1)
              SELECT COALESCE(v.lp, s.lp) AS lp, COALESCE(v.visitors, 0) AS visitors,
                     COALESCE(s.cta, 0) AS cta, COALESCE(s.opened, 0) AS opened,
                     COALESCE(s.filled, 0) AS filled, COALESCE(s.completed, 0) AS completed
                FROM views v FULL JOIN steps s ON s.lp = v.lp
               ORDER BY COALESCE(s.cta, 0) DESC, COALESCE(v.visitors, 0) DESC, 1
               LIMIT 25`, [w.from, w.to, p]),
  ]);
  const act = {};
  for (const r of actions.rows) ((act[r.event] ||= { total: 0 })[r.platform] = int(r.n), act[r.event].total += int(r.n));
  const ms = (v) => (v == null ? null : Math.round(Number(v)));
  return {
    core: core.rows.map((r) => ({
      source: Number(r.is_total) ? null : r.source, n: int(r.n), ok: int(r.ok), fail: int(r.fail), rejected: int(r.rejected),
      p50: ms(r.p50), p95: ms(r.p95), web: int(r.web), ios: int(r.ios), android: int(r.android), app: int(r.app),
    })),
    screens: screens.rows, pages: pages.rows, actions: act,
    landing: landing.rows.map((r) => ({ lp: r.lp, visitors: int(r.visitors), cta: int(r.cta), opened: int(r.opened), filled: int(r.filled), completed: int(r.completed) })),
  };
}

async function acquisition(w, p, T) {
  const [visits, installs, challenge, storeSrc] = await Promise.all([
    // Per-visit sources from web beacons and app first opens (props set by lib/usage.js).
    db.query(`SELECT props->>'acq_source' AS source, NULLIF(props->>'acq_medium', '') AS medium,
                     NULLIF(props->>'acq_campaign', '') AS campaign, COUNT(*) AS n
                FROM usage_events WHERE props ? 'acq_source' AND ts >= $1 AND ts < $2 AND ($3 = 'all' OR platform = $3) AND ${T}
               GROUP BY 1, 2, 3 ORDER BY n DESC LIMIT 20`, [w.from, w.to, p]),
    db.query(`SELECT platform, COALESCE(acq_source, '(direct / store)') AS source, acq_campaign AS campaign, COUNT(*) AS n
                FROM usage_installs WHERE first_seen >= $1 AND first_seen < $2 AND ($3 = 'all' OR platform = $3) AND ${T}
               GROUP BY 1, 2, 3 ORDER BY n DESC LIMIT 20`, [w.from, w.to, p]),
    db.query(`SELECT
                (SELECT COUNT(*) FROM usage_events WHERE event = 'challenge_create' AND ts >= $1 AND ts < $2 AND ($3 = 'all' OR platform = $3) AND ${T}) AS created,
                (SELECT COUNT(*) FROM usage_events WHERE event = 'challenge_open'   AND ts >= $1 AND ts < $2 AND ($3 = 'all' OR platform = $3) AND ${T}) AS opened,
                (SELECT COUNT(*) FROM usage_installs WHERE acq_source = 'challenge' AND first_seen >= $1 AND first_seen < $2 AND ($3 = 'all' OR platform = $3) AND ${T}) AS new_users`,
      [w.from, w.to, p]),
    db.query(`SELECT platform, metric, SUM(value) AS n FROM store_daily
               WHERE (metric LIKE 'src:%' OR metric LIKE 'cmp:%' OR metric LIKE 'ref:%')
                 AND day >= $1::date AND day < $2::date AND ($3 = 'all' OR platform = $3)
               GROUP BY 1, 2 ORDER BY n DESC LIMIT 30`, [w.from, w.to, p]),
  ]);
  return {
    visits: visits.rows, installs: installs.rows,
    challenge: { created: int(challenge.rows[0].created), opened: int(challenge.rows[0].opened), newUsers: int(challenge.rows[0].new_users) },
    store: storeSrc.rows,
  };
}

// D1 / D7 / D30: share of installs first seen on day X active again on X+1 / X+7 / X+30.
async function retention(w, p, T) {
  const { rows } = await db.query(
    `WITH cohort AS (
       SELECT install_id, (first_seen AT TIME ZONE 'UTC')::date AS d0 FROM usage_installs
        WHERE first_seen >= $1 AND first_seen < $2 AND ($3 = 'all' OR platform = $3) AND ${T}),
     act AS (
       SELECT install_id, (ts AT TIME ZONE 'UTC')::date AS d FROM usage_events WHERE install_id IS NOT NULL AND ts >= $1 AND ${T}
       UNION
       SELECT install_id, (ts AT TIME ZONE 'UTC')::date FROM generation_log WHERE install_id IS NOT NULL AND ts >= $1 AND ${T})
     SELECT
       COUNT(*) FILTER (WHERE c.d0 <= (NOW() AT TIME ZONE 'UTC')::date - 1) AS d1_base,
       COUNT(*) FILTER (WHERE c.d0 <= (NOW() AT TIME ZONE 'UTC')::date - 1 AND EXISTS (SELECT 1 FROM act a WHERE a.install_id = c.install_id AND a.d = c.d0 + 1)) AS d1,
       COUNT(*) FILTER (WHERE c.d0 <= (NOW() AT TIME ZONE 'UTC')::date - 7) AS d7_base,
       COUNT(*) FILTER (WHERE c.d0 <= (NOW() AT TIME ZONE 'UTC')::date - 7 AND EXISTS (SELECT 1 FROM act a WHERE a.install_id = c.install_id AND a.d = c.d0 + 7)) AS d7,
       COUNT(*) FILTER (WHERE c.d0 <= (NOW() AT TIME ZONE 'UTC')::date - 30) AS d30_base,
       COUNT(*) FILTER (WHERE c.d0 <= (NOW() AT TIME ZONE 'UTC')::date - 30 AND EXISTS (SELECT 1 FROM act a WHERE a.install_id = c.install_id AND a.d = c.d0 + 30)) AS d30
     FROM cohort c`,
    // Cohorts need at least 30 days of follow-up, so look back past short ranges.
    [new Date(Math.min(w.from.getTime(), Date.now() - 60 * DAY_MS)), w.to, p]);
  const r = rows[0];
  const pct = (a, b) => (int(b) ? int(a) / int(b) : null);
  return {
    d1: pct(r.d1, r.d1_base), d1Base: int(r.d1_base),
    d7: pct(r.d7, r.d7_base), d7Base: int(r.d7_base),
    d30: pct(r.d30, r.d30_base), d30Base: int(r.d30_base),
  };
}

// M1 (growth plan, 2026-12-03): return per weekly app cohort and Weekly Active
// Colourers. Fixed look-back (cohorts need follow-up time, so the period picker
// doesn't apply). A cohort day counts only once it is fully over (d0 + N < today).
// Installs with platform 'app' (≤1.0.23, no iOS/Android split) are left out.
async function returns(T) {
  const since = new Date(Date.now() - 120 * DAY_MS);
  const [co, wac, web, lev] = await Promise.all([
    db.query(
      `WITH c AS (
         SELECT install_id, platform, (first_seen AT TIME ZONE 'UTC')::date AS d0 FROM usage_installs
          WHERE platform IN ('ios', 'android') AND first_seen >= $1 AND ${T}),
       act AS (
         SELECT install_id, (ts AT TIME ZONE 'UTC')::date AS d FROM usage_events WHERE install_id IS NOT NULL AND ts >= $1 AND ${T}
         UNION
         SELECT install_id, (ts AT TIME ZONE 'UTC')::date FROM generation_log WHERE install_id IS NOT NULL AND ts >= $1 AND ${T}),
       t AS (SELECT (NOW() AT TIME ZONE 'UTC')::date AS today)
       SELECT date_trunc('week', c.d0)::date AS wk, c.platform, COUNT(*) AS n,
         COUNT(*) FILTER (WHERE c.d0 + 1 < t.today) AS b1,
         COUNT(*) FILTER (WHERE c.d0 + 1 < t.today AND EXISTS (SELECT 1 FROM act a WHERE a.install_id = c.install_id AND a.d = c.d0 + 1)) AS r1,
         COUNT(*) FILTER (WHERE c.d0 + 7 < t.today) AS b7,
         COUNT(*) FILTER (WHERE c.d0 + 7 < t.today AND EXISTS (SELECT 1 FROM act a WHERE a.install_id = c.install_id AND a.d = c.d0 + 7)) AS r7,
         COUNT(*) FILTER (WHERE c.d0 + 30 < t.today) AS b30,
         COUNT(*) FILTER (WHERE c.d0 + 30 < t.today AND EXISTS (SELECT 1 FROM act a WHERE a.install_id = c.install_id AND a.d = c.d0 + 30)) AS r30
         FROM c, t GROUP BY 1, 2 ORDER BY 1 DESC, 2`, [since]),
    // Distinct colourers (≥1 first colour) per Monday week. Web visitors without
    // consent get a new ID every day, so one web child colouring on 3 days counts 3.
    db.query(
      `SELECT date_trunc('week', ts AT TIME ZONE 'UTC')::date AS wk,
              COUNT(DISTINCT install_id) FILTER (WHERE event = 'first_fill' AND platform IN ('ios', 'android', 'app')) AS app,
              COUNT(DISTINCT COALESCE(install_id::text, visitor_hash)) FILTER (WHERE event = 'first_fill' AND platform = 'web') AS web,
              COUNT(DISTINCT COALESCE(install_id::text, visitor_hash)) FILTER (WHERE event = 'print') AS printed,
              COUNT(DISTINCT COALESCE(install_id::text, visitor_hash)) FILTER (WHERE event = 'pack_download') AS pdf,
              COUNT(DISTINCT COALESCE(install_id::text, visitor_hash)) AS users
         FROM usage_events WHERE event IN ('first_fill', 'print', 'pack_download') AND ts >= $1 AND ${T}
        GROUP BY 1 ORDER BY 1 DESC LIMIT 12`, [new Date(Date.now() - 84 * DAY_MS)]),
    // M2: web visits (consent only) by how long since the first consented visit.
    db.query(
      `SELECT date_trunc('week', ts AT TIME ZONE 'UTC')::date AS wk, COUNT(*) AS visits,
              COUNT(*) FILTER (WHERE props->>'ret' = 'd1') AS d1,
              COUNT(*) FILTER (WHERE props->>'ret' = 'd2_7') AS d2_7,
              COUNT(*) FILTER (WHERE props->>'ret' = 'd8') AS d8
         FROM usage_events WHERE event = 'app_open' AND platform = 'web' AND props ? 'ret' AND ts >= $1 AND ${T}
        GROUP BY 1 ORDER BY 1 DESC LIMIT 12`, [new Date(Date.now() - 84 * DAY_MS)]),
    // M3: lever events per week (4 weeks); users = distinct IDs (web without consent: per day).
    // The Advent calendar ended on 2026-12-30: fixed dates 12-01 – 12-29 (UTC), so CP4 reads
    // the whole run and not the doors that apps ≤ 1.0.34 still open until 6 January.
    db.query(
      `SELECT date_trunc('week', ts AT TIME ZONE 'UTC')::date AS wk, event, COALESCE(props->>'act', '') AS act,
              COUNT(*) AS n, COUNT(DISTINCT COALESCE(install_id::text, visitor_hash)) AS users,
              COUNT(*) FILTER (WHERE props->>'again' = 'true') AS again
         FROM usage_events
        WHERE event IN ('daily_open', 'advent_door', 'teaser_click', 'gallery_resume', 'book_progress', 'app_banner', 'reminder', 'review_prompt', 'review_store_open')
          AND CASE WHEN event = 'advent_door' THEN ts >= '2026-12-01T00:00:00Z' AND ts < '2026-12-30T00:00:00Z' ELSE ts >= $1 END AND ${T}
        GROUP BY 1, 2, 3 ORDER BY 1 DESC, 2, 3`, [new Date(Date.now() - 28 * DAY_MS)]),
  ]);
  const day = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10));
  return {
    cohorts: co.rows.map((r) => ({ week: day(r.wk), platform: r.platform, n: int(r.n),
      d1: [int(r.r1), int(r.b1)], d7: [int(r.r7), int(r.b7)], d30: [int(r.r30), int(r.b30)] })),
    wac: wac.rows.map((r) => ({ week: day(r.wk), app: int(r.app), web: int(r.web), total: int(r.app) + int(r.web),
      printed: int(r.printed), pdf: int(r.pdf), users: int(r.users) })),
    web: web.rows.map((r) => ({ week: day(r.wk), visits: int(r.visits), d1: int(r.d1), d2_7: int(r.d2_7), d8: int(r.d8) })),
    levers: lev.rows.map((r) => ({ week: day(r.wk), event: r.event, act: r.act || null, n: int(r.n), users: int(r.users), again: int(r.again) })),
  };
}

// Stickiness: average daily users ÷ monthly users over the 30 days up to the end
// of the period. Installs only: an anonymous web visitor's hash rotates daily, so
// one person would count as thirty monthly users.
async function stickiness(w, p, T, since) {
  const from = new Date(w.to.getTime() - 30 * DAY_MS);
  const { rows } = await db.query(
    `SELECT COUNT(DISTINCT install_id) AS mau,
            COUNT(DISTINCT (install_id, (ts AT TIME ZONE 'UTC')::date)) AS user_days
       FROM (${activity(T)}) a WHERE install_id IS NOT NULL`, [from, w.to, p]);
  const mau = int(rows[0].mau);
  return { mau, dauMau: mau ? int(rows[0].user_days) / trackedDays(from, w.to, since) / mau : null };
}

async function health(w, p, T, { withSafety = true, withTraffic = true } = {}) {
  const [providers, outcomes, countries, langs, versions, reports, imports, sec, safety] = await Promise.all([
    db.query(`SELECT COALESCE(provider, '—') AS provider, COUNT(*) AS n,
                     percentile_cont(0.5) WITHIN GROUP (ORDER BY latency_ms) AS p50,
                     percentile_cont(0.95) WITHIN GROUP (ORDER BY latency_ms) AS p95
                FROM generation_log WHERE outcome = 'ok' AND ts >= $1 AND ts < $2 AND ($3 = 'all' OR platform = $3) AND ${T}
               GROUP BY 1 ORDER BY n DESC`, [w.from, w.to, p]),
    db.query(`SELECT outcome, COUNT(*) AS n FROM generation_log
               WHERE ts >= $1 AND ts < $2 AND ($3 = 'all' OR platform = $3) AND ${T} GROUP BY 1 ORDER BY n DESC`, [w.from, w.to, p]),
    db.query(`SELECT country, COUNT(DISTINCT uid) AS users FROM (
                SELECT country, COALESCE(install_id::text, visitor_hash) AS uid FROM usage_events WHERE ts >= $1 AND ts < $2 AND ($3 = 'all' OR platform = $3) AND ${T}
                UNION ALL
                SELECT country, COALESCE(install_id::text, visitor_hash) FROM generation_log WHERE ts >= $1 AND ts < $2 AND ($3 = 'all' OR platform = $3) AND ${T}) x
               WHERE country IS NOT NULL GROUP BY 1 ORDER BY users DESC LIMIT 12`, [w.from, w.to, p]),
    db.query(`SELECT lang, COUNT(*) AS n FROM generation_log
               WHERE lang IS NOT NULL AND ts >= $1 AND ts < $2 AND ($3 = 'all' OR platform = $3) AND ${T} GROUP BY 1 ORDER BY n DESC LIMIT 12`, [w.from, w.to, p]),
    db.query(`SELECT platform, app_version, COUNT(DISTINCT install_id) AS installs FROM usage_events
               WHERE app_version IS NOT NULL AND platform IN ('ios', 'android') AND ts >= $1 AND ts < $2 AND ($3 = 'all' OR platform = $3) AND ${T}
               GROUP BY 1, 2 ORDER BY installs DESC LIMIT 10`, [w.from, w.to, p]),
    db.query(`SELECT COUNT(*) FILTER (WHERE status = 'open') AS open FROM content_reports`),
    db.query(`SELECT source, ran_at, ok, detail FROM store_import_status ORDER BY source`),
    getSecurityConfig(),
    withSafety ? safetyReview(w, T) : null,
  ]);
  const budgetUsed = await rateLimit.peek("generate:budget", "global", 86_400_000, { fixed: true });
  return {
    traffic: withTraffic ? await trafficClasses(w, p) : undefined,
    providers: providers.rows.map((r) => ({ provider: r.provider, n: int(r.n), p50: r.p50 && Math.round(r.p50), p95: r.p95 && Math.round(r.p95) })),
    outcomes: outcomes.rows,
    countries: countries.rows, languages: langs.rows, versions: versions.rows,
    openReports: int(reports.rows[0].open),
    budget: { used: Math.round(budgetUsed), limit: sec.generate.dailyBudget },
    botGate: await authStats.recent(Math.min(14, Math.max(1, w.days))),
    imports: imports.rows,
    safety: safety || undefined,
  };
}

// Every traffic class in the period, whichever mode is on, so nothing is hidden.
async function trafficClasses(w, p) {
  const filtered = await db.query(
    `SELECT traffic, COUNT(DISTINCT (uid, (ts AT TIME ZONE 'UTC')::date)) FILTER (WHERE uid IS NOT NULL) AS visitors,
            COUNT(*) FILTER (WHERE kind = 'event') AS events, COUNT(*) FILTER (WHERE kind = 'drawing') AS drawings FROM (
       SELECT traffic, ts, COALESCE(install_id::text, visitor_hash) AS uid, 'event' AS kind
         FROM usage_events WHERE ts >= $1 AND ts < $2 AND ($3 = 'all' OR platform = $3)
       UNION ALL
       SELECT traffic, ts, COALESCE(install_id::text, visitor_hash), 'drawing'
         FROM generation_log WHERE ts >= $1 AND ts < $2 AND ($3 = 'all' OR platform = $3)) x
     GROUP BY 1 ORDER BY 1`, [w.from, w.to, p]);
  return filtered.rows.map((r) => ({ traffic: r.traffic, visitors: int(r.visitors), events: int(r.events), drawings: int(r.drawings) }));
}

// What the filter refused in the period, and the reports still waiting for a person
// (migration 014 + 009). A rising refusal count of normal subjects means over-blocking.
// Refusals follow the traffic switch like every other panel: Play pre-launch
// robots type the review login into the drawing box after every upload, which
// filled the list with `appreview@example.com`. `others` counts what the Real
// view leaves out, so nothing disappears silently.
async function safetyReview(w, T = "TRUE") {
  const M = `(SELECT m.*, COALESCE(i.traffic, 'human') AS traffic
                FROM moderation_events m LEFT JOIN usage_installs i ON i.install_id = m.install_id
               WHERE m.ts >= $1 AND m.ts < $2) mt`;
  const [byStage, recent, open, others] = await Promise.all([
    db.query(`SELECT stage, category, COUNT(*) AS n FROM ${M}
               WHERE ${T} GROUP BY 1, 2 ORDER BY n DESC`, [w.from, w.to]),
    db.query(`SELECT ts, stage, category, platform, subject, subject_en, traffic FROM ${M}
               WHERE ${T} ORDER BY ts DESC LIMIT 25`, [w.from, w.to]),
    // reporter_traffic: Play pre-launch robots and App Review tap 🚩 on every
    // build, so the list says when a report came from one of those devices.
    db.query(`SELECT r.id, r.created_at, r.subject, r.source, r.reason, r.platform, r.app_version,
                     r.evidence_file IS NOT NULL AS has_evidence, i.traffic AS reporter_traffic
                FROM content_reports r LEFT JOIN usage_installs i ON i.install_id = r.reporter_uuid
               WHERE r.status = 'open' ORDER BY r.created_at LIMIT 25`),
    db.query(`SELECT traffic, COUNT(*) AS n FROM ${M} WHERE NOT (${T}) GROUP BY 1 ORDER BY n DESC`, [w.from, w.to]),
  ]);
  // New library pictures wait for a person (lib/gallery.js review queue).
  let pendingLibrary = [], dailyBuffer = null;
  try { const g = require("./gallery"); pendingLibrary = g.listPending(); dailyBuffer = g.dailyBuffer(); } catch { /* panel still renders */ }
  return { byStage: byStage.rows, recent: recent.rows, openReports: open.rows, pendingLibrary, dailyBuffer,
    others: others.rows.map((r) => ({ traffic: r.traffic, n: int(r.n) })) };
}

// User feedback & ratings (migration 011): grown-ups' site rating (1..5 ★),
// kids' picture rating (1 😕 / 2 🙂 / 3 😍), contact messages, content reports,
// store-review prompts, and the implicit quality signal "re-roll" (Again on the
// same subject) relative to all successful drawings.
async function feedback(w, p, T) {
  const F = `ts >= $1 AND ts < $2 AND ($3 = 'all' OR platform = $3)`;
  const [site, siteDist, sitePrev, comments, pic, picBy, worst, contact, contactLatest, reports, prompts, reroll] = await Promise.all([
    db.query(`SELECT COUNT(*) AS n, AVG(rating)::float AS avg,
                     COUNT(*) FILTER (WHERE platform = 'web') AS web,
                     COUNT(*) FILTER (WHERE platform = 'ios') AS ios,
                     COUNT(*) FILTER (WHERE platform = 'android') AS android
                FROM feedback WHERE kind = 'site' AND ${F}`, [w.from, w.to, p]),
    db.query(`SELECT rating, COUNT(*) AS n FROM feedback WHERE kind = 'site' AND ${F} GROUP BY 1`, [w.from, w.to, p]),
    db.query(`SELECT COUNT(*) AS n, AVG(rating)::float AS avg FROM feedback WHERE kind = 'site' AND ${F}`, [w.prevFrom, w.prevTo, p]),
    db.query(`SELECT ts, platform, rating, comment, lang, country FROM feedback
               WHERE kind = 'site' AND comment IS NOT NULL AND ${F} ORDER BY ts DESC LIMIT 15`, [w.from, w.to, p]),
    db.query(`SELECT COUNT(*) AS n,
                     COUNT(*) FILTER (WHERE rating = 3) AS loved,
                     COUNT(*) FILTER (WHERE rating = 2) AS ok,
                     COUNT(*) FILTER (WHERE rating = 1) AS meh
                FROM feedback WHERE kind = 'picture' AND ${F}`, [w.from, w.to, p]),
    db.query(`SELECT 'provider' AS dim, COALESCE(provider, '—') AS key, COUNT(*) AS n, AVG(rating)::float AS avg
                FROM feedback WHERE kind = 'picture' AND ${F} GROUP BY 2
              UNION ALL
              SELECT 'difficulty', COALESCE(difficulty, '—'), COUNT(*), AVG(rating)::float
                FROM feedback WHERE kind = 'picture' AND ${F} GROUP BY 2
              ORDER BY 1, 3 DESC`, [w.from, w.to, p]),
    db.query(`SELECT subject_en AS subject, COUNT(*) AS n, AVG(rating)::float AS avg
                FROM feedback WHERE kind = 'picture' AND subject_en IS NOT NULL AND ${F}
               GROUP BY 1 HAVING COUNT(*) >= 2 ORDER BY avg ASC, n DESC LIMIT 10`, [w.from, w.to, p]),
    db.query(`SELECT COUNT(*) AS n FROM feedback WHERE kind = 'contact' AND ${F}`, [w.from, w.to, p]),
    db.query(`SELECT ts, platform, lang, country, LEFT(comment, 300) AS comment FROM feedback
               WHERE kind = 'contact' AND ${F} ORDER BY ts DESC LIMIT 5`, [w.from, w.to, p]),
    db.query(`SELECT reason, COUNT(*) AS n FROM content_reports
               WHERE created_at >= $1 AND created_at < $2 AND ($3 = 'all' OR platform = $3)
               GROUP BY 1 ORDER BY n DESC`, [w.from, w.to, p]),
    db.query(`SELECT event, COUNT(*) AS n FROM usage_events
               WHERE event IN ('review_prompt', 'review_store_open', 'feedback_open') AND ${T} AND ${F} GROUP BY 1`, [w.from, w.to, p]),
    db.query(`SELECT COUNT(*) FILTER (WHERE source = 'again') AS again, COUNT(*) AS ok
                FROM generation_log WHERE outcome = 'ok' AND ${T} AND ${F}`, [w.from, w.to, p]),
  ]);
  const dist = [1, 2, 3, 4, 5].map((r) => ({ rating: r, n: int(siteDist.rows.find((x) => x.rating === r)?.n) }));
  const ev = Object.fromEntries(prompts.rows.map((r) => [r.event, int(r.n)]));
  const pr = pic.rows[0];
  return {
    site: {
      n: int(site.rows[0].n), avg: site.rows[0].avg,
      prevN: int(sitePrev.rows[0].n), prevAvg: sitePrev.rows[0].avg,
      byPlatform: { web: int(site.rows[0].web), ios: int(site.rows[0].ios), android: int(site.rows[0].android) },
      distribution: dist, comments: comments.rows,
    },
    pictures: {
      n: int(pr.n), loved: int(pr.loved), ok: int(pr.ok), meh: int(pr.meh),
      byProvider: picBy.rows.filter((r) => r.dim === "provider").map((r) => ({ key: r.key, n: int(r.n), avg: r.avg })),
      byDifficulty: picBy.rows.filter((r) => r.dim === "difficulty").map((r) => ({ key: r.key, n: int(r.n), avg: r.avg })),
      lowestSubjects: worst.rows.map((r) => ({ subject: r.subject, n: int(r.n), avg: r.avg })),
    },
    contact: { n: int(contact.rows[0].n), latest: contactLatest.rows },
    contentReports: reports.rows.map((r) => ({ reason: r.reason, n: int(r.n) })),
    reviewPrompts: { shown: ev.review_prompt || 0, storeOpened: ev.review_store_open || 0, feedbackOpened: ev.feedback_open || 0 },
    reroll: { again: int(reroll.rows[0].again), drawings: int(reroll.rows[0].ok) },
  };
}

// Android vitals (Play Developer Reporting API, imported nightly). Rates are
// fractions; Play's "bad behaviour" thresholds are 1.09% crash / 0.47% ANR.
async function vitals(w, p) {
  if (p !== "all" && p !== "android") return null;
  const { rows } = await db.query(
    `SELECT day::text, metric, value FROM store_daily
      WHERE platform = 'android' AND metric IN ('crash_rate', 'crash_rate_user', 'anr_rate', 'anr_rate_user', 'vitals_users')
        AND day >= $1::date - 30 ORDER BY day`, [w.from]);
  const byDay = {};
  for (const r of rows) (byDay[r.day] ||= { day: r.day })[r.metric] = Number(r.value);
  const days = Object.values(byDay);
  return { days, latest: days[days.length - 1] || null, thresholds: { crash_rate_user: 0.0109, anr_rate_user: 0.0047 } };
}

// Cloudflare edge traffic for lalabuba.com (humans + bots), imported nightly.
async function edge(w, p) {
  if (p !== "all" && p !== "web") return null;
  const daily = await db.query(
    `SELECT day::text, metric, value FROM store_daily
      WHERE platform = 'web' AND metric IN ('cf_requests', 'cf_pageviews', 'cf_uniques', 'cf_threats', 'cf_cached')
        AND day >= $1::date AND day < $2::date ORDER BY day`, [w.from, w.to]);
  const countries = await db.query(
    `SELECT substring(metric FROM 7) AS country, SUM(value) AS n FROM store_daily
      WHERE platform = 'web' AND metric LIKE 'cf_cc:%' AND day >= $1::date AND day < $2::date
      GROUP BY 1 ORDER BY 2 DESC LIMIT 15`, [w.from, w.to]);
  const byDay = {};
  for (const r of daily.rows) (byDay[r.day] ||= { day: r.day })[r.metric.slice(3)] = Number(r.value);
  const days = Object.values(byDay);
  const sum = (k) => days.reduce((a, d) => a + (d[k] || 0), 0);
  return {
    days,
    totals: { requests: sum("requests"), pageviews: sum("pageviews"), threats: sum("threats"), cached: sum("cached"),
      uniquesPerDay: days.length ? sum("uniques") / days.length : null },
    countries: countries.rows.map((r) => ({ country: r.country, n: int(r.n) })),
  };
}

// Google Search Console (migration 020, store-import search_console). Not
// filtered by the traffic switch: Google's numbers about our pages.
const GSC_ROOTS = [
  ["en", "/en/"], ["de", "/de/"], ["fr", "/pages-a-colorier/"], ["es", "/paginas-para-colorear/"],
  ["pt", "/paginas-para-colorir/"], ["ru", "/raskraski/"], ["it", "/disegni-da-colorare/"],
  ["nl", "/kleurplaten/"], ["pl", "/kolorowanki/"], ["tr", "/boyama-sayfalari/"],
  ["zh", "/zhuose-ye/"], ["hi", "/rang-bharane-ke-chitra/"],
];
const GSC_HOMES = new Set(["fr", "es", "pt", "ru", "it", "nl", "pl", "tr", "zh", "hi"]);
/** Page language from its URL: hub roots, /<lang>/ homes, else English ("/" and info pages). */
function gscLang(url) {
  let path;
  try { path = new URL(url).pathname; } catch { return "?"; }
  for (const [lang, root] of GSC_ROOTS) if (path.startsWith(root)) return lang;
  const first = path.split("/")[1] || "";
  return GSC_HOMES.has(first) ? first : "en";
}

async function searchConsole(w) {
  const day = (d) => d.toISOString().slice(0, 10);
  const [pages, latest, index, reasons] = await Promise.all([
    db.query(`SELECT page, SUM(clicks) AS clicks, SUM(impressions) AS impressions, SUM(position_sum) AS pos
                FROM gsc_pages WHERE day >= $1::date AND day < $2::date GROUP BY page`, [day(w.from), day(w.to)]),
    db.query(`SELECT day::text, SUM(clicks) AS clicks, SUM(impressions) AS impressions, SUM(position_sum) AS pos
                FROM gsc_pages WHERE day = (SELECT MAX(day) FROM gsc_pages WHERE day < CURRENT_DATE) GROUP BY day`),
    db.query(`SELECT COUNT(*) AS checked, COUNT(*) FILTER (WHERE verdict = 'PASS') AS indexed, MAX(checked_at) AS last
                FROM gsc_index`),
    db.query(`SELECT COALESCE(coverage, 'unknown') AS coverage, COUNT(*) AS n FROM gsc_index
               WHERE verdict IS DISTINCT FROM 'PASS' GROUP BY 1 ORDER BY 2 DESC LIMIT 8`),
  ]);
  const row = (r) => {
    const imp = int(r.impressions), clicks = int(r.clicks);
    return { clicks, impressions: imp, ctr: imp ? clicks / imp : null, position: imp ? Number(r.pos) / imp : null };
  };
  const per = pages.rows.map((r) => ({ page: r.page, lang: gscLang(r.page), ...row(r) }));
  const byLang = {};
  for (const p of per) {
    const l = (byLang[p.lang] ||= { lang: p.lang, clicks: 0, impressions: 0, pos: 0 });
    l.clicks += p.clicks; l.impressions += p.impressions; l.pos += (p.position || 0) * p.impressions;
  }
  let submitted = null;
  try { submitted = (await require("./sitemap").sitemapUrlsAsync()).length; } catch { /* library not loaded */ }
  const ix = index.rows[0];
  const tot = per.reduce((a, p) => ({ clicks: a.clicks + p.clicks, impressions: a.impressions + p.impressions,
    pos: a.pos + (p.position || 0) * p.impressions }), { clicks: 0, impressions: 0, pos: 0 });
  return {
    totals: row(tot),
    latest: latest.rows[0] ? { day: latest.rows[0].day, ...row(latest.rows[0]) } : null,
    pages: per.sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions).slice(0, 25),
    langs: Object.values(byLang).map((l) => ({ lang: l.lang, ...row({ clicks: l.clicks, impressions: l.impressions, pos: l.pos }) }))
      .sort((a, b) => b.impressions - a.impressions),
    index: { submitted, checked: int(ix.checked), indexed: int(ix.indexed), last: ix.last },
    notIndexed: reasons.rows.map((r) => ({ coverage: r.coverage, n: int(r.n) })),
  };
}

// User activity per bucket, newest first — the table under the charts.
// Per-platform users, drawings and downloads come from series().
async function daily(w, p, T, bucket, ser, since) {
  const args = [w.from, w.to, p, bucket];
  const [news, ev] = await Promise.all([
    db.query(`SELECT ${per("first_seen", 4)} AS day, COUNT(*) AS n FROM usage_installs
               WHERE first_seen >= $1 AND first_seen < $2 AND ($3 = 'all' OR platform = $3) AND ${T} GROUP BY 1`, args),
    db.query(`SELECT ${per("ts", 4)} AS day,
                     COUNT(*) FILTER (WHERE event = 'page_view') AS page_views,
                     COUNT(*) FILTER (WHERE event = 'screen_view') AS screen_views,
                     COUNT(*) FILTER (WHERE event = 'complete') AS completed
                FROM usage_events WHERE ts >= $1 AND ts < $2 AND ($3 = 'all' OR platform = $3) AND ${T} GROUP BY 1`, args),
  ]);
  const by = (rows) => Object.fromEntries(rows.map((r) => [r.day, r]));
  const n = by(news.rows), e = by(ev.rows);
  const sum = (o) => ["web", "ios", "android", "app"].reduce((a, k) => a + (o[k] || 0), 0);
  return ser.days.map((day, i) => {
    const u = ser.activeUsers[i], d = ser.drawings[i], dl = ser.downloads[i];
    return markTracked({
      day, users: u._total, web: u.web || 0, ios: u.ios || 0, android: (u.android || 0) + (u.app || 0),
      newUsers: int(n[day]?.n), pageViews: int(e[day]?.page_views), screenViews: int(e[day]?.screen_views),
      drawings: sum(d), failed: d._fail || 0, completed: int(e[day]?.completed), downloads: sum(dl),
    }, since, bucket);
  }).reverse();
}

// First recorded row. Retention deletes old rows, so this also moves forward with
// it: older periods really are unknown.
async function trackingSince() {
  const { rows } = await db.query(
    `SELECT LEAST((SELECT MIN(ts) FROM usage_events), (SELECT MIN(ts) FROM generation_log)) AS since`);
  return rows[0].since ? new Date(rows[0].since).toISOString() : null;
}

// ── User journeys ────────────────────────────────────────────────────────────
// Installs (apps, and web visitors who consented to an install ID) active in the
// period, newest activity first. Unconsented web visitors have only a daily hash
// and are left out: they cannot be followed, by design.
async function journeys(w, p, T) {
  const { rows } = await db.query(
    `WITH a AS (
       SELECT install_id, ts, platform, app_version, country, event, NULL::text AS outcome
         FROM usage_events WHERE install_id IS NOT NULL AND ts >= $1 AND ts < $2 AND ($3 = 'all' OR platform = $3) AND ${T}
       UNION ALL
       SELECT install_id, ts, platform, app_version, country, NULL, outcome
         FROM generation_log WHERE install_id IS NOT NULL AND ts >= $1 AND ts < $2 AND ($3 = 'all' OR platform = $3) AND ${T})
     SELECT a.install_id::text AS id,
            (array_agg(a.platform ORDER BY a.ts DESC))[1] AS platform,
            (array_agg(a.app_version ORDER BY a.ts DESC) FILTER (WHERE a.app_version IS NOT NULL))[1] AS version,
            (array_agg(a.country ORDER BY a.ts DESC) FILTER (WHERE a.country IS NOT NULL))[1] AS country,
            MIN(i.first_seen) AS first_seen, MIN(i.acq_source) AS acq_source, MAX(a.ts) AS last,
            COUNT(DISTINCT (a.ts AT TIME ZONE 'UTC')::date) AS days,
            COUNT(*) FILTER (WHERE a.event = 'app_open') AS opens,
            COUNT(*) FILTER (WHERE a.event = 'screen_view') AS screens,
            COUNT(*) FILTER (WHERE a.outcome = 'ok') AS drawings,
            COUNT(*) FILTER (WHERE a.outcome IS NOT NULL AND a.outcome <> 'ok') AS refused,
            COUNT(*) FILTER (WHERE a.event = 'complete') AS completed,
            COUNT(*) FILTER (WHERE a.event IN ('save', 'print', 'share', 'share_art', 'community_share', 'challenge_create')) AS kept
       FROM a LEFT JOIN usage_installs i ON i.install_id = a.install_id
      GROUP BY a.install_id ORDER BY last DESC LIMIT 100`, [w.from, w.to, p]);
  return rows.map((r) => ({ ...r, days: int(r.days), opens: int(r.opens), screens: int(r.screens), drawings: int(r.drawings),
    refused: int(r.refused), completed: int(r.completed), kept: int(r.kept) }));
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Everything one install did (all traffic classes, so nothing is hidden), newest first. */
async function getJourney(id) {
  if (!UUID_RE.test(String(id || ""))) return null;
  const [inst, steps] = await Promise.all([
    db.query(`SELECT platform, first_seen, last_seen, first_version, country, acq_source, acq_medium, acq_campaign, traffic
                FROM usage_installs WHERE install_id = $1`, [id]),
    db.query(`SELECT ts, 'event' AS kind, event AS what, screen AS detail, props, platform, app_version, traffic
                FROM usage_events WHERE install_id = $1
              UNION ALL
              SELECT ts, 'draw', outcome, source,
                     jsonb_strip_nulls(jsonb_build_object('subject', COALESCE(subject_en, subject_raw), 'difficulty', difficulty,
                                                          'provider', provider, 'ms', latency_ms)),
                     platform, app_version, traffic
                FROM generation_log WHERE install_id = $1
              ORDER BY ts DESC LIMIT 500`, [id]),
  ]);
  return { id, install: inst.rows[0] || null, steps: steps.rows, truncated: steps.rows.length === 500 };
}

// ── Behaviour: why people stop (challenge links, bounces, refusals, drop-off, errors)
const num = (v) => (v == null ? null : Math.round(Number(v)));
async function behaviour(w, p, T) {
  const P = [w.from, w.to, p];
  const scope = `ts >= $1 AND ts < $2 AND ($3 = 'all' OR platform = $3)`;
  const [links, opens, bounce, refused, abandon, done, errors, consent] = await Promise.all([
    // Per challenge link (props.cid, since 2026-11-21): who opened it and how far they got.
    // Openers are people (traffic filter); previews = link scanners / no interaction.
    db.query(`SELECT props->>'cid' AS cid,
                     MIN(ts) FILTER (WHERE event = 'challenge_create') AS created,
                     MIN(platform) FILTER (WHERE event = 'challenge_create') AS made_on,
                     COUNT(DISTINCT COALESCE(install_id::text, visitor_hash)) FILTER (WHERE event = 'challenge_open' AND ${T}) AS openers,
                     COUNT(DISTINCT COALESCE(install_id::text, visitor_hash)) FILTER (WHERE event = 'challenge_open' AND traffic IN ('bot', 'unengaged')) AS previews,
                     COUNT(DISTINCT COALESCE(install_id::text, visitor_hash)) FILTER (WHERE event = 'picture_open' AND ${T}) AS opened,
                     COUNT(DISTINCT COALESCE(install_id::text, visitor_hash)) FILTER (WHERE event = 'first_fill' AND ${T}) AS filled,
                     COUNT(DISTINCT COALESCE(install_id::text, visitor_hash)) FILTER (WHERE event = 'complete' AND ${T}) AS completed
                FROM usage_events WHERE props ? 'cid' AND ${scope}
               GROUP BY 1 ORDER BY openers DESC, created DESC NULLS LAST LIMIT 20`, P),
    // Every challenge open by traffic class, whatever the mode, so previews are visible.
    db.query(`SELECT traffic, COUNT(*) AS n, COUNT(DISTINCT COALESCE(install_id::text, visitor_hash)) AS uids,
                     COUNT(*) FILTER (WHERE NOT COALESCE(props ? 'cid', false)) AS no_cid
                FROM usage_events WHERE event = 'challenge_open' AND ${scope} GROUP BY 1 ORDER BY n DESC`, P),
    // Left without interacting (web, traffic 'unengaged'): per landing page, visitor-days,
    // and from page_leave (since 2026-11-21) device, time on page and scroll depth.
    db.query(`WITH v AS (
                SELECT rtrim(screen, '/') AS page, COUNT(DISTINCT (visitor_hash, (ts AT TIME ZONE 'UTC')::date)) AS visits
                  FROM usage_events WHERE event = 'page_view' AND platform = 'web' AND traffic = 'unengaged' AND ${scope}
                 GROUP BY 1),
              l AS (
                SELECT rtrim(screen, '/') AS page, COUNT(*) AS leaves,
                       COUNT(*) FILTER (WHERE props->>'dev' = 'phone') AS phone,
                       COUNT(*) FILTER (WHERE props->>'dev' = 'tablet') AS tablet,
                       COUNT(*) FILTER (WHERE props->>'dev' = 'desktop') AS desktop,
                       percentile_cont(0.5) WITHIN GROUP (ORDER BY (props->>'secs')::float) AS secs,
                       percentile_cont(0.5) WITHIN GROUP (ORDER BY (props->>'depth')::float) AS depth,
                       COUNT(*) FILTER (WHERE (props->>'secs')::float < 10) AS quick
                  FROM usage_events WHERE event = 'page_leave' AND platform = 'web' AND traffic = 'unengaged' AND ${scope}
                 GROUP BY 1)
              SELECT COALESCE(v.page, l.page) AS page, COALESCE(v.visits, 0) AS visits, COALESCE(l.leaves, 0) AS leaves,
                     COALESCE(l.phone, 0) AS phone, COALESCE(l.tablet, 0) AS tablet, COALESCE(l.desktop, 0) AS desktop,
                     l.secs, l.depth, COALESCE(l.quick, 0) AS quick
                FROM v FULL JOIN l ON l.page = v.page
               ORDER BY COALESCE(v.visits, 0) DESC, COALESCE(l.leaves, 0) DESC LIMIT 20`, P),
    // Drawings that did not come back as a picture, by reason.
    db.query(`SELECT outcome, platform, COUNT(*) AS n FROM generation_log
               WHERE outcome <> 'ok' AND ${scope} AND ${T} GROUP BY 1, 2 ORDER BY n DESC`, P),
    // Pictures left unfinished (props.pct) per platform + difficulty, against finished ones.
    db.query(`SELECT platform, COALESCE(props->>'difficulty', '?') AS difficulty, COUNT(*) AS n,
                     percentile_cont(0.5) WITHIN GROUP (ORDER BY (props->>'pct')::float) AS median,
                     COUNT(*) FILTER (WHERE (props->>'pct')::float < 25) AS q1,
                     COUNT(*) FILTER (WHERE (props->>'pct')::float >= 25 AND (props->>'pct')::float < 50) AS q2,
                     COUNT(*) FILTER (WHERE (props->>'pct')::float >= 50 AND (props->>'pct')::float < 75) AS q3,
                     COUNT(*) FILTER (WHERE (props->>'pct')::float >= 75) AS q4
                FROM usage_events WHERE event = 'abandon' AND ${scope} AND ${T} GROUP BY 1, 2`, P),
    // Finished, split by who did the last part (growth plan L12b, CP2): props.mode =
    // 'autofill' when "✨ Fill the rest" coloured the remaining areas (web 2026-11-28, app 1.0.29).
    db.query(`SELECT platform, COALESCE(props->>'difficulty', '?') AS difficulty, COUNT(*) AS n,
                     COUNT(*) FILTER (WHERE props->>'mode' = 'autofill') AS autofill
                FROM usage_events WHERE event = 'complete' AND ${scope} AND ${T} GROUP BY 1, 2`, P),
    // App/web errors by class (props.reason, sent by app 1.0.27+ / web since 2026-11-21).
    db.query(`SELECT platform, COALESCE(props->>'reason', '(no type: older build)') AS reason, COALESCE(screen, '—') AS screen,
                     COUNT(*) AS n, COUNT(*) FILTER (WHERE props->>'fatal' = 'true') AS fatal, MAX(app_version) AS version
                FROM usage_events WHERE event = 'error' AND ${scope} AND ${T}
               GROUP BY 1, 2, 3 ORDER BY n DESC LIMIT 20`, P),
    // Web visitor-days that carry a lasting ID (analytics consent) — the only web
    // visitors whose return on D1/D7 can be seen.
    db.query(`SELECT COUNT(DISTINCT (COALESCE(install_id::text, visitor_hash), (ts AT TIME ZONE 'UTC')::date)) AS days,
                     COUNT(DISTINCT (install_id, (ts AT TIME ZONE 'UTC')::date)) FILTER (WHERE install_id IS NOT NULL) AS with_id
                FROM usage_events WHERE platform = 'web' AND ts >= $1 AND ts < $2 AND ${T} AND $3 IN ('all', 'web')`, P),
  ]);
  const drop = {};
  const key = (r) => `${r.platform}|${r.difficulty}`;
  for (const r of abandon.rows) drop[key(r)] = { platform: r.platform, difficulty: r.difficulty, left: int(r.n), completed: 0,
    bySelf: 0, byAutofill: 0, median: num(r.median), q: [int(r.q1), int(r.q2), int(r.q3), int(r.q4)] };
  for (const r of done.rows) {
    const d = (drop[key(r)] ||= { platform: r.platform, difficulty: r.difficulty, left: 0, median: null, q: [0, 0, 0, 0] });
    d.completed = int(r.n);
    d.byAutofill = int(r.autofill);
    d.bySelf = d.completed - d.byAutofill;
  }
  const webRet = p === "all" || p === "web" ? await retention(w, "web", T) : null;
  return {
    challengeLinks: links.rows.map((r) => ({ cid: r.cid, created: r.created, madeOn: r.made_on, openers: int(r.openers), previews: int(r.previews),
      opened: int(r.opened), filled: int(r.filled), completed: int(r.completed) })),
    challengeOpens: opens.rows.map((r) => ({ traffic: r.traffic, n: int(r.n), uids: int(r.uids), noCid: int(r.no_cid) })),
    bounce: bounce.rows.map((r) => ({ page: r.page || "/", visits: int(r.visits), leaves: int(r.leaves), phone: int(r.phone), tablet: int(r.tablet),
      desktop: int(r.desktop), secs: num(r.secs), depth: num(r.depth), quick: int(r.quick) })),
    refused: refused.rows.map((r) => ({ outcome: r.outcome, platform: r.platform, n: int(r.n) })),
    dropoff: Object.values(drop).sort((a, b) => (b.left + b.completed) - (a.left + a.completed)),
    errors: errors.rows.map((r) => ({ platform: r.platform, reason: r.reason, screen: r.screen, n: int(r.n), fatal: int(r.fatal), version: r.version })),
    web: { visitorDays: int(consent.rows[0].days), withId: int(consent.rows[0].with_id), retention: webRet },
  };
}

// Parts the page can ask for (GET /api/admin/stats?parts=a,b). Without parts
// the response has every legacy part (scripts and older pages rely on that).
const PARTS = ["kpis", "store", "series", "daily", "prompts", "usage", "acquisition", "retention", "stickiness",
  "health", "safety", "classes", "feedback", "vitals", "edge", "journeys", "behaviour", "search", "returns", "unsplit", "imports",
  "scorecard", "digest", "origin", "searchFunnel", "ranking", "season", "freshness", "checkpoint", "parentPack"];
const LEGACY = ["kpis", "store", "series", "daily", "prompts", "usage", "acquisition", "retention", "stickiness",
  "health", "feedback", "vitals", "edge", "journeys", "behaviour", "search", "returns", "unsplit"];

async function getStats({ range = "7d", platform = "all", at, from, to, traffic = "human", bucket, parts } = {}) {
  if (!RANGES.includes(range)) range = "7d";
  if (!PLATFORMS.includes(platform)) platform = "all";
  if (!TRAFFIC.includes(traffic)) traffic = "human";
  const w = rangeWindow(range, { at, from, to });
  if (!BUCKETS.includes(bucket)) bucket = defaultBucket(w.days);
  const T = trafficFilter(traffic);
  const legacy = !parts;
  const want = new Set(legacy ? LEGACY : String(parts).split(",").map((x) => x.trim()).filter((x) => PARTS.includes(x)));
  const extra = require("./stats-extra");
  const web = platform === "all" || platform === "web";
  const since = await trackingSince();
  const job = (k, fn) => (want.has(k) ? Promise.resolve().then(fn) : Promise.resolve(undefined));
  const out = {};
  const needSeries = want.has("series") || want.has("daily");
  const [k, s, ser, pr, us, acq, ret, stick, h, fb, vit, ed, jr, bh, rt, saf, trf, imp,
    sc, dg, og, sf, rk, se, fr, cp, pp, gsc] = await Promise.all([
    job("kpis", () => kpis(w, platform, T, since)), job("store", () => store(w, platform)),
    needSeries ? series(w, platform, T, bucket, since) : undefined,
    job("prompts", () => prompts(w, platform, T)), job("usage", () => usage(w, platform, T)),
    job("acquisition", () => acquisition(w, platform, T)), job("retention", () => retention(w, platform, T)),
    job("stickiness", () => stickiness(w, platform, T, since)),
    job("health", () => health(w, platform, T, { withSafety: legacy, withTraffic: legacy })),
    job("feedback", () => feedback(w, platform, T)), job("vitals", () => vitals(w, platform)), job("edge", () => edge(w, platform)),
    job("journeys", () => journeys(w, platform, T)), job("behaviour", () => behaviour(w, platform, T)), job("returns", () => returns(T)),
    job("safety", () => safetyReview(w, T)), job("classes", () => trafficClasses(w, platform)),
    job("imports", async () => (await db.query(`SELECT source, ran_at, ok, detail FROM store_import_status ORDER BY source`)).rows),
    job("scorecard", () => extra.scorecard(T)), job("digest", () => extra.digest(T)), job("origin", () => extra.origin(T)),
    job("searchFunnel", () => (web ? extra.searchFunnel(w, platform, T) : null)), job("ranking", () => extra.ranking()),
    job("season", () => extra.season()), job("freshness", () => extra.freshness()),
    job("checkpoint", () => extra.checkpoint(T)),
    job("parentPack", () => require("./parent-pack").stats()),
    job("search", async () => {
      if (!web) return null;
      const g = await searchConsole(w);
      try { g.terms = await require("./search-terms").termsPanel(w); }
      catch (err) { console.error("[stats] search terms:", err.message); g.terms = null; }
      return g;
    }),
  ]);
  // Store builds older than 1.0.24 cannot tell iOS from Android ("app"), so an
  // iOS or Android view says how much of the period it cannot include.
  let unsplit = null;
  if (want.has("unsplit") && (platform === "ios" || platform === "android")) {
    const { rows } = await db.query(
      `SELECT COUNT(*) FILTER (WHERE outcome = 'ok') AS drawings, COUNT(DISTINCT install_id) AS users
         FROM generation_log WHERE platform = 'app' AND ts >= $1 AND ts < $2 AND ${T}`, [w.from, w.to]);
    unsplit = { drawings: int(rows[0].drawings), users: int(rows[0].users) };
  }
  const day = (d) => d.toISOString().slice(0, 10);
  const sinceMs = since ? new Date(since).getTime() : null;
  Object.assign(out, {
    generatedAt: new Date().toISOString(), range, platform, traffic, bucket,
    from: day(w.from), to: day(new Date(w.to - 1)), days: w.days,
    prevFrom: day(w.prevFrom), prevTo: day(new Date(w.prevTo - 1)),
    // Usage numbers of a period before tracking started are unknown, not zero.
    trackingSince: since,
    tracked: sinceMs != null && w.to.getTime() > sinceMs,
    prevTracked: sinceMs != null && w.prevTo.getTime() > sinceMs,
  });
  const put = (key, v) => { if (want.has(key)) out[key] = v; };
  put("parentPack", pp);
  put("kpis", k); put("store", s); if (want.has("series")) out.series = ser;
  if (want.has("daily")) out.daily = await daily(w, platform, T, bucket, ser, since);
  put("prompts", pr); put("usage", us); put("acquisition", acq); put("retention", ret); put("stickiness", stick);
  put("health", h); put("feedback", fb); put("vitals", vit); put("edge", ed); put("unsplit", unsplit);
  put("journeys", jr); put("behaviour", bh); put("search", gsc); put("returns", rt);
  put("safety", saf); put("classes", trf); put("imports", imp);
  put("scorecard", sc); put("digest", dg); put("origin", og); put("searchFunnel", sf); put("ranking", rk); put("season", se); put("freshness", fr); put("checkpoint", cp);
  return out;
}

module.exports = {
  getJourney,
  getStats, RANGES, PLATFORMS, TRAFFIC, BUCKETS, PARTS,
  _rangeWindow: rangeWindow, _bucketStart: bucketStart, _bucketList: bucketList, _defaultBucket: defaultBucket,
  _markTracked: markTracked, _gscLang: gscLang, _trackedDays: trackedDays, _trafficFilter: trafficFilter,
};
