"use strict";
// Owner panels for /admin/stats (2026-12-19): scorecard, Monday digest, return
// rate by origin, search → colouring per page, ranking trend, season panel and
// data freshness. Each is a separate part of GET /api/admin/stats?parts=… so
// the page loads them only when their section is on screen. All days are UTC,
// weeks start on Monday (like date_trunc). `T` is the traffic filter from
// lib/stats.js ("traffic = 'human'" or "TRUE").

const db = require("./db");

const DAY_MS = 86_400_000;
const int = (v) => Number(v || 0);
const iso = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10));

/** Monday 00:00 UTC of the week containing `d`. */
function mondayOf(d = new Date()) {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  t.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7));
  return t;
}
const addDays = (d, n) => new Date(d.getTime() + n * DAY_MS);

// Growth-plan targets (docs/GROWTH-PLAN.md §4/§8). null = no target, trend only.
const TARGETS = {
  wac: { target: 120, label: "Weekly Active Colourers", unit: "n", note: "distinct people with ≥1 first colour (web IDs rotate daily → upper bound)" },
  users: { target: null, label: "Coloured, printed or PDF", unit: "n", note: "distinct people with ≥1 first colour, print or PDF download; prints from the coloring pages are counted since 2026-12-24 (before: only from the canvas)" },
  searchClicks: { target: 150, label: "Google clicks", unit: "n", note: "web search, Search Console; target from growth plan §1.4 (baseline 45/week, 12-03); last 2–3 days provisional" },
  firstColour: { target: null, label: "First colour per picture opened", unit: "pct", note: "web + app: first_fill ÷ picture_open" },
  finish: { target: null, label: "Finished per first colour", unit: "pct", note: "complete ÷ first_fill" },
  appD7: { target: 0.08, label: "App D7 return", unit: "pct", note: "installs of that week active again exactly 7 days later (only weeks whose day 7 is over)" },
  installs: { target: null, label: "New app installs", unit: "n", note: "first seen iOS + Android installs (our IDs)" },
  webReturn: { target: null, label: "Web returning share", unit: "pct", note: "consenting web visitors only (~4 % of visitors, 4–30 visits a week): too few to judge, so no target" },
};

// Every metric per Monday week from `from` (a Monday) to now.
async function weekly(T, from) {
  const wk = "date_trunc('week', ts AT TIME ZONE 'UTC')::date";
  const [ev, gen, inst, gsc, coh, web] = await Promise.all([
    db.query(`SELECT ${wk} AS wk,
                COUNT(DISTINCT COALESCE(install_id::text, visitor_hash)) AS active,
                COUNT(*) FILTER (WHERE event = 'picture_open') AS opens,
                COUNT(*) FILTER (WHERE event = 'first_fill') AS fills,
                COUNT(*) FILTER (WHERE event = 'complete') AS completes,
                COUNT(DISTINCT COALESCE(install_id::text, visitor_hash)) FILTER (WHERE event = 'first_fill') AS wac,
                COUNT(DISTINCT COALESCE(install_id::text, visitor_hash)) FILTER (WHERE event IN ('first_fill', 'print', 'pack_download')) AS users,
                COUNT(*) FILTER (WHERE event = 'challenge_create') AS challenges,
                COUNT(*) FILTER (WHERE event = 'challenge_open') AS challenge_opens
              FROM usage_events WHERE ts >= $1 AND ${T} GROUP BY 1`, [from]),
    db.query(`SELECT ${wk} AS wk, COUNT(*) FILTER (WHERE outcome = 'ok') AS drawings,
                COUNT(*) FILTER (WHERE outcome <> 'ok') AS refused_or_failed
              FROM generation_log WHERE ts >= $1 AND ${T} GROUP BY 1`, [from]),
    db.query(`SELECT date_trunc('week', first_seen AT TIME ZONE 'UTC')::date AS wk, COUNT(*) AS n
              FROM usage_installs WHERE platform IN ('ios', 'android') AND first_seen >= $1 AND ${T} GROUP BY 1`, [from]),
    db.query(`SELECT date_trunc('week', day)::date AS wk, SUM(clicks) AS clicks, SUM(impressions) AS impressions,
                MAX(day) AS last_day
              FROM gsc_pages WHERE day >= $1::date GROUP BY 1`, [iso(from)]),
    // D7 per weekly app cohort, counted only once day 7 is over.
    db.query(`WITH c AS (
                SELECT install_id, (first_seen AT TIME ZONE 'UTC')::date AS d0 FROM usage_installs
                 WHERE platform IN ('ios', 'android') AND first_seen >= $1 AND ${T}),
              act AS (
                SELECT install_id, (ts AT TIME ZONE 'UTC')::date AS d FROM usage_events WHERE install_id IS NOT NULL AND ts >= $1 AND ${T}
                UNION
                SELECT install_id, (ts AT TIME ZONE 'UTC')::date FROM generation_log WHERE install_id IS NOT NULL AND ts >= $1 AND ${T})
              SELECT date_trunc('week', c.d0)::date AS wk,
                COUNT(*) FILTER (WHERE c.d0 + 7 < CURRENT_DATE) AS b7,
                COUNT(*) FILTER (WHERE c.d0 + 7 < CURRENT_DATE AND EXISTS (SELECT 1 FROM act a WHERE a.install_id = c.install_id AND a.d = c.d0 + 7)) AS r7
              FROM c GROUP BY 1`, [from]),
    db.query(`SELECT ${wk} AS wk, COUNT(*) AS visits,
                COUNT(*) FILTER (WHERE props->>'ret' IN ('d1', 'd2_7', 'd8')) AS returning
              FROM usage_events WHERE event = 'app_open' AND platform = 'web' AND props ? 'ret' AND ts >= $1 AND ${T} GROUP BY 1`, [from]),
  ]);
  const weeks = {};
  const get = (w) => (weeks[iso(w)] ||= { week: iso(w) });
  for (const r of ev.rows) Object.assign(get(r.wk), { active: int(r.active), opens: int(r.opens), fills: int(r.fills), completes: int(r.completes),
    wac: int(r.wac), users: int(r.users), challenges: int(r.challenges), challengeOpens: int(r.challenge_opens) });
  for (const r of gen.rows) Object.assign(get(r.wk), { drawings: int(r.drawings), refusedOrFailed: int(r.refused_or_failed) });
  for (const r of inst.rows) get(r.wk).installs = int(r.n);
  for (const r of gsc.rows) Object.assign(get(r.wk), { searchClicks: int(r.clicks), searchImpressions: int(r.impressions), gscLastDay: iso(r.last_day) });
  for (const r of coh.rows) Object.assign(get(r.wk), { d7: [int(r.r7), int(r.b7)] });
  for (const r of web.rows) Object.assign(get(r.wk), { webVisits: int(r.visits), webReturning: int(r.returning) });
  return weeks;
}

function metricValue(key, w) {
  if (!w) return null;
  switch (key) {
    case "wac": return w.wac ?? 0;
    case "users": return w.users ?? 0;
    case "searchClicks": return w.searchClicks ?? null;
    case "firstColour": return w.opens ? (w.fills || 0) / w.opens : null;
    case "finish": return w.fills ? (w.completes || 0) / w.fills : null;
    case "appD7": return w.d7 && w.d7[1] ? w.d7[0] / w.d7[1] : null;
    case "installs": return w.installs ?? 0;
    case "webReturn": return w.webVisits ? (w.webReturning || 0) / w.webVisits : null;
    default: return null;
  }
}

/** Last 5 Monday weeks (newest first; the first is the running week) × the growth-plan metrics. */
async function scorecard(T, now = new Date()) {
  const thisMon = mondayOf(now);
  const from = addDays(thisMon, -7 * 5); // one more week back for the D7 cohorts
  const weeks = await weekly(T, from);
  const list = [0, 1, 2, 3, 4].map((i) => iso(addDays(thisMon, -7 * i)));
  const rows = Object.keys(TARGETS).map((key) => {
    const t = TARGETS[key];
    const values = list.map((wk) => metricValue(key, weeks[wk]));
    // Judge on the last complete week (index 1); D7 needs the cohort from two weeks back.
    let ji = 1;
    if (key === "appD7") { ji = values.findIndex((v, i) => i >= 1 && v != null); if (ji < 0) ji = 1; }
    const judged = values[ji] ?? null, prev = values[ji + 1] ?? null;
    let status = "trend";
    if (t.target != null && judged != null) status = judged >= t.target ? "met" : judged >= t.target * 0.5 ? "half" : "below";
    return { key, label: t.label, unit: t.unit, note: t.note, target: t.target, values, judged, prev,
      direction: judged == null || prev == null ? null : judged > prev ? "up" : judged < prev ? "down" : "flat", status };
  });
  return { weeks: list, running: list[0], rows };
}

/** Monday digest: the last complete week against the one before, as data and as plain text. */
async function digest(T, now = new Date()) {
  const thisMon = mondayOf(now);
  const last = addDays(thisMon, -7), before = addDays(thisMon, -14);
  const weeks = await weekly(T, addDays(thisMon, -21));
  const a = weeks[iso(last)] || {}, b = weeks[iso(before)] || {};
  const lines = [
    ["People active", a.active, b.active],
    ["Pictures drawn", a.drawings, b.drawings],
    ["Pictures opened", a.opens, b.opens],
    ["First colours", a.fills, b.fills],
    ["Finished pictures", a.completes, b.completes],
    ["Weekly Active Colourers", a.wac, b.wac],
    ["Coloured, printed or PDF", a.users, b.users],
    ["New app installs", a.installs, b.installs],
    ["Google clicks", a.searchClicks, b.searchClicks],
    ["Google impressions", a.searchImpressions, b.searchImpressions],
    ["Challenge links made", a.challenges, b.challenges],
    ["Challenge links opened", a.challengeOpens, b.challengeOpens],
  ].map(([label, cur, prev]) => ({ label, cur: cur ?? 0, prev: prev ?? 0 }));
  const { rows: movers } = await db.query(
    `SELECT query, SUM(clicks) FILTER (WHERE day >= $1::date) AS c1, SUM(clicks) FILTER (WHERE day < $1::date) AS c0,
            SUM(impressions) FILTER (WHERE day >= $1::date) AS i1, SUM(impressions) FILTER (WHERE day < $1::date) AS i0
       FROM gsc_queries WHERE search_type = 'web' AND day >= $2::date AND day < $3::date
      GROUP BY 1 HAVING SUM(impressions) >= 20
      ORDER BY (COALESCE(SUM(clicks) FILTER (WHERE day >= $1::date), 0) - COALESCE(SUM(clicks) FILTER (WHERE day < $1::date), 0)) DESC,
               (COALESCE(SUM(impressions) FILTER (WHERE day >= $1::date), 0) - COALESCE(SUM(impressions) FILTER (WHERE day < $1::date), 0)) DESC
      LIMIT 5`, [iso(last), iso(before), iso(thisMon)]);
  const top = movers.map((r) => ({ query: r.query, clicks: int(r.c1), prevClicks: int(r.c0), impressions: int(r.i1), prevImpressions: int(r.i0) }));
  const ch = (c, p) => (p ? `${c >= p ? "+" : "−"}${Math.abs(Math.round(((c - p) / p) * 100))} %` : c ? "new" : "±0");
  const period = `${iso(last)} → ${iso(addDays(last, 6))}`;
  const text = [`Lalabuba — week ${period} (real users, UTC), vs the week before`, ""]
    .concat(lines.map((l) => `${l.label}: ${l.cur} (${l.prev}, ${ch(l.cur, l.prev)})`))
    .concat(top.length ? ["", "Search terms that gained most (clicks, impressions):"].concat(top.map((t) => `  ${t.query}: ${t.clicks} (${t.prevClicks}) clicks, ${t.impressions} (${t.prevImpressions}) impr.`)) : [])
    .concat(["", "Google's last 2–3 days are provisional. Full dashboard: https://lalabuba.com/admin/stats"]).join("\n");
  return { week: iso(last), period, lines, top, text };
}

// First-touch origin of an install → a readable channel.
function originOf(r) {
  const s = (r.acq_source || "").toLowerCase(), m = (r.acq_medium || "").toLowerCase();
  if (s === "print") return "Printed sheet (QR)";
  if (s === "web-banner") return "Web → app banner";
  if (/-pack$/.test(s) || s === "topic-pack") return "PDF pack";
  if (s === "challenge" || m === "challenge") return "Challenge link";
  if (/google/.test(s) && r.platform === "web") return "Google";
  if (s === "google-play") return "Google Play (organic)";
  if (/bing|duckduckgo|yandex|ecosia|yahoo/.test(s)) return "Other search engines";
  if (/pinterest/.test(s)) return "Pinterest";
  if (/instagram|facebook|whatsapp|t\.co|twitter|tiktok/.test(s)) return "Social";
  if (s === "coloring-page") return "Coloring page → app";
  if (!s) return r.platform === "ios" ? "App Store" : r.platform === "android" ? "Google Play (no referrer)" : r.platform === "web" ? "Direct / unknown" : "Old app build";
  return s;
}

/** Return rate by origin: installs (and consenting web IDs) first seen in the last 90 days. */
async function origin(T) {
  const since = new Date(Date.now() - 90 * DAY_MS);
  const { rows } = await db.query(
    `WITH c AS (
       SELECT install_id, platform, acq_source, acq_medium, (first_seen AT TIME ZONE 'UTC')::date AS d0
         FROM usage_installs WHERE first_seen >= $1 AND ${T}),
     act AS (
       SELECT install_id, (ts AT TIME ZONE 'UTC')::date AS d FROM usage_events WHERE install_id IS NOT NULL AND ts >= $1 AND ${T}
       UNION
       SELECT install_id, (ts AT TIME ZONE 'UTC')::date FROM generation_log WHERE install_id IS NOT NULL AND ts >= $1 AND ${T})
     SELECT c.platform, c.acq_source, c.acq_medium, COUNT(*) AS n,
       COUNT(*) FILTER (WHERE c.d0 + 1 < CURRENT_DATE) AS b1,
       COUNT(*) FILTER (WHERE c.d0 + 1 < CURRENT_DATE AND EXISTS (SELECT 1 FROM act a WHERE a.install_id = c.install_id AND a.d = c.d0 + 1)) AS r1,
       COUNT(*) FILTER (WHERE c.d0 + 7 < CURRENT_DATE) AS b7,
       COUNT(*) FILTER (WHERE c.d0 + 7 < CURRENT_DATE AND EXISTS (SELECT 1 FROM act a WHERE a.install_id = c.install_id AND a.d > c.d0 AND a.d <= c.d0 + 7)) AS rw
     FROM c GROUP BY 1, 2, 3`, [since]);
  const by = {};
  for (const r of rows) {
    const k = `${r.platform === "web" ? "web" : r.platform === "app" ? "app" : "app"}|${originOf(r)}`;
    const o = (by[k] ||= { origin: originOf(r), surface: r.platform === "web" ? "web" : "app", platforms: {}, n: 0, b1: 0, r1: 0, b7: 0, rw: 0 });
    o.n += int(r.n); o.b1 += int(r.b1); o.r1 += int(r.r1); o.b7 += int(r.b7); o.rw += int(r.rw);
    o.platforms[r.platform] = (o.platforms[r.platform] || 0) + int(r.n);
  }
  return Object.values(by).sort((a, b) => b.n - a.n)
    .map((o) => ({ ...o, d1: o.b1 ? o.r1 / o.b1 : null, week: o.b7 ? o.rw / o.b7 : null }));
}

const pathOf = (u) => {
  try { return new URL(u, "https://lalabuba.com").pathname.replace(/\/+$/, "") || "/"; } catch { return String(u); }
};

/** Per landing page: Google clicks → visitors → colour click → picture → first colour → finished. */
async function searchFunnel(w, p, T) {
  const day = (d) => d.toISOString().slice(0, 10);
  const [g, steps, views] = await Promise.all([
    db.query(`SELECT page, SUM(clicks) AS clicks, SUM(impressions) AS impressions, SUM(position_sum) AS pos
                FROM gsc_pages WHERE day >= $1::date AND day < $2::date GROUP BY page HAVING SUM(clicks) > 0`, [day(w.from), day(w.to)]),
    db.query(`SELECT rtrim(props->>'lp', '/') AS lp,
                     COUNT(*) FILTER (WHERE event = 'page_cta_open') AS cta,
                     COUNT(*) FILTER (WHERE event = 'picture_open')  AS opened,
                     COUNT(*) FILTER (WHERE event = 'first_fill')    AS filled,
                     COUNT(*) FILTER (WHERE event = 'complete')      AS completed
                FROM usage_events
               WHERE event IN ('page_cta_open', 'picture_open', 'first_fill', 'complete') AND props ? 'lp'
                 AND ts >= $1 AND ts < $2 AND ($3 = 'all' OR platform = $3) AND ${T}
               GROUP BY 1`, [w.from, w.to, p]),
    db.query(`SELECT rtrim(screen, '/') AS lp, COUNT(DISTINCT COALESCE(install_id::text, visitor_hash)) AS visitors
                FROM usage_events
               WHERE event = 'page_view' AND platform = 'web' AND ts >= $1 AND ts < $2 AND ${T}
               GROUP BY 1`, [w.from, w.to]),
  ]);
  const S = new Map(steps.rows.map((r) => [r.lp || "/", r]));
  const V = new Map(views.rows.map((r) => [r.lp || "/", int(r.visitors)]));
  const byPath = {};
  for (const r of g.rows) {
    const path = pathOf(r.page);
    const o = (byPath[path] ||= { page: path, clicks: 0, impressions: 0, pos: 0 });
    o.clicks += int(r.clicks); o.impressions += int(r.impressions); o.pos += Number(r.pos);
  }
  return Object.values(byPath).sort((a, b) => b.clicks - a.clicks).slice(0, 30).map((o) => {
    const s = S.get(o.page) || {};
    return { page: o.page, clicks: o.clicks, impressions: o.impressions, position: o.impressions ? o.pos / o.impressions : null,
      visitors: V.get(o.page) || 0, cta: int(s.cta), opened: int(s.opened), filled: int(s.filled), completed: int(s.completed) };
  });
}

/** Ranking trend: weekly average position of the top web search terms (8 Monday weeks). */
async function ranking(now = new Date()) {
  const thisMon = mondayOf(now);
  const from = addDays(thisMon, -7 * 7);
  const { rows: top } = await db.query(
    `SELECT query, SUM(impressions) AS impressions FROM gsc_queries
      WHERE search_type = 'web' AND day >= $1::date GROUP BY 1 ORDER BY 2 DESC LIMIT 15`, [iso(addDays(now, -28))]);
  const weeks = [...Array(8)].map((_, i) => iso(addDays(thisMon, -7 * (7 - i))));
  if (!top.length) return { weeks, terms: [] };
  const { rows } = await db.query(
    `SELECT query, date_trunc('week', day)::date AS wk, SUM(clicks) AS clicks, SUM(impressions) AS impressions, SUM(position_sum) AS pos
       FROM gsc_queries WHERE search_type = 'web' AND day >= $1::date AND query = ANY($2) GROUP BY 1, 2`,
    [iso(from), top.map((r) => r.query)]);
  const by = {};
  for (const r of rows) (by[r.query] ||= {})[iso(r.wk)] = { clicks: int(r.clicks), impressions: int(r.impressions), position: int(r.impressions) ? Number(r.pos) / int(r.impressions) : null };
  return {
    weeks,
    terms: top.map((t) => {
      const series = weeks.map((wk) => (by[t.query] || {})[wk] || null);
      const known = series.filter((x) => x && x.position != null);
      const first = known[0], last = known[known.length - 1];
      return { query: t.query, impressions28: int(t.impressions), series,
        change: first && last && first !== last ? first.position - last.position : null }; // > 0 = moved up
    }),
  };
}

// ── Checkpoint CP4 (growth plan §4, read on 2027-01-10) ─────────────────────
// Everything here has fixed dates: the period picker does not apply.
const CP4 = {
  before: "2026-11-27",    // first full day with the first-colour fix (L12), so "before" is one product state
  start: "2026-12-25",     // first full day with the dark-mode fix and the web → app bar (both 12-24)
  newYear: "2027-01-01",   // the fix week 12-25→12-31 is read on its own, as planned
  reminder: [1, 0, 33],    // first app version with the daily reminder
};
// Image-search terms of the 12-24 image SEO pass (GROWTH-PLAN §8).
const CP4_IMAGE_TERMS = ["yılbaşı ağacı boyama", "kerstboom kleurplaat", "araba boyama", "yarış arabası boyama", "robot boyama", "weihnachtsbaum ausmalbild"];

/** path → id of the season whose topic or picture page it is, or null. */
function seasonOf(now = new Date()) {
  const seasonal = require("./seasonal-topics"), nav = require("./topic-nav");
  const norm = (p) => String(p || "").replace(/\/+$/, "").replace(/^\/(de|en)(?=\/)/, "");
  const byPrefix = new Map();
  for (const id of seasonal.seasonsInOrder(now)) for (const lang of nav.PAGE_LANGS || seasonal.LANGS)
    for (const t of nav.topicsForLang(lang, { season: id })) byPrefix.set(norm(t.url), id);
  return (path) => { const p = norm(path); return byPrefix.get(p) || byPrefix.get(p.replace(/\/[^/]+$/, "")) || null; };
}

/** Opened → first colour → finished on the web, before/after 12-24, per segment. Pure. */
function fixTable(rows, owner) {
  const PERIODS = ["before", "fixWeek", "since"], SEG = ["all", "evergreen", "seasonal", "mobile", "desktop"];
  const out = Object.fromEntries(SEG.map((s) => [s, Object.fromEntries(PERIODS.map((p) => [p, { opened: 0, filled: 0, completed: 0 }]))]));
  for (const r of rows) {
    const segs = ["all", r.lp && owner(r.lp) ? "seasonal" : "evergreen"];
    if (r.dev === "phone" || r.dev === "tablet") segs.push("mobile"); else if (r.dev === "desktop") segs.push("desktop");
    for (const s of segs) {
      const c = out[s][r.period];
      c.opened += int(r.opened); c.filled += int(r.filled); c.completed += int(r.completed);
    }
  }
  return out;
}

async function checkpoint(T, now = new Date()) {
  const seo = require("./seo-clusters");
  const U = "COALESCE(install_id::text, visitor_hash)";
  const D = "(ts AT TIME ZONE 'UTC')::date";
  const VER = `(CASE WHEN app_version ~ '^[0-9]+[.][0-9]+[.][0-9]+([+]|$)' THEN string_to_array(split_part(app_version, '+', 1), '.')::int[] >= $1::int[] ELSE FALSE END)`;
  const [fix, banner, finishers, installs, web, terms, rem, remActs] = await Promise.all([
    // The device class comes from the same visitor's page_leave that day (no extra data collected).
    db.query(
      `WITH dev AS (
         SELECT ${U} AS u, ${D} AS d, MAX(props->>'dev') AS dev FROM usage_events
          WHERE event = 'page_leave' AND platform = 'web' AND ts >= $1::date AND ${T} GROUP BY 1, 2),
       e AS (
         SELECT ${U} AS u, ${D} AS d, event, props->>'lp' AS lp FROM usage_events
          WHERE event IN ('picture_open', 'first_fill', 'complete') AND platform = 'web' AND ts >= $1::date AND ${T})
       SELECT CASE WHEN e.d < $2::date THEN 'before' WHEN e.d < $3::date THEN 'fixWeek' ELSE 'since' END AS period,
              e.lp, dev.dev,
              COUNT(*) FILTER (WHERE event = 'picture_open') AS opened,
              COUNT(*) FILTER (WHERE event = 'first_fill') AS filled,
              COUNT(*) FILTER (WHERE event = 'complete') AS completed
         FROM e LEFT JOIN dev ON dev.u = e.u AND dev.d = e.d GROUP BY 1, 2, 3`, [CP4.before, CP4.start, CP4.newYear]),
    db.query(
      `SELECT date_trunc('week', ts AT TIME ZONE 'UTC')::date::text AS wk, props->>'act' AS act, COUNT(*) AS n, COUNT(DISTINCT ${U}) AS users
         FROM usage_events WHERE event = 'app_banner' AND ts >= $1::date AND ${T} GROUP BY 1, 2`, [CP4.start]),
    // Who could have seen the bar: people who finished a picture, by device.
    db.query(
      `WITH dev AS (
         SELECT ${U} AS u, ${D} AS d, MAX(props->>'dev') AS dev FROM usage_events
          WHERE event = 'page_leave' AND platform = 'web' AND ts >= $1::date AND ${T} GROUP BY 1, 2),
       c AS (SELECT DISTINCT ${U} AS u, ${D} AS d FROM usage_events WHERE event = 'complete' AND platform = 'web' AND ts >= $1::date AND ${T})
       SELECT date_trunc('week', c.d)::date::text AS wk,
              COUNT(*) FILTER (WHERE dev.dev IN ('phone', 'tablet')) AS mobile,
              COUNT(*) FILTER (WHERE dev.dev = 'desktop') AS desktop,
              COUNT(*) FILTER (WHERE dev.dev IS NULL) AS unknown
         FROM c LEFT JOIN dev ON dev.u = c.u AND dev.d = c.d GROUP BY 1`, [CP4.start]),
    db.query(
      `SELECT date_trunc('week', first_seen AT TIME ZONE 'UTC')::date::text AS wk, COUNT(*) AS n FROM usage_installs
        WHERE platform = 'android' AND acq_source = 'web-banner' AND first_seen >= $1::date AND ${T} GROUP BY 1`, [CP4.start]),
    db.query(
      `SELECT date_trunc('week', day)::date::text AS wk, SUM(value) AS n, (SELECT MAX(day)::text FROM store_daily WHERE platform = 'ios') AS last
         FROM store_daily WHERE platform = 'ios' AND metric = 'src:Web referrer' AND day >= $1::date GROUP BY 1`, [CP4.start]),
    // 28 days before the change against every day after it (12-24 itself is left out).
    db.query(
      `SELECT search_type, query, page, day >= $2::date AS after, SUM(clicks) AS clicks, SUM(impressions) AS impressions, SUM(position_sum) AS pos
         FROM gsc_queries
        WHERE ((search_type = 'web' AND query = ANY($3)) OR (search_type = 'image' AND query = ANY($4)))
          AND day >= $1::date AND day <> $2::date - 1 GROUP BY 1, 2, 3, 4`,
      [iso(addDays(new Date(CP4.start), -29)), CP4.start, seo.TERMS, CP4_IMAGE_TERMS]),
    // Opted in vs not, among installs seen on a version that has the reminder. Day 0 = the
    // day it was turned on, or the first day on such a version.
    db.query(
      `WITH act AS (
         SELECT install_id, ${D} AS d FROM usage_events WHERE install_id IS NOT NULL AND ts >= '2026-12-19' AND ${T}
         UNION SELECT install_id, ${D} FROM generation_log WHERE install_id IS NOT NULL AND ts >= '2026-12-19' AND ${T}),
       base AS (
         SELECT install_id, MIN(platform) AS platform, MIN(${D}) AS d0,
                MIN(${D}) FILTER (WHERE event = 'reminder' AND props->>'act' = 'on') AS d_on
           FROM usage_events WHERE platform IN ('ios', 'android') AND install_id IS NOT NULL AND ${VER} AND ${T} GROUP BY 1),
       x AS (SELECT install_id, platform, d_on IS NOT NULL AS opted, COALESCE(d_on, d0) AS s FROM base)
       SELECT platform, opted, COUNT(*) AS n,
              COUNT(*) FILTER (WHERE s + 7 < CURRENT_DATE) AS b7,
              COUNT(*) FILTER (WHERE s + 7 < CURRENT_DATE AND EXISTS (SELECT 1 FROM act a WHERE a.install_id = x.install_id AND a.d = s + 7)) AS r7,
              COUNT(*) FILTER (WHERE s + 7 < CURRENT_DATE AND EXISTS (SELECT 1 FROM act a WHERE a.install_id = x.install_id AND a.d > s AND a.d <= s + 7)) AS rw
         FROM x GROUP BY 1, 2 ORDER BY 1, 2`, [CP4.reminder]),
    db.query(
      `SELECT platform, COALESCE(props->>'act', '(unknown)') AS act, COUNT(*) AS n, COUNT(DISTINCT install_id) AS users
         FROM usage_events WHERE event = 'reminder' AND ${T} GROUP BY 1, 2 ORDER BY 1, 2`),
  ]);

  const weeks = {};
  const wk = (d) => (weeks[iso(d)] ||= { week: iso(d), mobile: 0, desktop: 0, unknown: 0, shown: 0, click: 0, dismiss: 0, android: 0, iosWeb: 0 });
  for (const r of finishers.rows) Object.assign(wk(r.wk), { mobile: int(r.mobile), desktop: int(r.desktop), unknown: int(r.unknown) });
  for (const r of banner.rows) if (["shown", "click", "dismiss"].includes(r.act)) wk(r.wk)[r.act] = int(r.n);
  for (const r of installs.rows) wk(r.wk).android = int(r.n);
  for (const r of web.rows) wk(r.wk).iosWeb = int(r.n);

  const { rows: [g] } = await db.query(`SELECT MAX(day)::text AS last FROM gsc_queries WHERE search_type = 'web'`);
  const afterDays = g.last && g.last >= CP4.start ? Math.round((Date.parse(g.last) - Date.parse(CP4.start)) / DAY_MS) + 1 : 0;
  return {
    dates: CP4, today: iso(now),
    fix: fixTable(fix.rows, seasonOf(now)),
    banner: Object.values(weeks).sort((a, b) => (a.week < b.week ? 1 : -1)),
    terms: { beforeDays: 28, afterDays, last: g.last, rows: termsBeforeAfter(terms.rows, seo, seasonOf(now)) },
    reminder: { groups: rem.rows.map((r) => ({ platform: r.platform, opted: r.opted, n: int(r.n), b7: int(r.b7), r7: int(r.r7), rw: int(r.rw) })),
      acts: remActs.rows.map((r) => ({ platform: r.platform, act: r.act, n: int(r.n), users: int(r.users) })) },
  };
}

/** Before/after per decided term: clicks, impressions, position, and the target page's share of impressions. Pure. */
function termsBeforeAfter(rows, seo, owner) {
  const blank = () => ({ clicks: 0, impressions: 0, pos: 0, target: 0, pages: 0 });
  const key = (t, q) => t + "|" + q;
  const list = new Map();
  for (const q of seo.TERMS) list.set(key("web", q), { type: "web", query: q, target: seo.targetFor(q), before: blank(), after: blank() });
  for (const q of CP4_IMAGE_TERMS) list.set(key("image", q), { type: "image", query: q, target: null, before: blank(), after: blank() });
  for (const r of rows) {
    const t = list.get(key(r.search_type, r.query)); if (!t) continue;
    const w = r.after ? t.after : t.before, imp = int(r.impressions);
    w.clicks += int(r.clicks); w.impressions += imp; w.pos += Number(r.pos) || 0;
    if (imp >= 5) w.pages++; // same bar as the work list: a page "ranks" from 5 impressions
    if (t.target && pathOf(r.page) === pathOf(t.target)) w.target += imp;
  }
  const done = (w, hasTarget) => ({ clicks: w.clicks, impressions: w.impressions, pages: w.pages,
    position: w.impressions ? w.pos / w.impressions : null, targetShare: hasTarget && w.impressions ? w.target / w.impressions : null });
  return [...list.values()].map((t) => ({ type: t.type, query: t.query, target: t.target, season: t.target ? owner(t.target) : null,
    before: done(t.before, !!t.target), after: done(t.after, !!t.target) }))
    .sort((a, b) => (a.type === b.type ? b.before.impressions - a.before.impressions : a.type === "web" ? -1 : 1));
}

/** Season panel: per season its window, pages, published pictures, Google and colouring (28 days vs the 28 before). */
async function season(now = new Date()) {
  const seasonal = require("./seasonal-topics");
  const nav = require("./topic-nav");
  const gallery = require("./gallery");
  const LANGS = nav.PAGE_LANGS || seasonal.LANGS;
  const m = now.getUTCMonth() + 1;
  const norm = (path) => path.replace(/\/+$/, "").replace(/^\/(de|en)(?=\/)/, "");
  const seasons = seasonal.seasonsInOrder(now).map((id) => {
    const topics = gallery.TOPICS.filter((t) => (gallery.TOPIC_META[t].season || null) === id);
    const prefixes = new Set();
    for (const lang of LANGS) for (const t of nav.topicsForLang(lang, { season: id })) prefixes.add(norm(t.url));
    let pictures = 0;
    for (const t of topics) for (const d of gallery.DIFFICULTIES) pictures += ((gallery.getGallery()[t] || {})[d] || []).length;
    const months = seasonal.SEASON_MONTHS[id];
    const ahead = months.includes(m) ? 0 : Math.min(...months.map((x) => (x - m + 12) % 12));
    return { id, topics: topics.length, pages: prefixes.size, pictures, months, inSeason: ahead === 0, monthsAhead: ahead, prefixes: [...prefixes] };
  });
  const d28 = iso(addDays(now, -28)), d56 = iso(addDays(now, -56));
  const [g, ev] = await Promise.all([
    db.query(`SELECT page, SUM(clicks) FILTER (WHERE day >= $2::date) AS c1, SUM(clicks) FILTER (WHERE day < $2::date) AS c0,
                     SUM(impressions) FILTER (WHERE day >= $2::date) AS i1, SUM(impressions) FILTER (WHERE day < $2::date) AS i0
                FROM gsc_pages WHERE day >= $1::date GROUP BY page`, [d56, d28]),
    db.query(`SELECT rtrim(COALESCE(props->>'lp', screen), '/') AS lp,
                     COUNT(DISTINCT COALESCE(install_id::text, visitor_hash)) FILTER (WHERE event = 'page_view') AS visitors,
                     COUNT(*) FILTER (WHERE event = 'first_fill') AS fills
                FROM usage_events WHERE event IN ('page_view', 'first_fill') AND platform = 'web' AND ts >= $1 AND traffic = 'human'
               GROUP BY 1`, [new Date(d28 + "T00:00:00Z")]),
  ]);
  const owner = (path) => {
    const p = norm(path);
    return seasons.find((s) => s.prefixes.some((x) => p === x || p.startsWith(x + "/")));
  };
  for (const s of seasons) Object.assign(s, { clicks: 0, prevClicks: 0, impressions: 0, prevImpressions: 0, visitors: 0, fills: 0 });
  for (const r of g.rows) {
    const s = owner(pathOf(r.page)); if (!s) continue;
    s.clicks += int(r.c1); s.prevClicks += int(r.c0); s.impressions += int(r.i1); s.prevImpressions += int(r.i0);
  }
  for (const r of ev.rows) {
    const s = owner(r.lp || "/"); if (!s) continue;
    s.visitors += int(r.visitors); s.fills += int(r.fills);
  }
  return seasons.map(({ prefixes, ...s }) => s);
}

/** Data freshness: the newest row of every source, and whether it is late. */
async function freshness() {
  const { rows: [r] } = await db.query(`SELECT
      (SELECT MAX(ts) FROM usage_events) AS events,
      (SELECT MAX(ts) FROM generation_log) AS drawings,
      (SELECT MAX(day)::text FROM gsc_pages) AS gsc_pages,
      (SELECT MAX(day)::text FROM gsc_queries WHERE search_type = 'web') AS gsc_web,
      (SELECT MAX(day)::text FROM gsc_queries WHERE search_type = 'image') AS gsc_image,
      (SELECT MAX(checked_at) FROM gsc_index) AS gsc_index,
      (SELECT MAX(built_at) FROM gsc_worklist) AS worklist,
      (SELECT MAX(day)::text FROM store_daily WHERE platform = 'web' AND metric LIKE 'cf_%') AS edge,
      (SELECT MAX(day)::text FROM store_daily WHERE platform = 'ios') AS ios,
      (SELECT MAX(day)::text FROM store_daily WHERE platform = 'android' AND metric NOT LIKE '%rate%' AND metric <> 'vitals_users') AS android,
      (SELECT MAX(day)::text FROM store_daily WHERE platform = 'android' AND metric = 'crash_rate_user') AS vitals,
      (SELECT MAX(created_at) FROM store_reviews) AS reviews`);
  const now = Date.now();
  // maxAge in hours: how late a source may be before it is flagged.
  const SRC = [
    ["events", "App & site events", 6], ["drawings", "Drawings", 24], ["gsc_pages", "Search Console pages", 96],
    ["gsc_web", "Search terms (web)", 96], ["gsc_image", "Search terms (images)", 96], ["gsc_index", "Index checks", 48],
    ["worklist", "Search work list", 30], ["edge", "Cloudflare traffic", 60], ["ios", "App Store numbers", 120],
    ["android", "Google Play numbers", 168], ["vitals", "Android vitals", 120], ["reviews", "Newest store review", null],
  ];
  return SRC.map(([key, label, maxH]) => {
    const v = r[key];
    const t = v == null ? null : v instanceof Date ? v : new Date(String(v).length <= 10 ? String(v) + "T23:59:59Z" : v);
    const ageH = t ? Math.max(0, (now - t.getTime()) / 3_600_000) : null;
    return { key, label, last: t ? t.toISOString() : null, day: v != null && String(v).length <= 10, ageH, maxH,
      // No row at all = the source has nothing yet (e.g. Play publishes vitals only
      // above a user threshold); a failing import shows in Health, not here.
      none: v == null, stale: maxH != null && ageH != null && ageH > maxH };
  });
}

module.exports = { scorecard, digest, origin, searchFunnel, ranking, season, freshness, checkpoint, TARGETS,
  _fixTable: fixTable, _termsBeforeAfter: termsBeforeAfter, _seasonOf: seasonOf, _mondayOf: mondayOf, _originOf: originOf, _pathOf: pathOf, _metricValue: metricValue };
