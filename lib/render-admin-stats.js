"use strict";
// /admin/stats page shell. All data comes from GET /api/admin/stats (same-origin,
// admin session cookie) and is rendered client-side with inline SVG — no
// external scripts, so nothing third-party ever sees the numbers.
// Every string from the API (prompts, reviews, referrers) is user-generated and
// goes through esc() before touching innerHTML. Chart and label helpers live in
// lib/admin-stats-view.js, which is inlined here so unit tests run the same code.

const { viewHelpers } = require("./admin-stats-view");

function renderAdminStatsPage() {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>Lalabuba Stats</title>
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<style>
:root{--bg:#f6f6fa;--surface:#fff;--text:#1a1a2e;--muted:#6a6a85;--border:#e4e4ef;--accent:#7C4DFF;
  --web:#7c3aed;--ios:#0a9490;--android:#d97706;--app:#9a9ab0;--bad:#d64545;--good:#1E9E5A;--grid:#ececf4}
@media (prefers-color-scheme:dark){:root{--bg:#0f0f19;--surface:#191928;--text:#e8e8f2;--muted:#9a9ab8;--border:#2a2a40;
  --web:#8d6ef2;--ios:#17a394;--android:#c4851f;--app:#6f6f88;--grid:#24243a}}
*{box-sizing:border-box;margin:0;padding:0}
body{background:var(--bg);color:var(--text);font:14px/1.45 -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;padding:16px}
.wrap{max-width:1240px;margin:0 auto}
header{display:flex;flex-wrap:wrap;gap:10px 16px;align-items:center;margin-bottom:16px}
h1{font-size:1.25rem;font-weight:800;margin-right:auto}
h1 span{color:var(--accent)}
.pills{display:flex;flex-wrap:wrap;gap:4px;background:var(--surface);border:1px solid var(--border);border-radius:10px;padding:3px}
.pills button{border:0;background:none;color:var(--muted);padding:5px 10px;border-radius:7px;cursor:pointer;font:inherit;font-weight:600}
.pills button.on{background:var(--accent);color:#fff}
.btn{border:1px solid var(--border);background:var(--surface);color:var(--text);padding:6px 10px;border-radius:8px;cursor:pointer;font:inherit;text-decoration:none}
.meta{color:var(--muted);font-size:.8rem;margin-bottom:12px}
.tiles{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px;margin-bottom:14px}
.tile{background:var(--surface);border:1px solid var(--border);border-radius:12px;padding:12px 14px;min-width:0}
.tile .k{color:var(--muted);font-size:.78rem;font-weight:600;text-transform:uppercase;letter-spacing:.03em}
.tile .v{font-size:1.6rem;font-weight:800;margin:2px 0;font-variant-numeric:tabular-nums}
.tile .v.tight{font-size:1rem;line-height:2.06rem}
.tile .s{color:var(--muted);font-size:.78rem;overflow-wrap:anywhere}
.up{color:var(--good)} .down{color:var(--bad)}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(360px,1fr));gap:12px;margin-bottom:12px}
.card{background:var(--surface);border:1px solid var(--border);border-radius:12px;padding:14px;min-width:0}
.card h2{font-size:.95rem;font-weight:700;margin-bottom:8px;display:flex;gap:8px;align-items:baseline}
.card h2 small{color:var(--muted);font-weight:500;font-size:.75rem}
table{width:100%;border-collapse:collapse;font-size:.84rem}
th{color:var(--muted);font-weight:600;text-align:left;padding:4px 6px;border-bottom:1px solid var(--border)}
td{padding:4px 6px;border-bottom:1px solid var(--grid);vertical-align:top;overflow-wrap:anywhere}
td.nw{white-space:nowrap}
td.n,th.n{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
.legend{display:flex;gap:12px;font-size:.76rem;color:var(--muted);margin:4px 0 0;flex-wrap:wrap}
.dot{display:inline-block;width:9px;height:9px;border-radius:2px;margin-right:4px;vertical-align:-1px}
.bar{height:6px;border-radius:3px;background:var(--accent);opacity:.75}
.muted{color:var(--muted)} .bad{color:var(--bad)} .ok{color:var(--good)}
.stars{color:#f5a623;letter-spacing:1px}
.review{border-bottom:1px solid var(--grid);padding:6px 0}
.review:last-child{border:0}
details summary{cursor:pointer;color:var(--accent);font-weight:600;font-size:.84rem;margin:6px 0}
.scroll{max-height:360px;overflow:auto}
svg text{fill:var(--muted);font-size:10px}
h2.sec{font-size:1.05rem;font-weight:800;margin:20px 0 10px}
section.lz{min-height:180px}.lzwait{font-size:.82rem}
.badge{display:inline-block;font-size:.7rem;font-weight:700;padding:1px 6px;border-radius:6px;background:var(--grid);color:var(--muted)}
.badge.ok{background:rgba(30,158,90,.15);color:var(--good)}
.big{font-size:2rem;font-weight:800;font-variant-numeric:tabular-nums}
.err{background:#fde8e8;color:#8a1c1c;padding:10px 12px;border-radius:8px;margin-bottom:12px}
.period{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:-6px 0 10px}
.period span{display:flex;flex-wrap:wrap;gap:6px;align-items:center}
.period input{border:1px solid var(--border);background:var(--surface);color:var(--text);padding:5px 8px;border-radius:8px;font:inherit}
.btn:disabled{opacity:.4;cursor:default}
.report{padding:10px 0;border-top:1px solid var(--border)}.report:first-child{border-top:0;padding-top:0}
.report-img{display:block;max-width:220px;width:100%;margin-top:6px;border-radius:8px;background:#fff}
.report-actions{margin-top:6px;display:flex;flex-wrap:wrap;gap:6px}
.xscroll{overflow:auto;max-height:440px}
.xscroll table{min-width:560px}
.xscroll th{position:sticky;top:0;background:var(--surface)}
.xscroll td:first-child{white-space:nowrap}
tr.we td{background:var(--grid)}
.full{margin-bottom:12px}
.card.wide{grid-column:1/-1}
.card svg{max-height:220px;display:block}
.tw{overflow-x:auto}
.wide td:first-child{min-width:130px}
.xscroll .tw{overflow:visible}
.terms table{min-width:880px}.terms td{overflow-wrap:normal;white-space:nowrap}.terms .badge{white-space:nowrap}
.note{background:var(--surface);border:1px dashed var(--border);border-radius:10px;padding:8px 12px;font-size:.82rem;color:var(--muted);margin-bottom:12px}
.note a{color:var(--accent);cursor:pointer;text-decoration:underline}
a[data-journey]{color:var(--accent);cursor:pointer;text-decoration:underline;font-family:ui-monospace,monospace}
#journey td{vertical-align:top}
.jr{overflow-x:auto}
.jr table{min-width:900px}
.jr td{white-space:nowrap}
#journey .tw{overflow-x:auto}
#journey table{min-width:520px}
#journey td:nth-child(-n+2){white-space:nowrap;width:1%}
p.secnote{color:var(--muted);font-size:.8rem;margin:-6px 0 10px}
.hit{fill:transparent}
.hit:hover{fill:var(--accent);fill-opacity:.1}
#tip{position:fixed;z-index:9;left:0;top:0;pointer-events:none;display:none;background:var(--text);color:var(--surface);font-size:.76rem;line-height:1.4;padding:6px 9px;border-radius:8px;max-width:240px;white-space:pre-line;font-variant-numeric:tabular-nums}
@media (max-width:420px){.pills button{padding:5px 8px}.grid{grid-template-columns:1fr}.card{padding:12px}.tile .v{font-size:1.35rem}}
</style>
</head>
<body>
<div class="wrap">
<header>
  <h1>🎨 Lalabuba <span>stats</span></h1>
  <div class="pills" id="range">
    <button data-v="day">Day</button><button data-v="week">Week</button><button data-v="month">Month</button><button data-v="ytd">YTD</button><button data-v="7d">7d</button><button data-v="30d">30d</button><button data-v="90d">90d</button><button data-v="12m">12m</button><button data-v="custom">Custom</button>
  </div>
  <div class="pills" id="platform">
    <button data-v="all">All</button><button data-v="web">Web</button><button data-v="ios">iOS</button><button data-v="android">Android</button>
  </div>
  <button class="btn" id="import" title="Re-run the store imports now">↻ Store import</button>
  <a class="btn" href="/admin/logout">Sign out</a>
</header>
<div class="period" id="period">
  <span id="step"><button class="btn" id="prev" title="Previous">◀</button><input type="date" id="at" aria-label="Date"><button class="btn" id="next" title="Next">▶</button><button class="btn" id="now">Today</button></span>
  <span id="custom"><input type="date" id="from" aria-label="From"> → <input type="date" id="to" aria-label="To"><button class="btn" id="apply">Apply</button></span>
  <div class="pills" id="traffic" title="Real leaves out bots, visitors who never interacted, store review, test devices and the team">
    <button data-v="human">Real</button><button data-v="all">All traffic</button>
  </div>
  <div class="pills" id="bucket" title="Group the charts and the activity table">
    <button data-v="day">By day</button><button data-v="week">By week</button><button data-v="month">By month</button>
  </div>
</div>
<div class="meta" id="meta">Loading…</div>
<div id="root"></div>
</div>
<div id="tip" role="tooltip"></div>
<script>
(function () {
  "use strict";
  var V = (${viewHelpers.toString()})();
  var PCOL = V.PCOL, PNAME = V.PNAME, esc = V.esc, fmt = V.fmt, delta = V.delta, dot = V.dot, lineChart = V.lineChart, periodLabel = V.periodLabel;
  var RANGES = ["day", "week", "month", "ytd", "7d", "30d", "90d", "12m", "custom"];
  // at = anchor day for day/week/month (null = today); from/to = custom period;
  // bucket "" = whatever the server picks for the period.
  var state = { range: "7d", platform: "all", traffic: "human", bucket: "", at: null, from: null, to: null };
  try {
    var saved = JSON.parse(localStorage.getItem("lala-stats") || "{}");
    if (saved.range === "today") saved.range = "day";
    if (RANGES.indexOf(saved.range) >= 0) state.range = saved.range;
    if (saved.platform) state.platform = saved.platform;
    if (saved.traffic === "all") state.traffic = "all";
    if (saved.from && saved.to) { state.from = saved.from; state.to = saved.to; }
  } catch (e) {}
  var wlAll = false;

  function pct(x, d) { return x == null ? "—" : (x * 100).toFixed(d == null ? 0 : d) + "%"; }
  function delta(cur, prev) {
    if (!prev) return cur ? '<span class="muted">new</span>' : "";
    var d = (cur - prev) / prev;
    return '<span class="' + (d >= 0 ? "up" : "down") + '">' + (d >= 0 ? "▲" : "▼") + " " + Math.abs(d * 100).toFixed(0) + "%</span> vs prev";
  }
  function stars(n) { var r = Math.round(n || 0); return '<span class="stars">' + "★★★★★".slice(0, r) + '<span class="muted">' + "★★★★★".slice(r) + "</span></span>"; }
  function tile(k, v, s, tight) { return '<div class="tile"><div class="k">' + k + '</div><div class="v' + (tight ? " tight" : "") + '">' + v + '</div><div class="s">' + (s || "&nbsp;") + "</div></div>"; }
  function card(title, body, sub, wide) { return '<div class="card' + (wide ? " wide" : "") + '"><h2>' + title + (sub ? " <small>" + sub + "</small>" : "") + "</h2>" + body + "</div>"; }
  function table(cols, rows, empty) {
    if (!rows.length) return '<p class="muted">' + (empty || "No data yet.") + "</p>";
    return '<div class="tw"><table><tr>' + cols.map(function (c) { return '<th class="' + (c.n ? "n" : "") + '">' + c.h + "</th>"; }).join("") + "</tr>" +
      rows.map(function (r) { return "<tr>" + cols.map(function (c) { return '<td class="' + (c.n ? "n" : "") + '">' + c.f(r) + "</td>"; }).join("") + "</tr>"; }).join("") + "</table></div>";
  }
  function legend(keys) { return '<div class="legend">' + keys.map(function (k) { return '<span><i class="dot" style="background:' + PCOL[k] + '"></i>' + PNAME[k] + "</span>"; }).join("") + "</div>"; }

  // Every section says what it measures.
  function section(title, note) { return '<h2 class="sec">' + title + '</h2><p class="secnote">' + note + "</p>"; }

  function keysIn(points) {
    var seen = {};
    points.forEach(function (p) { Object.keys(p).forEach(function (k) { if (PCOL[k] && p[k]) seen[k] = 1; }); });
    return ["web", "ios", "android", "app"].filter(function (k) { return seen[k]; });
  }
  function bars(points, keys, bucket) {
    return keys.length ? V.stacked(points, keys, bucket) + legend(keys) : '<p class="muted">Nothing in this range yet.</p>';
  }
  function hbars(rows, label, value) {
    if (!rows.length) return '<p class="muted">No data yet.</p>';
    var max = Math.max.apply(null, rows.map(value)) || 1;
    return "<table>" + rows.map(function (r) {
      return '<tr><td style="width:40%">' + label(r) + '</td><td style="width:45%"><div class="bar" style="width:' + (100 * value(r) / max).toFixed(1) + '%"></div></td><td class="n">' + fmt(value(r)) + "</td></tr>";
    }).join("") + "</table>";
  }
  function ago(ts) {
    var s = (Date.now() - new Date(ts).getTime()) / 1000;
    if (s < 3600) return Math.max(1, Math.round(s / 60)) + "m ago";
    if (s < 86400) return Math.round(s / 3600) + "h ago";
    return Math.round(s / 86400) + "d ago";
  }

  var TRAFFIC = {
    unengaged: ["Left without interacting", "web visits with no tap, scroll, key or drawing — link scanners and one-glance bounces"],
    bot: ["Bots", "crawlers, link previews, headless / automated browsers"],
    review: ["Store review", "Apple App Review, recognised by Apple's network"],
    test: ["Test devices", "Firebase Test Lab and the Play pre-launch report, recognised by Google's published ranges"],
    internal: ["Internal", "browsers signed into this dashboard, scripts, test & emulator app builds"],
  };
  var BUCKET_HEAD = { day: "Day", week: "Week starting", month: "Month" };
  // Columns of the activity table for the selected platform.
  function dailyCols(p, bucket) {
    var all = [
      { k: "day", h: BUCKET_HEAD[bucket] }, { k: "users", h: "Active users" },
      { k: "web", h: "Web", only: "all" }, { k: "ios", h: "iOS", only: "all" }, { k: "android", h: "Android", only: "all" },
      { k: "newUsers", h: "New users" }, { k: "pageViews", h: "Page views", not: ["ios", "android"] },
      { k: "screenViews", h: "App screens", not: ["web"] }, { k: "drawings", h: "Drawings" }, { k: "failed", h: "Failed" },
      { k: "completed", h: "Completed" }, { k: "downloads", h: "Downloads", not: ["web"] }];
    return all.filter(function (c) { return (!c.only || c.only === p) && (!c.not || c.not.indexOf(p) < 0); });
  }
  function downloadCsv() {
    if (!D) return;
    var cols = dailyCols(D.platform, D.bucket);
    // Untracked usage numbers stay empty: unknown, not 0.
    var lines = [cols.map(function (c) { return c.h; }).join(",")].concat(D.daily.map(function (r) {
      return cols.map(function (c) { return r[c.k] == null ? "" : r[c.k]; }).join(",");
    }));
    var a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([lines.join(String.fromCharCode(10))], { type: "text/csv" }));
    a.download = "lalabuba-activity-" + D.bucket + "-" + D.traffic + "-" + D.platform + "-" + D.from + "_" + D.to + ".csv";
    document.body.appendChild(a); a.click(); a.remove();
  }
  function secOverview(d) {
    var html = [];
    var k = d.kpis.cur, kp = d.kpis.prev, st = d.store, rv = st.reviews;
    var dlIos = st.downloads.ios || 0, dlAnd = st.downloads.android || 0;
    var feeds = V.feedStates(d.imports || []);
    // A platform with no downloads source shows "—" (unknown), never 0.
    var dlKnown = { ios: st.downloads.ios != null || feeds.asc_sales === "ok",
      android: st.downloads.android != null || feeds.play_reports === "ok" || feeds.play_listing === "ok" };
    var dlTxt = function (p, n) { return dlKnown[p] ? fmt(n) : "— (not connected)"; };
    var dlPrev = (st.prevDownloads.ios || 0) + (st.prevDownloads.android || 0);
    var failRate = (k.drawings + k.failed) ? k.failed / (k.drawings + k.failed) : null;
    // Usage before tracking started is unknown, so it never prints as 0.
    var used = function (n) { return d.tracked ? fmt(n) : "—"; };
    var change = function (cur, prev) { return d.tracked ? delta(cur, prev, d.prevTracked) : ""; };
    var dots = function (parts) { return parts.filter(Boolean).join(" · "); };
    var since = d.trackingSince ? d.trackingSince.slice(0, 10) : null;
    var left = (d.classes || []).filter(function (r) { return r.traffic !== "human"; });

    html.push(d.traffic === "human"
      ? '<div class="note">Real users only.' + (left.length ? " Left out of this period: " + left.map(function (r) {
          var parts = [];
          if (r.visitors) parts.push(fmt(r.visitors) + " visitor-" + (r.visitors === 1 ? "day" : "days"));
          if (r.drawings) parts.push(fmt(r.drawings) + (r.drawings === 1 ? " draw request" : " draw requests"));
          return esc(TRAFFIC[r.traffic] ? TRAFFIC[r.traffic][0] : r.traffic) + " (" + (parts.join(", ") || fmt(r.events) + " events") + ")";
        }).join(", ") + "." : " Nothing was left out of this period.") + ' <a data-traffic="all">Show all traffic</a></div>'
      : '<div class="note">All traffic: bots, visitors who never interacted, store review, test devices and the team are counted too. <a data-traffic="human">Show real users only</a></div>');
    if (d.unsplit && d.unsplit.drawings) {
      html.push('<div class="note">' + fmt(d.unsplit.drawings) + (d.unsplit.drawings === 1 ? " drawing" : " drawings") + " by " + fmt(d.unsplit.users) +
        (d.unsplit.users === 1 ? " person" : " people") + " came from store app builds older than 1.0.24, which do not say whether they run on iOS or Android, so they are not in this view. " +
        '<a data-platform="all">Show all platforms</a></div>');
    }
    if (!d.tracked || !d.prevTracked || (d.daily || []).some(function (r) { return !r.tracked; })) {
      html.push('<div class="note">' + (since ? "Usage tracking started on " + esc(since) + ": anything earlier is unknown and shows —, not 0." + (d.prevTracked ? "" : " The comparison period predates tracking, so no change is shown.")
        : "Nothing recorded yet.") + "</div>");
    }

    html.push('<div class="tiles">' +
      tile("Active users", used(k.activeUsers), d.tracked ? dots(["≈ " + (k.avgDailyUsers < 10 ? k.avgDailyUsers.toFixed(1) : fmt(Math.round(k.avgDailyUsers))) + "/day", change(k.activeUsers, kp.activeUsers)]) : "") +
      tile("New users", used(k.newUsers), d.tracked ? dots(["new installs / IDs", change(k.newUsers, kp.newUsers)]) : "") +
      tile("Drawings", used(k.drawings), dots([failRate == null ? "" : '<span class="' + (failRate > 0.05 ? "bad" : "") + '">' + pct(failRate, 1) + " failed</span>", change(k.drawings, kp.drawings)])) +
      tile("Completed", used(k.completed), dots([k.drawings ? pct(k.completed / k.drawings) + " of drawings" : "", change(k.completed, kp.completed)])) +
      (d.platform === "web" ? "" : tile("Downloads", dlKnown.ios || dlKnown.android ? fmt(dlIos + dlAnd) : "—", ["iOS " + dlTxt("ios", dlIos), "Android " + dlTxt("android", dlAnd), delta(dlIos + dlAnd, dlPrev)].filter(Boolean).join(" · "))) +
      (rv && rv.perPlatform.android && rv.perPlatform.android.installsTotal != null ? tile("Google Play installs", fmt(rv.perPlatform.android.installsTotal), "lifetime, all countries (Play report or public listing, whichever is higher)") : "") +
      (d.edge && d.edge.days.length ? tile("Site visitors", fmt(Math.round(d.edge.totals.uniquesPerDay)) + "/day", fmt(d.edge.totals.pageviews) + " page views · Cloudflare") : "") +
      (rv ? Object.keys(rv.perPlatform).map(function (p) {
        var t = rv.perPlatform[p], gained = t.ratingsAtStart == null || t.ratings == null ? null : t.ratings - t.ratingsAtStart;
        return tile(p === "ios" ? "App Store rating" : "Google Play rating", t.avg ? t.avg.toFixed(2) + " ★" : "—",
          (t.ratings == null ? (p === "android" ? esc(V.playRatingState(t).short) : "no ratings yet") : fmt(t.ratings) + (t.ratingsIsWrittenOnly ? " reviews" : " ratings")) + (gained ? ' · <span class="up">+' + fmt(gained) + "</span> in range" : ""));
      }).join("") + (Object.keys(rv.perPlatform).length > 1 ? tile("Store ratings total", fmt(rv.total), rv.avg ? stars(rv.avg) + " " + rv.avg.toFixed(2) + " weighted" : "no ratings yet") : "") : "") +
      tile("Site rating", d.feedback.site.avg ? d.feedback.site.avg.toFixed(2) + " ★" : "—",
        fmt(d.feedback.site.n) + " ratings" + (d.feedback.pictures.n ? " · pictures " + pct(d.feedback.pictures.loved / d.feedback.pictures.n) + " 😍" : "")) +
      tile("Retention", pct(d.retention.d1) + " / " + pct(d.retention.d7) + " / " + pct(d.retention.d30),
        "D1 / D7 / D30 · cohorts " + fmt(d.retention.d1Base) + " / " + fmt(d.retention.d7Base) + " / " + fmt(d.retention.d30Base), true) +
      tile("Stickiness", pct(d.stickiness.dauMau), "daily ÷ monthly users, 30 days to period end · " + fmt(d.stickiness.mau) + (d.stickiness.mau === 1 ? " install" : " installs")) +
      "</div>");

    return html.join("");
  }
  function secReturns(d) {
    var html = [];
    var LEVER = { daily_open: "Today's picture", advent_door: "Advent door", teaser_click: "Tomorrow teaser", gallery_resume: "Continue colouring", book_progress: "Colouring book", app_banner: "Web → app banner", reminder: "Daily reminder (app)", review_prompt: "Rating prompt shown", review_store_open: "Rating → store" };
    // M1: return per weekly app cohort + Weekly Active Colourers (fixed look-back).
    if (d.returns) {
      var rt = d.returns;
      var ret = function (x) { return x[1] ? pct(x[0] / x[1]) + ' <span class="muted">' + fmt(x[0]) + "/" + fmt(x[1]) + "</span>" : '<span class="muted">—</span>'; };
      var cw = rt.cohorts.filter(function (r) { return d.platform === "all" || r.platform === d.platform; });
      html.push(section("🔁 Return", "Do children come back? App installs grouped by the Monday week they were first seen; D1 / D7 / D30 = share active again exactly 1 / 7 / 30 days later (counted once that day is over; n/base shown). Weekly Active Colourers = distinct users who put a first colour into ≥1 picture that week. Last 120 days of cohorts, 12 weeks of colourers; the period picker does not apply, the traffic switch does."));
      html.push('<div class="grid">' +
        card("App return by weekly cohort", table([
          { h: "Week of", f: function (r) { return esc(r.week); } },
          { h: "Platform", f: function (r) { return dot(r.platform) + esc(PNAME[r.platform] || r.platform); } },
          { h: "New installs", n: 1, f: function (r) { return fmt(r.n); } },
          { h: "D1", n: 1, f: function (r) { return ret(r.d1); } },
          { h: "D7", n: 1, f: function (r) { return ret(r.d7); } },
          { h: "D30", n: 1, f: function (r) { return ret(r.d30); } }], cw, "No app installs in these weeks."),
          "target D7 ≥ 8 % · builds ≤1.0.23 (no iOS/Android split) left out", true) +
        card("Weekly Active Colourers", table([
          { h: "Week of", f: function (r) { return esc(r.week); } },
          { h: "App", n: 1, f: function (r) { return fmt(r.app); } },
          { h: "Web", n: 1, f: function (r) { return fmt(r.web); } },
          { h: "Total", n: 1, f: function (r) { return "<b>" + fmt(r.total) + "</b>"; } },
          { h: "Printed", n: 1, f: function (r) { return fmt(r.printed); } },
          { h: "PDF", n: 1, f: function (r) { return fmt(r.pdf); } },
          { h: "Any of these", n: 1, f: function (r) { return "<b>" + fmt(r.users) + "</b>"; } }], rt.wac, "No first colours recorded yet."),
          "target 120 (Total = coloured) · Any of these = distinct people who coloured, printed or downloaded a PDF; prints from the coloring pages count since 2026-12-24 · first-colour events since 2026-11-21 (web) / app 1.0.28 · a web visitor without consent gets a new ID daily, so one child colouring on 3 days counts 3", true) +
        card("Web returning share", table([
          { h: "Week of", f: function (r) { return esc(r.week); } },
          { h: "Visits", n: 1, f: function (r) { return fmt(r.visits); } },
          { h: "Returning", n: 1, f: function (r) { var b = r.d1 + r.d2_7 + r.d8; return "<b>" + pct(r.visits ? b / r.visits : null) + '</b> <span class="muted">' + fmt(b) + "</span>"; } },
          { h: "after 1 day", n: 1, f: function (r) { return fmt(r.d1); } },
          { h: "2–7 days", n: 1, f: function (r) { return fmt(r.d2_7); } },
          { h: "8+ days", n: 1, f: function (r) { return fmt(r.d8); } }], (rt.web || []), "No consenting web visits since 2026-12-04."),
          "trend only, no target · visitors with analytics consent only (about 4 % of web visitors, too few to judge): the first consented visit's date stays on their device, only the bucket is sent", true) +
        card("Return levers", table([
          { h: "Week of", f: function (r) { return esc(r.week); } },
          { h: "Lever", f: function (r) { return esc((LEVER[r.event] || r.event) + (r.act ? " · " + r.act : "")); } },
          { h: "Events", n: 1, f: function (r) { return fmt(r.n); } },
          { h: "Users", n: 1, f: function (r) { return fmt(r.users); } },
          { h: "Came back", n: 1, f: function (r) { return r.event === "advent_door" ? pct(r.n ? r.again / r.n : null) + ' <span class="muted">' + fmt(r.again) + "</span>" : '<span class="muted">—</span>'; } }],
          (rt.levers || []), "No lever events yet — they start as each lever ships (R1 Advent first)."),
          "one event per ritual, last 4 weeks · Came back = Advent doors opened by a device that opened a door on an earlier day (target ≥ 10 %); the calendar ended on 2026-12-30: its rows always cover 12-01 to 12-29 and leave out the doors that app versions up to 1.0.34 still open until 6 January", true) +
        originCard(d) + "</div>");
    }

    return html.join("");
  }
  function secRatings(d) {
    var html = [];
    var rv = d.store && d.store.reviews;
    var feeds = V.feedStates(d.imports || []);
    // App Store & Google Play ratings
    if (rv) {
      var maxH = 1;
      Object.keys(rv.perPlatform).forEach(function (p) { var hh = rv.perPlatform[p].histogram || {}; Object.keys(hh).forEach(function (k) { if (hh[k] > maxH) maxH = hh[k]; }); });
      var storeCards = Object.keys(rv.perPlatform).map(function (p) {
        var t = rv.perPlatform[p], hh = t.histogram || {};
        var gained = t.ratingsAtStart == null || t.ratings == null ? null : t.ratings - t.ratingsAtStart;
        var avgMove = t.avgAtStart != null && t.avg != null ? t.avg - t.avgAtStart : null;
        var histRows = [5, 4, 3, 2, 1].map(function (st) {
          var v = hh[st] || 0;
          return '<tr><td class="nw">' + st + ' <span class="stars">★</span></td><td style="width:70%"><div class="bar" style="width:' + (100 * v / maxH).toFixed(1) + '%;background:#f5a623"></div></td><td class="n">' + fmt(v) + "</td></tr>";
        }).join("");
        // No distribution source → say why instead of drawing a misleading all-zero histogram.
        var note = t.histogramSource ? "" : p === "android"
          ? '<p class="muted" style="margin-top:6px">' + esc(V.playRatingState(t).long) + "</p>"
          : '<p class="muted" style="margin-top:6px">' + V.iosHistogramNote(feeds) + "</p>";
        if (!t.histogramSource) histRows = "";
        return card((p === "ios" ? "App Store" : "Google Play"),
          '<p><span class="big">' + (t.avg ? t.avg.toFixed(2) : "—") + "</span> " + (t.avg ? stars(t.avg) : "") + "</p>" +
          '<p class="muted" style="margin-bottom:8px">' + (t.ratings == null ? (p === "android" ? esc(V.playRatingState(t).short) : "no ratings yet") : fmt(t.ratings) + (t.ratingsIsWrittenOnly ? " reviews" : " ratings")) +
          (gained != null ? " · " + (gained > 0 ? '<span class="up">+' + fmt(gained) + "</span>" : "±0") + " in range" : "") +
          (avgMove ? " · avg " + (avgMove > 0 ? '<span class="up">▲' : '<span class="down">▼') + Math.abs(avgMove).toFixed(2) + "</span>" : "") +
          " · " + fmt(t.written) + " written (" + fmt(t.writtenPeriod) + " new)" +
          (t.repliedKnown ? " · replied " + fmt(t.replied) + "/" + fmt(t.repliedKnown) : "") +
          (t.installsTotal != null ? " · " + fmt(t.installsTotal) + (p === "android" ? (t.installsSource === "report" ? " users installed (Play report to " + esc(String(t.installsAsOf).slice(5)) + ")" : " installs (public listing)") : " installs") : "") +
          (t.activeDevices != null ? " · " + fmt(t.activeDevices) + " active devices" : "") + "</p>" +
          (histRows ? "<table>" + histRows + "</table>" : "") +
          (t.histogramSource ? '<p class="muted" style="font-size:.75rem;margin-top:4px">distribution: ' + esc(t.histogramSource) + "</p>" : "") + note,
          p === "ios" ? "all 173 storefronts" : "public Play listing");
      }).join("");
      var trendSeries = [];
      if (rv.perPlatform.ios) trendSeries.push({ key: "ios_count", color: "var(--ios)", name: "App Store ratings" });
      if (rv.perPlatform.android) trendSeries.push({ key: "android_count", color: "var(--android)", name: "Google Play ratings" });
      var avgSeries = trendSeries.map(function (x) { return { key: x.key.replace("_count", "_avg"), color: x.color, name: x.name.replace("ratings", "average") }; });
      var recentRv = rv.recent.length ? rv.recent.map(function (r) {
        return '<div class="review">' + dot(r.platform) + stars(r.rating) + ' <span class="muted">' + esc(String(r.created_at).slice(0, 10)) + " " + esc(r.territory || r.lang || "") + (r.app_version ? " v" + esc(r.app_version) : "") + "</span> " +
          (r.replied === true ? '<span class="badge ok">replied</span>' : r.replied === false ? '<span class="badge">no reply</span>' : "") +
          (r.title ? "<br><b>" + esc(r.title) + "</b>" : "") + (r.body ? "<br>" + esc(r.body) : "") + "</div>";
      }).join("") : '<p class="muted">' + V.noReviewsNote(feeds, Object.keys(rv.perPlatform)) + "</p>";
      html.push(section("⭐ App Store &amp; Google Play ratings", "What the stores publish, imported nightly. Store numbers are not filtered by the Real / All traffic switch.") + '<div class="grid">' + storeCards +
        card("Rating count over time", lineChart(rv.trend, trendSeries, { total: true }) + legend(Object.keys(rv.perPlatform)), "daily snapshot") +
        card("Average over time", lineChart(rv.trend, avgSeries, { fmtY: function (v) { return Number(v).toFixed(2); } }) + legend(Object.keys(rv.perPlatform))) +
        (rv.iosCountries.length ? card("App Store ratings by country", hbars(rv.iosCountries, function (r) { return esc(r.country); }, function (r) { return r.n; })) : "") +
        card("Latest written reviews", '<div class="scroll">' + recentRv + "</div>") +
        ((rv.androidWeeks || []).length ? card("Android new installs per week: Google Play vs our IDs", table([
          { h: "Week", f: function (r) { return esc(r.week.slice(5)); } },
          { h: "Play users", n: 1, f: function (r) { return r.play == null ? "—" : fmt(r.play) + (r.playTo && r.playTo < addDays(r.week, 6) ? ' <span class="muted">to ' + esc(r.playTo.slice(5)) + "</span>" : ""); } },
          { h: "Our IDs: real", n: 1, f: function (r) { return fmt(r.real); } },
          { h: "store review / robots", n: 1, f: function (r) { return fmt(r.store); } },
          { h: "team", n: 1, f: function (r) { return fmt(r.team); } }], rv.androidWeeks),
          "Play = User acquisitions (first install per Google account; report lags 2–5 days). Our real IDs can be higher: a reinstall or cleared app data makes a new ID", true) : "") +
        "</div>");
    }

    return html.join("");
  }
  function secUsers(d) {
    var html = [];
    var since = d.trackingSince ? d.trackingSince.slice(0, 10) : null;
    var who = d.traffic === "human" ? "people only" : "all traffic";
    html.push(section("👥 Users &amp; activity", "First-party events and drawings" + (since ? ", tracked since " + esc(since) : "") + ". Installs count once per " + d.bucket + "; anonymous web visitors get a new ID every day, so a week or month counts them once per day."));
    var ak = keysIn(d.series.activeUsers), dk = keysIn(d.series.drawings), sk = keysIn(d.series.downloads);
    var fails = d.series.drawings.reduce(function (a, p) { return a + p._fail; }, 0);
    html.push('<div class="grid">' +
      card("Active users per " + d.bucket, bars(d.series.activeUsers, ak, d.bucket), who) +
      card("Drawings per " + d.bucket, bars(d.series.drawings, dk, d.bucket), fmt(fails) + " failed in range") +
      (d.platform === "web" ? "" : card("Downloads per " + d.bucket, bars(d.series.downloads, sk, d.bucket), "App Store + Google Play")) +
      "</div>");
    html.push('<div class="card full">' +
      '<h2>User activity by ' + d.bucket + ' <small>' + esc(d.from) + " → " + esc(d.to) + " · " + who + ', newest first</small> <button class="btn" id="csv" style="margin-left:auto;font-size:.78rem;padding:3px 8px">⬇ CSV</button></h2>' +
      '<div class="xscroll">' + table(dailyCols(d.platform, d.bucket).map(function (c) {
        return { h: c.h, n: c.k !== "day", f: c.k === "day" ? function (r) { return '<span class="nw">' + esc(periodLabel(r.day, d.bucket)) + "</span>"; }
          : function (r) { return r[c.k] == null ? '<span class="muted">—</span>' : r[c.k] ? fmt(r[c.k]) : '<span class="muted">0</span>'; } };
      }), d.daily, "No days in range.").replace(/<tr><td class="">(<span class="nw">(Sat|Sun))/g, '<tr class="we"><td class="">$1') + "</div></div>");

    return html.join("");
  }
  function secEdge(d) {
    var html = [];
    var feeds = V.feedStates(d.imports || []);
    // Website traffic — Cloudflare edge (everyone, incl. bots and pre-tracking history)
    if (d.edge) {
      var tr = d.edge;
      var trBody = tr.days.length
        ? '<div class="grid">' +
            card("Visitors &amp; page views per day", lineChart(tr.days, [
              { key: "uniques", color: "var(--web)", name: "Unique visitors" },
              { key: "pageviews", color: "var(--ios)", name: "Page views" }]) +
              '<div class="legend"><span><i class="dot" style="background:var(--web)"></i>Unique visitors</span><span><i class="dot" style="background:var(--ios)"></i>Page views</span></div>', "Cloudflare edge — includes bots") +
            card("Edge totals", '<table>' +
              "<tr><td>Requests</td><td class=\\"n\\">" + fmt(tr.totals.requests) + "</td></tr>" +
              "<tr><td>Served from cache</td><td class=\\"n\\">" + (tr.totals.requests ? pct(tr.totals.cached / tr.totals.requests) : "—") + "</td></tr>" +
              "<tr><td>Page views</td><td class=\\"n\\">" + fmt(tr.totals.pageviews) + "</td></tr>" +
              "<tr><td>Unique visitors / day</td><td class=\\"n\\">" + fmt(Math.round(tr.totals.uniquesPerDay || 0)) + "</td></tr>" +
              "<tr><td>Threats blocked</td><td class=\\"n\\">" + fmt(tr.totals.threats) + "</td></tr></table>" +
              '<p class="muted" style="margin-top:8px;font-size:.78rem">First-party numbers above count real visitors only; this counts every request Cloudflare saw.</p>') +
            card("Countries", hbars(tr.countries, function (r) { return esc(r.country); }, function (r) { return r.n; }), "requests") +
          "</div>"
        : '<div class="card"><p class="muted">' + V.noEdgeNote(feeds) + "</p></div>";
      html.push(section("🌐 Website traffic", "Every request Cloudflare saw at the edge, bots included, so the Real / All traffic switch does not change it.") + trBody);
    }

    return html.join("");
  }
  function secSearch(d) {
    var html = [];
    // Google Search — Search Console (nightly import; not filtered by the traffic switch)
    if (d.search !== undefined) {
      var sc = d.search, scFeed = (d.imports || []).filter(function (r) { return r.source === "search_console"; })[0];
      var scBody;
      if (!sc || (!sc.pages.length && !sc.index.checked)) {
        scBody = '<div class="card"><p class="muted">' + (scFeed && !scFeed.ok
          ? "Not connected: " + esc(scFeed.detail || "the last import failed") + ". Steps: docs/STATS-SEARCH-CONSOLE.md."
          : "Waiting for the first nightly import (or use ↻ Store import).") + "</p></div>";
      } else {
        var pos = function (x) { return x == null ? "—" : x.toFixed(1); };
        var langName = { en: "English", de: "Deutsch", fr: "Français", es: "Español", pt: "Português", ru: "Русский", it: "Italiano", nl: "Nederlands", pl: "Polski", tr: "Türkçe", zh: "中文", hi: "हिन्दी" };
        var lt = sc.latest;
        scBody = '<div class="grid">' +
          card("Search totals", '<table>' +
            "<tr><td>Clicks</td><td class=\\"n\\">" + fmt(sc.totals.clicks) + "</td></tr>" +
            "<tr><td>Impressions</td><td class=\\"n\\">" + fmt(sc.totals.impressions) + "</td></tr>" +
            "<tr><td>CTR</td><td class=\\"n\\">" + pct(sc.totals.ctr, 1) + "</td></tr>" +
            "<tr><td>Average position</td><td class=\\"n\\">" + pos(sc.totals.position) + "</td></tr></table>" +
            (lt ? '<p class="muted" style="margin-top:8px;font-size:.78rem">Latest day ' + esc(lt.day) + ": " + fmt(lt.clicks) + " clicks, " + fmt(lt.impressions) + " impressions, position " + pos(lt.position) + ". Google's last 2–3 days are still provisional.</p>" : ""),
            "this period") +
          card("Indexed pages", '<table>' +
            "<tr><td>In the sitemap</td><td class=\\"n\\">" + (sc.index.submitted == null ? "—" : fmt(sc.index.submitted)) + "</td></tr>" +
            "<tr><td>Checked so far</td><td class=\\"n\\">" + fmt(sc.index.checked) + "</td></tr>" +
            "<tr><td>Indexed</td><td class=\\"n\\">" + fmt(sc.index.indexed) + (sc.index.checked ? " (" + pct(sc.index.indexed / sc.index.checked) + ")" : "") + "</td></tr></table>" +
            (sc.notIndexed.length ? table([
              { h: "Not indexed because", f: function (r) { return esc(r.coverage); } },
              { h: "Pages", n: 1, f: function (r) { return fmt(r.n); } }], sc.notIndexed) : "") +
            '<p class="muted" style="margin-top:8px;font-size:.78rem">URL Inspection checks about 500 sitemap pages a night, so a full pass takes about a week.</p>',
            "URL Inspection") +
          card("By language", table([
            { h: "Language", f: function (r) { return esc(langName[r.lang] || r.lang); } },
            { h: "Clicks", n: 1, f: function (r) { return fmt(r.clicks); } },
            { h: "Impr.", n: 1, f: function (r) { return fmt(r.impressions); } },
            { h: "CTR", n: 1, f: function (r) { return pct(r.ctr, 1); } },
            { h: "Pos.", n: 1, f: function (r) { return pos(r.position); } }], sc.langs, "No search data in this period.")) +
          card("By landing page", table([
            { h: "Page", f: function (r) { return '<span class="nw">' + esc(r.page.replace("https://lalabuba.com", "") || "/") + "</span>"; } },
            { h: "Clicks", n: 1, f: function (r) { return fmt(r.clicks); } },
            { h: "Impr.", n: 1, f: function (r) { return fmt(r.impressions); } },
            { h: "CTR", n: 1, f: function (r) { return pct(r.ctr, 1); } },
            { h: "Pos.", n: 1, f: function (r) { return pos(r.position); } }], sc.pages, "No search data in this period."), "top 25", true) +
          "</div>";
      }
      html.push(section("🔎 Google Search", "Google Search Console, imported nightly: clicks, impressions, click-through rate and average position per language and landing page, and which sitemap pages Google has indexed. Google's numbers, so the Real / All traffic switch does not change them.") + scBody);
      var tm = sc && sc.terms;
      if (tm) {
        var tPos = function (x) { return x == null ? "—" : Number(x).toFixed(1); };
        var tPath = function (u) { return u ? esc(u.replace("https://lalabuba.com", "") || "/") : "—"; };
        var tTrend = function (r) {
          if (!r.prev || !r.prev.impressions) return '<span class="muted">new</span>';
          var d = (r.impressions - r.prev.impressions) / r.prev.impressions;
          var out = '<span class="' + (d >= 0 ? "up" : "down") + '">' + (d >= 0 ? "▲" : "▼") + " " + Math.abs(d * 100).toFixed(0) + "%</span>";
          if (r.prev.position != null && r.position != null) {
            var dp = r.prev.position - r.position;
            if (Math.abs(dp) >= 0.5) out += ' <span class="' + (dp > 0 ? "up" : "down") + '">pos ' + r.prev.position.toFixed(1) + "→" + r.position.toFixed(1) + "</span>";
          }
          return out;
        };
        var tCols = [
          { h: "Search term", f: function (r) { return esc(r.query); } },
          { h: "Impr.", n: 1, f: function (r) { return fmt(r.impressions); } },
          { h: "Clicks", n: 1, f: function (r) { return fmt(r.clicks); } },
          { h: "CTR", n: 1, f: function (r) { return pct(r.ctr, 1); } },
          { h: "Pos.", n: 1, f: function (r) { return tPos(r.position); } },
          { h: "vs previous", f: function (r) { return '<span class="nw">' + tTrend(r) + "</span>"; } },
          { h: "Page that ranks", f: function (r) { return '<span class="nw">' + tPath(r.page) + "</span>"; } },
          { h: "Top country", f: function (r) { return r.country ? esc(String(r.country).toUpperCase()) : "—"; } }];
        var tCov = tm.coverage.pageImpressions ? tm.coverage.termImpressions / tm.coverage.pageImpressions : null;
        var tHidden = '<p class="muted" style="margin:0 0 8px;font-size:.78rem">Google hides rare search terms (anonymised queries), so these rows never add up to the totals above' +
          (tCov != null ? ": in this period the web search terms we see carry " + pct(Math.min(tCov, 1)) + " of all web impressions" : "") + ". Last imported day: web " + esc(tm.lastDay.web || "—") + ", images " + esc(tm.lastDay.image || "—") + ".</p>";
        var TKIND = {
          almost: ["Almost there", "position 4–20, ≥20 impressions → strengthen that page"],
          noclick: ["Ranks, no clicks", "position ≤5, CTR under 2 % (≥20 impressions) → rewrite title / snippet"],
          competing: ["Competing pages", "2+ of our pages rank (≥5 impressions each) → decide on one"],
          missing: ["Missing page", "only a hub or an unrelated page ranks → candidate for a new page"] };
        var tWl = tm.worklist, tWlAll = tWl.items.length <= 30 || wlAll, tWlRows = tWlAll ? tWl.items : tWl.items.slice(0, 30);
        var tCounts = {};
        tWl.items.forEach(function (x) { tCounts[x.kind] = (tCounts[x.kind] || 0) + 1; });
        var tKindNote = Object.keys(TKIND).map(function (k) { return "<b>" + TKIND[k][0] + "</b> (" + (tCounts[k] || 0) + "): " + TKIND[k][1]; }).join("<br>");
        var tWork = table([
          { h: "#", n: 1, f: function (r) { return r.rank <= 10 ? "<b>" + r.rank + "</b>" : String(r.rank); } },
          { h: "Do", f: function (r) { return '<span class="badge' + (r.rank <= 10 ? " ok" : "") + '">' + TKIND[r.kind][0] + "</span>"; } },
          { h: "Search term", f: function (r) { return esc(r.query) + (r.type === "image" ? ' <span class="muted">· images</span>' : "") +
              (r.target ? '<br><span class="muted">target set: ' + esc(r.target) + "</span>" : ""); } },
          { h: "Page(s)", f: function (r) {
              var list = r.pages && r.pages.length ? r.pages : [{ page: r.page }];
              return list.map(function (p) { return '<span class="nw">' + tPath(p.page) + (r.pages ? ' <span class="muted">' + fmt(p.impressions) + " · " + tPos(p.position) + "</span>" : "") + "</span>"; }).join("<br>"); } },
          { h: "Impr.", n: 1, f: function (r) { return fmt(r.impressions); } },
          { h: "Clicks", n: 1, f: function (r) { return fmt(r.clicks); } },
          { h: "CTR", n: 1, f: function (r) { return pct(r.impressions ? r.clicks / r.impressions : null, 1); } },
          { h: "Pos.", n: 1, f: function (r) { return tPos(r.position); } }], tWlRows,
          "Empty until the first nightly import with search terms (or ↻ Store import).");
        html.push(section("🔤 Search terms", "What people typed into Google when our pages showed up (Search Console, query × page × country, web and image search kept apart; nightly, 90 days of history). Trend compares with the previous period of the same length.") +
          '<div class="grid">' +
          card("Top search terms — web", tHidden + '<div class="xscroll terms">' + table(tCols, tm.top.web, "No web search terms in this period.") + "</div>", "by impressions, top 50", true) +
          card("Top search terms — images", '<div class="xscroll terms">' + table(tCols, tm.top.image, "No image search terms in this period.") + "</div>", "Google Images, top 50", true) +
          card("Work list", '<p class="muted" style="margin:0 0 8px;font-size:.78rem">' + tKindNote +
            "<br>Rebuilt every night from the last " + tWl.days + " days" + (tWl.builtAt ? " (last built " + ago(tWl.builtAt) + ")" : "") +
            ": web and image search alternate, each ordered by impressions. At each checkpoint work the top 10 and log before / after in docs/GROWTH-PLAN.md. Google hides rare search terms, so small terms are missing here.</p>" +
            '<div class="xscroll terms">' + tWork + "</div>" + (tWl.items.length > 30 ? '<p style="margin-top:8px"><button class="btn" data-wl-more="1" style="font-size:.78rem;padding:3px 8px">' + (tWlAll ? "Show top 30 only" : "Show all " + tWl.items.length) + "</button></p>" : ""), (tWlAll ? "" : "top 30 of ") + tWl.items.length + " items", true) +
          "</div>");
      }
    }

    html.push('<div class="grid">' + searchExtraCards(d) + "</div>");
    return html.join("");
  }
  function secPrompts(d) {
    var html = [];
    // Prompts
    html.push(section("🎨 What people draw", "Subjects of successful drawings in the period. Raw typed text is deleted after 30 days."));
    var top = table([
      { h: "Prompt", f: function (r) { return esc(r.subject); } },
      { h: "Total", n: 1, f: function (r) { return fmt(r.n); } },
      { h: "Web", n: 1, f: function (r) { return fmt(r.web); } },
      { h: "iOS", n: 1, f: function (r) { return fmt(r.ios); } },
      { h: "Android", n: 1, f: function (r) { return fmt(r.android); } },
    ], d.prompts.top);
    var typed = table([
      { h: "When", f: function (r) { return '<span class="muted">' + ago(r.ts) + "</span>"; } },
      { h: "Typed", f: function (r) { return esc(r.subject_raw) + (r.subject_en && r.subject_en !== String(r.subject_raw).toLowerCase() ? ' <span class="muted">→ ' + esc(r.subject_en) + "</span>" : ""); } },
      { h: "", f: function (r) { return dot(r.platform) + esc(r.lang || "") + (r.outcome !== "ok" ? ' <span class="bad">' + esc(r.outcome) + "</span>" : ""); } },
    ], d.prompts.latestTyped, "No typed prompts in the last 30 days.");
    html.push('<div class="grid">' +
      card("Top prompts", '<div class="scroll">' + top + "</div>", "successful drawings, English subject") +
      card("Where prompts come from", hbars(d.prompts.bySource, function (r) { return esc(r.source); }, function (r) { return Number(r.n); }) +
        '<details><summary>Latest 50 typed prompts</summary><div class="scroll">' + typed + "</div></details>", "raw text kept 30 days") +
      "</div>");

    return html.join("");
  }
  function secUsage(d) {
    var html = [];
    // Usage
    html.push(section("📱 Screens, pages &amp; actions", "Core actions come from the server's drawing log: every request by where it started, latency for successful ones. Screens, pages and actions are events sent by the apps and the site."));
    var core = d.usage.core, hasApp = core.some(function (r) { return r.app; });
    var secs = function (v) { return v == null ? "—" : (v / 1000).toFixed(1) + "s"; };
    var coreCols = [
      { h: "Drawing started from", f: function (r) { return r.source == null ? "<b>All</b>" : esc(r.source.replace(/_/g, " ")); } },
      { h: "Total", n: 1, f: function (r) { return fmt(r.n); } },
      { h: "OK", n: 1, f: function (r) { return pct(r.ok / r.n); } },
      { h: "Failed", n: 1, f: function (r) { return r.fail ? '<span class="bad">' + fmt(r.fail) + "</span>" : "0"; } },
      { h: "Rejected", n: 1, f: function (r) { return fmt(r.rejected); } },
      { h: "p50", n: 1, f: function (r) { return secs(r.p50); } },
      { h: "p95", n: 1, f: function (r) { return secs(r.p95); } },
      { h: "Web", n: 1, f: function (r) { return fmt(r.web); } },
      { h: "iOS", n: 1, f: function (r) { return fmt(r.ios); } },
      { h: "Android", n: 1, f: function (r) { return fmt(r.android); } }];
    if (hasApp) coreCols.push({ h: "App (old)", n: 1, f: function (r) { return fmt(r.app); } });
    var actions = Object.keys(d.usage.actions).sort(function (a, b) { return d.usage.actions[b].total - d.usage.actions[a].total; }).map(function (e) { var a = d.usage.actions[e]; return { e: e, a: a }; });
    html.push('<div class="grid">' +
      card("Core actions", table(coreCols, core, "No drawings in this range."), "rejected = bot check, safety filter, limits", true) +
      card("App screens", table([
        { h: "Screen", f: function (r) { return esc(r.screen); } },
        { h: "Views", n: 1, f: function (r) { return fmt(r.n); } },
        { h: "Users", n: 1, f: function (r) { return fmt(r.users); } }], d.usage.screens, "No app screen views yet (needs app 1.0.24+).")) +
      card("Web pages", table([
        { h: "Page", f: function (r) { return esc(r.screen); } },
        { h: "Views", n: 1, f: function (r) { return fmt(r.n); } },
        { h: "Visitors", n: 1, f: function (r) { return fmt(r.users); } }], d.usage.pages)) +
      card("What people do", table([
        { h: "Action", f: function (r) { return esc(r.e.replace(/_/g, " ")); } },
        { h: "Total", n: 1, f: function (r) { return fmt(r.a.total); } },
        { h: "Web", n: 1, f: function (r) { return fmt(r.a.web); } },
        { h: "iOS", n: 1, f: function (r) { return fmt(r.a.ios); } },
        { h: "Android", n: 1, f: function (r) { return fmt(r.a.android); } }], actions)) +
      "</div>");

    // Coloring-page funnel: which landing page turns visitors into colourists.
    var landingRows = d.usage.landing || [];
    var ofPrev = function (a, b) { return b ? fmt(a) + ' <small class="muted">' + pct(a / b) + "</small>" : fmt(a); };
    html.push('<div class="grid">' + card("Coloring pages → canvas", table([
      { h: "Page", f: function (r) { return esc(r.lp); } },
      { h: "Visitors", n: 1, f: function (r) { return fmt(r.visitors); } },
      { h: "Color click", n: 1, f: function (r) { return ofPrev(r.cta, r.visitors); } },
      { h: "Picture open", n: 1, f: function (r) { return ofPrev(r.opened, r.cta); } },
      { h: "First colour", n: 1, f: function (r) { return ofPrev(r.filled, r.opened); } },
      { h: "Finished", n: 1, f: function (r) { return ofPrev(r.completed, r.filled); } }], landingRows,
      "No coloring-page visits in this range."),
      "web, per landing page: visitors → tapped a picture / color button → picture on the canvas → first colour → finished (% of the step before; steps since 2026-11-20)", true) + "</div>");

    return html.join("");
  }
  function secBehaviour(d) {
    var html = [];
    // Behaviour: where and why people stop (lib/stats.js behaviour()).
    var bh = d.behaviour;
    if (bh) {
      html.push(section("🔍 Why people stop", "Challenge links per link, visitors who left without touching anything, drawings that were refused, pictures left unfinished and app errors. Per-link, leave, drop-off and error-type data exist since 2026-11-21 (apps: 1.0.27+); earlier rows show as no type / no link id."));
      var REFUSAL = {
        unsafe: ["Safety filter (words)", "Friendly 'choose a fun topic' + 3 one-tap ideas (since 2026-11-21); their words are cleared from the screen (since 2026-11-22)"],
        unsafe_image: ["Safety filter (picture)", "Same message + 3 ideas; the picture was discarded"],
        blocked: ["Bot check", "Web: checkbox / 'bot check failed'. App: 'couldn't verify'"],
        rate_limited: ["Limit (per network or repeat refusals)", "'Please wait a while' / 'take a little break'"],
        budget: ["Daily budget used up", "'Very busy today, try tomorrow'"],
        moderation_unavailable: ["Safety check unavailable", "'Safety helper is taking a nap'"],
        fail: ["Image provider failed", "'Drawing service is busy, try again'"],
      };
      var refRows = {};
      bh.refused.forEach(function (r) { var o = refRows[r.outcome] || (refRows[r.outcome] = { outcome: r.outcome, n: 0, web: 0, ios: 0, android: 0, app: 0 }); o.n += r.n; o[r.platform] = (o[r.platform] || 0) + r.n; });
      var opensAll = bh.challengeOpens.reduce(function (a, r) { return a + r.n; }, 0);
      html.push('<div class="grid">' +
        card("Challenge links, per link", table([
          { h: "Link", f: function (r) { return esc(r.cid); } },
          { h: "Made", f: function (r) { return r.created ? esc(String(r.created).slice(0, 10)) + " " + esc(PNAME[r.madeOn] || r.madeOn || "") : "—"; } },
          { h: "Opened by", n: 1, f: function (r) { return fmt(r.openers); } },
          { h: "Previews", n: 1, f: function (r) { return fmt(r.previews); } },
          { h: "Picture", n: 1, f: function (r) { return ofPrev(r.opened, r.openers); } },
          { h: "First colour", n: 1, f: function (r) { return ofPrev(r.filled, r.opened); } },
          { h: "Finished", n: 1, f: function (r) { return ofPrev(r.completed, r.filled); } }], bh.challengeLinks,
          "No challenge link with an id in this range (links carry one since 2026-11-21).") +
          '<p class="muted">All challenge opens: ' + bh.challengeOpens.map(function (r) { return esc(r.traffic) + " " + fmt(r.n) + " (" + fmt(r.uids) + " visitors)"; }).join(" · ") +
          (opensAll ? " · without link id: " + fmt(bh.challengeOpens.reduce(function (a, r) { return a + r.noCid; }, 0)) : "") +
          ". Before 2026-11-11 coloring-page clicks were counted as challenge opens. Previews = opened but never interacted (link scanners, chat previews, one-glance). A new install from a link is only visible for web visitors with analytics consent.</p>",
          "per link: people who opened it → picture → first colour → finished", true) +
        card("Left without interacting", table([
          { h: "Landing page", f: function (r) { return esc(r.page); } },
          { h: "Visitor-days", n: 1, f: function (r) { return fmt(r.visits); } },
          { h: "Phone / tablet / desktop", n: 1, f: function (r) { return r.leaves ? fmt(r.phone) + " / " + fmt(r.tablet) + " / " + fmt(r.desktop) : "—"; } },
          { h: "Time on page", n: 1, f: function (r) { return r.secs == null ? "—" : fmt(r.secs) + "s"; } },
          { h: "Under 10 s", n: 1, f: function (r) { return r.leaves ? pct(r.quick / r.leaves) : "—"; } },
          { h: "Scrolled", n: 1, f: function (r) { return r.depth == null ? "—" : fmt(r.depth) + "%"; } }], bh.bounce,
          "No unengaged web visits in this range."),
          "web visitors who never tapped, typed or scrolled by hand; medians from the page they left (since 2026-11-21). Includes crawlers that run scripts but look like browsers.", true) +
        card("Drawings refused", table([
          { h: "Reason", f: function (r) { return esc((REFUSAL[r.outcome] || [r.outcome])[0]); } },
          { h: "Total", n: 1, f: function (r) { return fmt(r.n); } },
          { h: "Web", n: 1, f: function (r) { return fmt(r.web); } },
          { h: "iOS", n: 1, f: function (r) { return fmt(r.ios); } },
          { h: "Android", n: 1, f: function (r) { return fmt(r.android); } },
          { h: "What they saw", f: function (r) { return '<small class="muted">' + esc((REFUSAL[r.outcome] || ["", "—"])[1]) + "</small>"; } }],
          Object.keys(refRows).map(function (k) { return refRows[k]; }).sort(function (a, b) { return b.n - a.n; }),
          "Every drawing request in this range came back as a picture."),
          "the words that were refused (kept 30 days) are only here: 🛡 Safety → Latest refusals below; the child never sees them again", true) +
        card("Unfinished pictures", table([
          { h: "Platform", f: function (r) { return dot(r.platform) + esc(PNAME[r.platform] || r.platform); } },
          { h: "Difficulty", f: function (r) { return esc(r.difficulty); } },
          { h: "Finished", n: 1, f: function (r) { return fmt(r.completed); } },
          { h: "by the child", n: 1, f: function (r) { return fmt(r.bySelf || 0); } },
          { h: "with ✨ Fill the rest", n: 1, f: function (r) { return fmt(r.byAutofill || 0); } },
          { h: "Left", n: 1, f: function (r) { return fmt(r.left); } },
          { h: "Median coloured", n: 1, f: function (r) { return r.median == null ? "—" : fmt(r.median) + "%"; } },
          { h: "<25% / <50% / <75% / ≥75%", n: 1, f: function (r) { return r.left ? r.q.map(fmt).join(" / ") : "—"; } }], bh.dropoff,
          "No started pictures in this range."),
          "a picture that got its first colour and was then left (new picture, page closed, app left) — share of its areas coloured. Finished = by the child (coloured every area) + with ✨ Fill the rest (offered from 75 %: web since 2026-11-28, app from 1.0.29)", true) +
        card("Errors by type", table([
          { h: "Platform", f: function (r) { return dot(r.platform) + esc(PNAME[r.platform] || r.platform); } },
          { h: "Type", f: function (r) { return esc(r.reason); } },
          { h: "Screen", f: function (r) { return esc(r.screen); } },
          { h: "Count", n: 1, f: function (r) { return fmt(r.n); } },
          { h: "Fatal", n: 1, f: function (r) { return r.fatal ? '<span class="bad">' + fmt(r.fatal) + "</span>" : "0"; } },
          { h: "Latest version", f: function (r) { return esc(r.version || "—"); } }], bh.errors, "No errors in this range."),
          "error class only, never the message or stack (apps up to 1.0.32 also sent crash reports to Crashlytics; 1.0.33+ send nothing to third parties)", true) +
        (bh.web.retention ? card("Web visitors who come back", '<div class="tiles">' +
          tile("Lasting ID", pct(bh.web.visitorDays ? bh.web.withId / bh.web.visitorDays : null), fmt(bh.web.withId) + " of " + fmt(bh.web.visitorDays) + " visitor-days (analytics consent)") +
          tile("Web D1 / D7", pct(bh.web.retention.d1) + " / " + pct(bh.web.retention.d7), "cohorts " + fmt(bh.web.retention.d1Base) + " / " + fmt(bh.web.retention.d7Base), true) + "</div>" +
          '<p class="muted">Without consent a web visitor gets a new anonymous ID every day by design (no cookie, no stored ID — see privacy policy), so their return cannot be seen. Retention here covers consenting visitors only.</p>') : "") +
        "</div>");
    }

    return html.join("");
  }
  function secJourneys(d) {
    var html = [];
    // User journeys: one row per install, a click opens its timeline.
    html.push(section("🧭 User journeys", "Each anonymous install active in the period, newest first (up to 100). Click one to see everything it did, in order. Store builds older than 1.0.24 send drawings only; screens and actions need 1.0.24+. Website visitors without an install ID change their ID daily and cannot be followed."));
    var when = function (t) { return t ? esc(String(t).slice(0, 16).replace("T", " ")) : "—"; };
    html.push('<div class="grid">' + card("Installs", '<div class="jr">' + table([
      { h: "Install", f: function (r) { return '<a data-journey="' + esc(r.id) + '">' + esc(r.id.slice(0, 8)) + "…</a>"; } },
      { h: "Platform", f: function (r) { return dot(r.platform) + esc(PNAME[r.platform] || r.platform); } },
      { h: "Version", f: function (r) { return esc(r.version || (r.platform === "app" ? "≤1.0.23" : "—")); } },
      { h: "Country", f: function (r) { return esc(r.country || "—"); } },
      { h: "First seen", f: function (r) { return when(r.first_seen); } },
      { h: "Last active", f: function (r) { return when(r.last); } },
      { h: "Days", n: 1, f: function (r) { return fmt(r.days); } },
      { h: "Opens", n: 1, f: function (r) { return fmt(r.opens); } },
      { h: "Screens", n: 1, f: function (r) { return fmt(r.screens); } },
      { h: "Drawings", n: 1, f: function (r) { return fmt(r.drawings); } },
      { h: "Refused", n: 1, f: function (r) { return r.refused ? '<span class="bad">' + fmt(r.refused) + "</span>" : "0"; } },
      { h: "Finished", n: 1, f: function (r) { return fmt(r.completed); } },
      { h: "Saved / shared", n: 1, f: function (r) { return fmt(r.kept); } }], d.journeys || [], "No installs active in this range.") + "</div>",
      "UTC times", true) + '<div class="card wide" id="journey" hidden></div></div>');

    return html.join("");
  }
  function secAcquisition(d) {
    var html = [];
    var feeds = V.feedStates(d.imports || []);
    // Acquisition
    html.push(section("📣 Where users come from\", "Visits by referrer or UTM, first touch of new installs, challenge links, and the stores' own download sources."));
    var ac = d.acquisition;
    html.push('<div class="grid">' +
      card("Visit sources", table([
        { h: "Source", f: function (r) { return esc(r.source) + (r.medium ? ' <span class="muted">' + esc(r.medium) + "</span>" : ""); } },
        { h: "Campaign", f: function (r) { return esc(r.campaign || ""); } },
        { h: "Visits", n: 1, f: function (r) { return fmt(r.n); } }], ac.visits, "No referred visits yet."), "referrer domain / UTM") +
      card("New users by source", table([
        { h: "", f: function (r) { return dot(r.platform); } },
        { h: "Source", f: function (r) { return esc(r.source) + (r.campaign ? ' <span class="muted">' + esc(r.campaign) + "</span>" : ""); } },
        { h: "Users", n: 1, f: function (r) { return fmt(r.n); } }], ac.installs), "first touch; Android via Play Install Referrer") +
      card("Challenge links", '<div class="tiles" style="grid-template-columns:repeat(3,1fr);margin:0">' +
        tile("Created", fmt(ac.challenge.created)) + tile("Opened", fmt(ac.challenge.opened)) + tile("New users", fmt(ac.challenge.newUsers)) + "</div>") +
      (d.platform === "web" ? "" : card("Store sources", table([
        { h: "", f: function (r) { return dot(r.platform); } },
        { h: "Source / campaign", f: function (r) { return esc(r.metric.replace(/^src:/, "").replace(/^cmp:/, "campaign: ").replace(/^ref:/, "referrer: ")); } },
        { h: "Downloads", n: 1, f: function (r) { return fmt(r.n); } }], ac.store, V.noStoreSourcesNote(feeds)), "App Store Analytics · Play acquisition")) +
      "</div>");

    return html.join("");
  }
  function secFeedback(d) {
    var html = [];
    // Feedback & ratings
    var fb = d.feedback, site = fb.site, pics = fb.pictures;
    var maxDist = Math.max.apply(null, site.distribution.map(function (x) { return x.n; })) || 1;
    var dist = site.distribution.slice().reverse().map(function (x) {
      return '<tr><td class="nw">' + x.rating + ' <span class="stars">★</span></td><td style="width:70%"><div class="bar" style="width:' + (100 * x.n / maxDist).toFixed(1) + '%;background:#f5a623"></div></td><td class="n">' + fmt(x.n) + "</td></tr>";
    }).join("");
    var siteBody = site.n
      ? '<p style="margin-bottom:6px"><b style="font-size:1.4rem">' + site.avg.toFixed(2) + "</b> " + stars(site.avg) + ' <span class="muted">' + fmt(site.n) + " ratings" +
        (site.prevN ? " · prev " + (site.prevAvg ? site.prevAvg.toFixed(2) + " ★ (" + fmt(site.prevN) + ")" : "—") : "") +
        " · web " + fmt(site.byPlatform.web) + " · iOS " + fmt(site.byPlatform.ios) + " · Android " + fmt(site.byPlatform.android) + "</span></p><table>" + dist + "</table>"
      : '<p class="muted">No site ratings in this range yet. Grown-ups rate via "⭐ Rate Lalabuba" (web footer) and Settings → Send feedback (apps).</p>';
    var comments = site.comments.length ? site.comments.map(function (c) {
      return '<div class="review">' + dot(c.platform) + stars(c.rating) + ' <span class="muted">' + esc(String(c.ts).slice(0, 10)) + " " + esc(c.country || "") + " " + esc(c.lang || "") + "</span><br>" + esc(c.comment) + "</div>";
    }).join("") : '<p class="muted">No comments in this range.</p>';
    var face = function (avg) { return avg == null ? "—" : (avg >= 2.5 ? "😍 " : avg >= 1.75 ? "🙂 " : "😕 ") + avg.toFixed(2); };
    var picBody = pics.n
      ? '<div class="tiles" style="grid-template-columns:repeat(3,1fr);margin:0 0 8px">' +
          tile("😍 loved", pct(pics.loved / pics.n), fmt(pics.loved)) + tile("🙂 ok", pct(pics.ok / pics.n), fmt(pics.ok)) + tile("😕 not really", pct(pics.meh / pics.n), fmt(pics.meh)) + "</div>" +
        table([{ h: "Provider", f: function (r) { return esc(r.key); } }, { h: "Ratings", n: 1, f: function (r) { return fmt(r.n); } }, { h: "Avg (1–3)", n: 1, f: function (r) { return face(r.avg); } }], pics.byProvider) +
        table([{ h: "Difficulty", f: function (r) { return esc(r.key); } }, { h: "Ratings", n: 1, f: function (r) { return fmt(r.n); } }, { h: "Avg (1–3)", n: 1, f: function (r) { return face(r.avg); } }], pics.byDifficulty) +
        "<details><summary>Lowest-rated subjects (≥2 ratings)</summary>" + table([{ h: "Subject", f: function (r) { return esc(r.subject); } }, { h: "Ratings", n: 1, f: function (r) { return fmt(r.n); } }, { h: "Avg", n: 1, f: function (r) { return face(r.avg); } }], pics.lowestSubjects) + "</details>"
      : '<p class="muted">No picture ratings in this range yet (asked in the completion celebration).</p>';
    var rr = fb.reroll;
    var signals = '<table>' +
      '<tr><td>Re-roll rate <span class="muted">(🎲 Again ÷ drawings)</span></td><td class="n">' + (rr.drawings ? pct(rr.again / rr.drawings) : "—") + ' <span class="muted">' + fmt(rr.again) + "/" + fmt(rr.drawings) + "</span></td></tr>" +
      '<tr><td>Content reports 🚩</td><td class="n">' + fmt(fb.contentReports.reduce(function (a, r) { return a + r.n; }, 0)) + ' <span class="muted">' + fb.contentReports.map(function (r) { return esc(r.reason) + " " + r.n; }).join(" · ") + "</span></td></tr>" +
      '<tr><td>Contact messages</td><td class="n">' + fmt(fb.contact.n) + "</td></tr>" +
      '<tr><td>Store review prompts shown → store opened</td><td class="n">' + fmt(fb.reviewPrompts.shown) + " → " + fmt(fb.reviewPrompts.storeOpened) + "</td></tr>" +
      '<tr><td>Feedback form opened</td><td class="n">' + fmt(fb.reviewPrompts.feedbackOpened) + "</td></tr></table>" +
      (fb.contact.latest.length ? "<details><summary>Latest contact messages</summary>" + fb.contact.latest.map(function (c) {
        return '<div class="review"><span class="muted">' + esc(String(c.ts).slice(0, 10)) + " " + esc(c.platform) + " " + esc(c.country || "") + "</span><br>" + esc(c.comment) + "</div>";
      }).join("") + "</details>" : "");
    html.push(section("💬 In-app feedback &amp; ratings", "What people told us directly. Ratings and messages carry no traffic class, so the Real / All traffic switch does not change them; the re-roll rate and review prompts do follow it.") + '<div class="grid">' +
      card("Site rating", siteBody, "grown-ups, 1–5 ★") +
      card("Feedback comments", '<div class="scroll">' + comments + "</div>") +
      card("Picture ratings", picBody, "kids, after finishing a picture") +
      card("Other signals", signals) +
      "</div>");

    return html.join("");
  }
  function secVitals(d) {
    var html = [];
    var feeds = V.feedStates(d.imports || []);
    // App quality — Android vitals (Play Developer Reporting API)
    if (d.vitals) {
      var vt = d.vitals, lv = vt.latest, rate = function (v) { return v == null ? "—" : (v * 100).toFixed(2) + "%"; };
      var flag = function (v, lim) { return v == null ? "" : v > lim ? '<span class="bad">above Play\\'s bad-behaviour line (' + rate(lim) + ")</span>" : '<span class="ok">under Play\\'s ' + rate(lim) + " line</span>"; };
      html.push(section("🛠 App quality (Android vitals)", "Google's crash and ANR rates from Play, over the last 30 days. Not filtered by the Real / All traffic switch.") + (vt.days.length
        ? '<div class="tiles">' +
            tile("User-perceived crash rate", rate(lv.crash_rate_user), flag(lv.crash_rate_user, vt.thresholds.crash_rate_user)) +
            tile("User-perceived ANR rate", rate(lv.anr_rate_user), flag(lv.anr_rate_user, vt.thresholds.anr_rate_user)) +
            tile("Crash rate (all)", rate(lv.crash_rate), "ANR " + rate(lv.anr_rate)) +
            tile("Users measured", fmt(lv.vitals_users), "latest day " + esc(lv.day)) +
          '</div><div class="grid">' + card("Crash &amp; ANR rate per day", lineChart(vt.days, [
              { key: "crash_rate_user", color: "var(--bad)", name: "Crash rate" },
              { key: "anr_rate_user", color: "#f5a623", name: "ANR rate" }], { fmtY: rate }) +
              '<div class="legend"><span><i class="dot" style="background:var(--bad)"></i>Crash (user-perceived)</span><span><i class="dot" style="background:#f5a623"></i>ANR (user-perceived)</span></div>', "last 30 days, Play Console data") + "</div>"
        : '<div class="card"><p class="muted">' + V.noVitalsNote(feeds) + "</p></div>"));
    }

    return html.join("");
  }
  function secSafety(d) {
    var html = [];
    // Daily-word buffer: pictures are made 7 days ahead; a day without an approved
    // one shows library stand-ins on the daily pages.
    function bufferHtml(b) {
      if (!b || !b.days) return "";
      var head = b.approvedThrough
        ? 'Daily word: approved through <b>' + esc(b.approvedThrough) + "</b>"
        : '<b class="bad">Daily word: today has no approved picture</b> (pages show library stand-ins)';
      return '<p>' + head + '</p><div class="tw"><table><tr><th>Day</th><th>Word</th><th class="n">Approved</th><th class="n">Waiting</th><th class="n">Not made yet</th></tr>' +
        b.days.map(function (d) {
          return "<tr><td>" + esc(d.date.slice(5)) + "</td><td>" + esc(d.word) + '</td><td class="n' + (d.approved ? "" : " bad") + '">' + fmt(d.approved) +
            '</td><td class="n">' + fmt(d.pending) + '</td><td class="n">' + fmt(d.missing) + "</td></tr>";
        }).join("") + "</table></div>";
    }

    // Safety: what the filter refused, and reports waiting for a person.
    var sf = d.safety || { byStage: [], recent: [], openReports: [] };
    var WHO = { human: "person", internal: "team device", review: "store reviewer", test: "store test device", bot: "bot", unengaged: "visitor" };
    var WHO_PLURAL = { internal: "team devices", review: "store reviewers", test: "store test devices (Play pre-launch robots type the review login)", bot: "bots", unengaged: "visitors" };
    html.push(section("\uD83D\uDEE1 Safety", "What the child-safety filter refused in the period (original words, translated text or finished picture) and the in-app reports waiting for a person. Pictures stay hidden until you open them. Normal subjects appearing here mean it is over-blocking."));
    html.push('<div class="grid">' +
      card("Refused", table([
        { h: "Stage", f: function (r) { return esc(r.stage); } },
        { h: "Why", f: function (r) { return esc(r.category); } },
        { h: "Count", n: 1, f: function (r) { return fmt(r.n); } }], sf.byStage, "Nothing refused in this period.")) +
      card("Latest refusals", table([
        { h: "When", f: function (r) { return esc(String(r.ts).slice(5, 16).replace("T", " ")); } },
        { h: "Stage", f: function (r) { return esc(r.stage) + " \u00B7 " + esc(r.category); } },
        { h: "Subject", f: function (r) { return esc(r.subject || r.subject_en || "\u2014"); } },
        { h: "Who", f: function (r) { return esc(WHO[r.traffic] || "person"); } }], sf.recent, "Nothing refused in this period.") +
        ((sf.others || []).length ? '<p class="muted">Not shown here (switch to All traffic): ' +
          sf.others.map(function (o) { return fmt(o.n) + " from " + esc(WHO_PLURAL[o.traffic] || o.traffic); }).join(", ") + ".</p>" : ""), null, true) +
      card("Reports to review (" + fmt(sf.openReports.length) + ")", sf.openReports.length ? sf.openReports.map(function (r) {
        return '<div class="report" data-report-row="' + esc(r.id) + '"><b>#' + esc(r.id) + "</b> " + esc(r.reason) + " \u00B7 " + esc(r.subject) +
          '<div class="muted">' + esc(String(r.created_at).slice(0, 16).replace("T", " ")) + " \u00B7 " + esc(r.source || "\u2014") + " \u00B7 " + esc(r.platform || "\u2014") + " " + esc(r.app_version || "") +
          (r.reporter_traffic === "review" || r.reporter_traffic === "test" || r.reporter_traffic === "internal"
            ? ' · <b>sent by a ' + esc(r.reporter_traffic === "review" ? "store reviewer" : r.reporter_traffic === "test" ? "test device" : "team device") + "</b>" : "") +
          "</div>" +
          (r.has_evidence ? '<details><summary>Show picture</summary><img class="report-img" loading="lazy" alt="Reported picture" src="/api/admin/content-reports?evidence=' + esc(r.id) + '"></details>' : '<div class="muted">No picture stored</div>') +
          '<div class="report-actions"><button class="btn" data-report="' + esc(r.id) + '" data-verdict="dismissed">Picture is fine</button> ' +
          '<button class="btn" data-report="' + esc(r.id) + '" data-verdict="actioned">Remove and block subject</button></div></div>';
      }).join("") : '<p class="muted">No reports waiting.</p>', null, true) +
      card("New library pictures to review (" + fmt((sf.pendingLibrary || []).length) + ")", bufferHtml(sf.dailyBuffer) + ((sf.pendingLibrary || []).length ? sf.pendingLibrary.map(function (pl) {
        return '<div class="report"><b>' + esc(pl.subject || "\u2014") + "</b> \u00B7 " + esc(pl.kind === "daily" ? "daily word" : pl.topic) + " \u00B7 " + esc(pl.difficulty) +
          '<div class="muted">' + esc(pl.date) + " \u00B7 passed both safety models 3\u00D7; not shown to anyone until you approve it</div>" +
          '<details><summary>Show picture</summary><img class="report-img" loading="lazy" alt="Pending library picture" src="/api/admin/library-review?preview=' + encodeURIComponent(pl.url) + '"></details>' +
          '<div class="report-actions"><button class="btn" data-library="' + esc(pl.url) + '" data-verdict="approve">Publish</button> ' +
          '<button class="btn" data-library="' + esc(pl.url) + '" data-verdict="reject">Not for children</button></div></div>';
      }).join("") : '<p class="muted">No new library pictures waiting.</p>'), "every new topic or daily-word picture lands here first", true) +
      "</div>");

    return html.join("");
  }
  function secHealth(d) {
    var html = [];
    var h = d.health, feeds = V.feedStates(d.imports || []);
    var left = (d.classes || []).filter(function (r) { return r.traffic !== "human"; });
    // Health
    html.push(section("🩺 Health &amp; imports", "Whether the service works: image providers, request outcomes, the traffic classes in the period and the state of every store feed."));
    var bot = Object.keys(h.botGate).sort().reverse().slice(0, 7).map(function (day) { var c = h.botGate[day]; return { day: day, c: c }; });
    html.push('<div class="grid">' +
      card("Image providers", table([
        { h: "Provider", f: function (r) { return esc(r.provider); } },
        { h: "Drawings", n: 1, f: function (r) { return fmt(r.n); } },
        { h: "p50", n: 1, f: function (r) { return r.p50 == null ? "—" : (r.p50 / 1000).toFixed(1) + "s"; } },
        { h: "p95", n: 1, f: function (r) { return r.p95 == null ? "—" : (r.p95 / 1000).toFixed(1) + "s"; } }], h.providers) +
        '<p class="muted" style="margin-top:8px">Budget today: <b>' + fmt(h.budget.used) + "</b> / " + fmt(h.budget.limit) +
        '  · Open content reports: <b class="' + (h.openReports ? "bad" : "") + '">' + fmt(h.openReports) + "</b></p>") +
      card("Request outcomes", hbars(h.outcomes, function (r) { return '<span class="' + (r.outcome === "ok" ? "ok" : r.outcome === "fail" ? "bad" : "") + '">' + esc(r.outcome) + "</span>"; }, function (r) { return Number(r.n); }) +
        "<details><summary>Bot gate per day</summary>" + table([
          { h: "Day", f: function (r) { return esc(r.day.slice(5)); } },
          { h: "Web ok", n: 1, f: function (r) { return fmt(r.c.web_turnstile_ok); } },
          { h: "Web fail", n: 1, f: function (r) { return fmt(r.c.web_turnstile_fail); } },
          { h: "App attested", n: 1, f: function (r) { return fmt(r.c.native_attested); } },
          { h: "Unattested", n: 1, f: function (r) { return fmt((r.c.native_unattested_allowed || 0) + (r.c.native_unattested_blocked || 0)); } }], bot) + "</details>") +
      card(d.traffic === "human" ? "Not counted" : "Traffic classes", table([
        { h: "Traffic", f: function (r) { return "<b>" + esc(TRAFFIC[r.traffic] ? TRAFFIC[r.traffic][0] : r.traffic) + '</b><br><span class="muted">' + esc(TRAFFIC[r.traffic] ? TRAFFIC[r.traffic][1] : "") + "</span>"; } },
        { h: "Visitor-days", n: 1, f: function (r) { return fmt(r.visitors); } },
        { h: "Events", n: 1, f: function (r) { return fmt(r.events); } },
        { h: "Draw requests", n: 1, f: function (r) { return fmt(r.drawings); } }],
        d.traffic === "human" ? left : d.traffic || [], "Nothing filtered in this range."), d.traffic === "human" ? "excluded from the people-only numbers" : "all of these are counted above", true) +
      card("Countries", hbars(h.countries, function (r) { return esc(r.country); }, function (r) { return Number(r.users); }), "users") +
      card("Languages", hbars(h.languages, function (r) { return esc(r.lang); }, function (r) { return Number(r.n); }), "drawings") +
      card("App versions", table([
        { h: "", f: function (r) { return dot(r.platform); } },
        { h: "Version", f: function (r) { return esc(r.app_version); } },
        { h: "Installs", n: 1, f: function (r) { return fmt(r.installs); } }], h.versions, "Needs app 1.0.24+.")) +
      card("Store imports", table([
        { h: "Feed", f: function (r) { return '<span style="white-space:nowrap">' + esc(r.source) + "</span>"; } },
        { h: "", f: function (r) { return r.ok ? '<span class="ok">✓</span>' : '<span class="bad">✗</span>'; } },
        { h: "Last run", f: function (r) { return '<span class="muted">' + ago(r.ran_at) + "</span>"; } },
        { h: "Detail", f: function (r) { return '<span class="muted">' + esc(r.detail) + "</span>"; } }], (d.imports || []), "Not run yet — first run ~2 min after deploy, then nightly 04:30 UTC."), "nightly 04:30 UTC", true) +
      "</div>");

    return html.join("");
  }
  // ── New owner panels (lib/stats-extra.js) ──────────────────────────────────
  function valFmt(unit, v) { return v == null ? '<span class="muted">—</span>' : unit === "pct" ? pct(v) : fmt(Math.round(v)); }
  var STATUS = { met: ['<span class="badge ok">✓ on target</span>'], half: ['<span class="badge">½ way</span>'], below: ['<span class="badge bad-b">below</span>'], trend: ['<span class="muted">trend</span>'] };
  function secScorecard(d) {
    var html = [];
    html.push(section("📋 Scorecard", "The growth-plan numbers per Monday week (real users, UTC), newest first; the first column is the running week. Status judges the last complete week against its target (App D7: the newest cohort whose day 7 is over). Hover a metric for how it is counted."));
    var sc = d.scorecard, dg = d.digest, fr = d.freshness || [];
    var wkHead = function (w, i) { return i === 0 ? 'this week<br><small class="muted">from ' + esc(w.slice(5)) + "</small>" : "w/c " + esc(w.slice(5)); };
    var scTable = sc ? '<div class="tw"><table><tr><th>Metric</th>' + sc.weeks.map(function (w, i) { return '<th class="n">' + wkHead(w, i) + "</th>"; }).join("") +
      '<th class="n">Target</th><th>Status</th></tr>' + sc.rows.map(function (r) {
        return '<tr><td title="' + esc(r.note) + '"><b>' + esc(r.label) + "</b>" + (r.direction ? ' <span class="' + (r.direction === "up" ? "up" : r.direction === "down" ? "down" : "muted") + '">' + (r.direction === "up" ? "▲" : r.direction === "down" ? "▼" : "＝") + "</span>" : "") + "</td>" +
          r.values.map(function (v, i) { return '<td class="n' + (i === 0 ? " muted" : "") + '">' + valFmt(r.unit, v) + "</td>"; }).join("") +
          '<td class="n">' + (r.target == null ? '<span class="muted">—</span>' : valFmt(r.unit, r.target)) + "</td><td>" + STATUS[r.status][0] + "</td></tr>";
      }).join("") + "</table></div>" : '<p class="muted">No data.</p>';
    var ch = function (c, p) { if (!p) return c ? '<span class="muted">new</span>' : '<span class="muted">±0</span>'; var x = (c - p) / p; return '<span class="' + (x >= 0 ? "up" : "down") + '">' + (x >= 0 ? "▲" : "▼") + " " + Math.abs(x * 100).toFixed(0) + "%</span>"; };
    var dgBody = dg ? table([
        { h: "", f: function (r) { return esc(r.label); } },
        { h: "Week", n: 1, f: function (r) { return "<b>" + fmt(r.cur) + "</b>"; } },
        { h: "Week before", n: 1, f: function (r) { return fmt(r.prev); } },
        { h: "Change", n: 1, f: function (r) { return ch(r.cur, r.prev); } }], dg.lines) +
      (dg.top.length ? '<p class="muted" style="margin:8px 0 4px;font-size:.78rem">Search terms that gained most</p>' + table([
        { h: "Term", f: function (r) { return esc(r.query); } },
        { h: "Clicks", n: 1, f: function (r) { return fmt(r.clicks) + ' <span class="muted">(' + fmt(r.prevClicks) + ")</span>"; } },
        { h: "Impr.", n: 1, f: function (r) { return fmt(r.impressions) + ' <span class="muted">(' + fmt(r.prevImpressions) + ")</span>"; } }], dg.top) : "") +
      '<p style="margin-top:8px"><button class="btn" data-copy-digest="1" style="font-size:.78rem;padding:3px 8px">Copy as text</button> <span class="muted" style="font-size:.78rem">Emailed to the alert inbox every Monday after the nightly import (04:30 UTC).</span></p>'
      : '<p class="muted">No data.</p>';
    var age = function (h) { return h == null ? "—" : h < 1 ? "now" : h < 48 ? Math.round(h) + " h" : Math.round(h / 24) + " d"; };
    var frBody = table([
      { h: "Source", f: function (r) { return esc(r.label); } },
      { h: "Newest data", f: function (r) { return r.last ? '<span class="nw">' + esc(r.day ? r.last.slice(0, 10) : r.last.slice(0, 16).replace("T", " ")) + "</span>" : '<span class="muted">no data yet</span>'; } },
      { h: "Age", n: 1, f: function (r) { return age(r.ageH); } },
      { h: "", f: function (r) { return r.maxH == null || r.none ? "" : r.stale ? '<span class="bad">late (&gt; ' + age(r.maxH) + ")</span>" : '<span class="ok">✓</span>'; } }], fr);
    var late = fr.filter(function (r) { return r.stale; }).length;
    html.push('<div class="grid">' + card("Scorecard", scTable, "targets from docs/GROWTH-PLAN.md", true) +
      card("Monday digest" + (dg ? " — week " + esc(dg.period) : ""), dgBody, "last complete week vs the week before") +
      card("Data freshness", frBody, late ? '<span class="bad">' + late + " late</span>" : "all sources current") + "</div>");
    return html.join("");
  }
  // ── CP4 (growth plan §4): fixed dates, one card per question ───────────────
  function secCheckpoint(d) {
    var c = d.checkpoint; if (!c) return "";
    var of = function (a, b) { return b ? "<b>" + pct(a / b) + '</b> <span class="muted">' + fmt(a) + "/" + fmt(b) + "</span>" : '<span class="muted">—</span>'; };
    var SEG = [["all", "All web"], ["evergreen", "Without seasonal pages"], ["seasonal", "Seasonal pages"], ["mobile", "Phone + tablet"], ["desktop", "Desktop (never shows the bar)"]];
    var fixCard = function (title, a, b, sub) {
      return card(title, table([
        { h: "", f: function (s) { return esc(s[1]); } },
        { h: "Before 11-27 → 12-24", n: 1, f: function (s) { var x = c.fix[s[0]].before; return of(x[a], x[b]); } },
        { h: "Fix week 12-25 → 12-31", n: 1, f: function (s) { var x = c.fix[s[0]].fixWeek; return of(x[a], x[b]); } },
        { h: "From 01-01", n: 1, f: function (s) { var x = c.fix[s[0]].since; return of(x[a], x[b]); } }], SEG), sub, true);
    };
    var bn = c.banner, sum = function (k) { return bn.reduce(function (t, r) { return t + r[k]; }, 0); };
    var total = { week: "Total", total: true };
    ["mobile", "desktop", "unknown", "shown", "click", "dismiss", "android", "iosWeb"].forEach(function (k) { total[k] = sum(k); });
    var b = function (r, v) { return r.total ? "<b>" + v + "</b>" : v; };
    var bannerCard = card("Web → app bar: shown → click → installs", table([
      { h: "Week of", f: function (r) { return b(r, esc(r.week)); } },
      { h: "Finished on phone/tablet", n: 1, f: function (r) { return b(r, fmt(r.mobile)); } },
      { h: "Finished on desktop", n: 1, f: function (r) { return fmt(r.desktop) + (r.unknown ? ' <span class="muted">+' + fmt(r.unknown) + " unknown</span>" : ""); } },
      { h: "Shown", n: 1, f: function (r) { return b(r, fmt(r.shown)); } },
      { h: "Click", n: 1, f: function (r) { return of(r.click, r.shown); } },
      { h: "Hidden with ✕", n: 1, f: function (r) { return of(r.dismiss, r.shown); } },
      { h: "Android installs from the bar", n: 1, f: function (r) { return b(r, fmt(r.android)); } },
      { h: "iOS downloads, any website", n: 1, f: function (r) { return b(r, fmt(r.iosWeb)); } }], bn.length ? bn.concat([total]) : [], "Nobody has finished a picture since 12-25."),
      "from 12-25 · finished = people per day, the only ones who can see the bar (phones and tablets, once per session) · Android installs carry the bar's own tag; Apple only says “web referrer”, for every website together, and hides small numbers · kill rule: phone/tablet rates above falling more than 10 % while desktop holds", true);
    var tw = c.terms;
    var perDay = function (w, days) { return days ? (w.impressions / days).toFixed(1) : "—"; };
    var posDelta = function (r) {
      if (r.before.position == null || r.after.position == null) return '<span class="muted">—</span>';
      var x = r.before.position - r.after.position;
      return Math.abs(x) < 0.05 ? '<span class="muted">＝</span>' : '<span class="' + (x > 0 ? "up" : "down") + '">' + (x > 0 ? "▲ " : "▼ ") + Math.abs(x).toFixed(1) + "</span>";
    };
    var p1 = function (v) { return v == null ? '<span class="muted">—</span>' : v.toFixed(1); };
    var arrow = function (x, y) { return x + ' <span class="muted">→</span> ' + y; };
    var termsCard = card("Competing pages: before → after", '<div class="xscroll terms">' + table([
      { h: "Search term", f: function (r) { return esc(r.query) + (r.type === "image" ? ' <span class="muted">· images</span>' : "") + (r.season ? ' <span class="muted">· ' + (SEASON_NAME[r.season] || esc(r.season)) + "</span>" : ""); } },
      { h: "Chosen page", f: function (r) { return r.target ? '<span class="nw">' + esc(r.target) + "</span>" : '<span class="muted">image pass</span>'; } },
      { h: "Impr. per day", n: 1, f: function (r) { return arrow(perDay(r.before, tw.beforeDays), perDay(r.after, tw.afterDays)); } },
      { h: "Clicks", n: 1, f: function (r) { return arrow(fmt(r.before.clicks), fmt(r.after.clicks)); } },
      { h: "Position", n: 1, f: function (r) { return arrow(p1(r.before.position), p1(r.after.position)); } },
      { h: "", f: function (r) { return '<span class="nw">' + posDelta(r) + "</span>"; } },
      { h: "Chosen page's share", n: 1, f: function (r) { return r.target ? arrow(pct(r.before.targetShare), pct(r.after.targetShare)) : '<span class="muted">—</span>'; } },
      { h: "Pages ranking", n: 1, f: function (r) { return r.target ? arrow(fmt(r.before.pages), fmt(r.after.pages)) : '<span class="muted">—</span>'; } }], tw.rows) + "</div>",
      "28 days before 12-24 → " + (tw.afterDays ? "12-25 to " + esc(tw.last) + " (" + tw.afterDays + (tw.afterDays === 1 ? " day)" : " days)") : "no data after 12-24 yet") +
      " · share = how much of the term's impressions the chosen page gets; up = the cleanup works · Google's last 2–3 days are provisional · pages ranking needs 5 impressions, so it is lower in a short period · seasonal terms fall after Christmas anyway", true);
    var rg = c.reminder.groups, who = {};
    rg.forEach(function (g) { var w = (who[g.platform] = who[g.platform] || { n: 0, on: 0 }); w.n += g.n; if (g.opted) w.on += g.n; });
    var ACT = { on: "turned on", off: "turned off", open: "opened from the reminder" };
    var remCard = card("Daily reminder (app 1.0.33+)", table([
      { h: "Platform", f: function (r) { return dot(r.platform) + esc(PNAME[r.platform] || r.platform); } },
      { h: "Group", f: function (r) { return r.opted ? "Reminder on" : "No reminder"; } },
      { h: "Installs", n: 1, f: function (r) { return fmt(r.n); } },
      { h: "Share", n: 1, f: function (r) { return pct(r.n / who[r.platform].n); } },
      { h: "Active on day 7", n: 1, f: function (r) { return of(r.r7, r.b7); } },
      { h: "Back within 7 days", n: 1, f: function (r) { return of(r.rw, r.b7); } }], rg, "No installs on 1.0.33 or newer yet.") +
      '<p class="muted" style="margin-top:8px">' + (c.reminder.acts.length ? c.reminder.acts.map(function (a) { return esc(PNAME[a.platform] || a.platform) + " " + (ACT[a.act] || esc(a.act)) + ": " + fmt(a.n) + "×, " + fmt(a.users) + (a.users === 1 ? " install" : " installs"); }).join(" · ") : "Nobody has turned the reminder on yet.") + "</p>",
      "day 0 = the day it was turned on, or the first day on 1.0.33+ · families who turn it on are keener to begin with, so a higher return is not proof by itself", true);
    return section("🧪 CP4 reads (10 January)", "One card per CP4 question, with fixed dates: the period picker does not apply, the Real / All switch does. Under about 100 pictures a rate can move 10 points by chance.") +
      '<div class="grid">' + fixCard("Dark-mode fix: first colour ÷ picture opened", "filled", "opened", "the fix went live on the evening of 12-24 · the clean read is desktop and “without seasonal pages”") +
      fixCard("Dark-mode fix: finished ÷ first colour", "completed", "filled", "a finish happens before the bar appears, so the bar cannot raise a session's first finish") +
      bannerCard + termsCard + remCard + "</div>";
  }
  function originCard(d) {
    var og = d.origin || [];
    return card("Return rate by origin", table([
      { h: "Came from", f: function (r) { return esc(r.origin); } },
      { h: "", f: function (r) { return Object.keys(r.platforms).map(function (p) { return dot(p === "app" ? "app" : p); }).join(""); } },
      { h: "New users", n: 1, f: function (r) { return fmt(r.n); } },
      { h: "Back next day", n: 1, f: function (r) { return r.b1 ? pct(r.d1) + ' <span class="muted">' + fmt(r.r1) + "/" + fmt(r.b1) + "</span>" : '<span class="muted">—</span>'; } },
      { h: "Back within 7 days", n: 1, f: function (r) { return r.b7 ? "<b>" + pct(r.week) + '</b> <span class="muted">' + fmt(r.rw) + "/" + fmt(r.b7) + "</span>" : '<span class="muted">—</span>'; } }], og,
      "No new installs in the last 90 days."),
      "installs (and consenting web visitors) first seen in the last 90 days, by first-touch source; a day counts once it is over · Real/All switch applies", true);
  }
  function searchExtraCards(d) {
    var sf = d.searchFunnel || [], rk = d.ranking;
    var ofPrev = function (a, b) { return b ? fmt(a) + ' <small class="muted">' + pct(a / b) + "</small>" : fmt(a); };
    var out = card("Search → colouring, per page", table([
      { h: "Page", f: function (r) { return '<span class="nw">' + esc(r.page) + "</span>"; } },
      { h: "Google clicks", n: 1, f: function (r) { return fmt(r.clicks); } },
      { h: "Pos.", n: 1, f: function (r) { return r.position == null ? "—" : r.position.toFixed(1); } },
      { h: "Visitors", n: 1, f: function (r) { return fmt(r.visitors); } },
      { h: "Colour click", n: 1, f: function (r) { return ofPrev(r.cta, r.visitors); } },
      { h: "Picture", n: 1, f: function (r) { return ofPrev(r.opened, r.cta); } },
      { h: "First colour", n: 1, f: function (r) { return ofPrev(r.filled, r.opened); } },
      { h: "Finished", n: 1, f: function (r) { return ofPrev(r.completed, r.filled); } },
      { h: "Colour per click", n: 1, f: function (r) { return r.clicks ? "<b>" + pct(r.filled / r.clicks) + "</b>" : "—"; } }], sf,
      "No Google clicks in this period."),
      "top 30 pages by Google clicks in the period, then our own funnel on that page (Real/All applies to our steps, not to Google's clicks)", true);
    if (rk && rk.terms.length) {
      var spark = function (series) {
        var pts = series.map(function (x, i) { return x && x.position != null ? [i, x.position] : null; }).filter(Boolean);
        if (pts.length < 2) return "";
        var max = Math.max.apply(null, pts.map(function (p) { return p[1]; })), min = Math.min.apply(null, pts.map(function (p) { return p[1]; }));
        var span = Math.max(1, max - min), W = 96, H = 22;
        var xy = pts.map(function (p) { return (p[0] * W / 7).toFixed(1) + "," + (2 + (p[1] - min) * (H - 4) / span).toFixed(1); }).join(" ");
        return '<svg width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + " " + H + '" aria-hidden="true"><polyline fill="none" stroke="var(--accent)" stroke-width="1.6" points="' + xy + '"/></svg>';
      };
      out += card("Ranking trend", '<div class="xscroll terms"><div class="tw"><table><tr><th>Search term</th><th class="n">Impr. 28 d</th>' +
        rk.weeks.map(function (w) { return '<th class="n">' + esc(w.slice(5)) + "</th>"; }).join("") + '<th>Trend</th><th class="n">Change</th></tr>' +
        rk.terms.map(function (t) {
          return "<tr><td>" + esc(t.query) + '</td><td class="n">' + fmt(t.impressions28) + "</td>" +
            t.series.map(function (x) { return '<td class="n" title="' + (x ? fmt(x.clicks) + " clicks · " + fmt(x.impressions) + " impr." : "no data") + '">' + (x && x.position != null ? x.position.toFixed(1) : '<span class="muted">—</span>') + "</td>"; }).join("") +
            "<td>" + spark(t.series) + '</td><td class="n">' + (t.change == null ? "—" : '<span class="' + (t.change > 0 ? "up" : "down") + '">' + (t.change > 0 ? "▲ " : "▼ ") + Math.abs(t.change).toFixed(1) + "</span>") + "</td></tr>";
        }).join("") + "</table></div></div>",
        "average Google position per Monday week of the 15 web terms with most impressions in the last 28 days (lower is better; ▲ = moved up)", true);
    }
    return out;
  }
  var SEASON_NAME = { christmas: "🎄 Christmas", winter: "❄️ Winter", ramadan: "🌙 Ramadan &amp; Eid", childrensday: "🎈 Children's Day (23 April)", february: "💝 Valentine's &amp; carnival", spring: "🌷 Spring", easter: "🐣 Easter" };
  var MONTH = ["", "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  function secSeason(d) {
    var se = d.season || [];
    var vs = function (c, p) { return fmt(c) + ' <span class="muted">(' + fmt(p) + ")</span>"; };
    return section("🗓 Seasons", "Each season's topic pages in all languages: when it is shown first on the hubs, how many pictures are published, and Google + colouring over the last 28 days (the 28 days before in brackets). Not filtered by the period picker; colouring counts real web visitors.") +
      '<div class="grid">' + card("Season panel", table([
        { h: "Season", f: function (r) { return "<b>" + (SEASON_NAME[r.id] || esc(r.id)) + "</b>"; } },
        { h: "Shown first", f: function (r) { return (r.inSeason ? '<span class="badge ok">now</span> ' : '<span class="muted">in ' + r.monthsAhead + (r.monthsAhead === 1 ? " month" : " months") + "</span> ") + '<span class="muted">' + r.months.map(function (m) { return MONTH[m]; }).join(", ") + "</span>"; } },
        { h: "Topics", n: 1, f: function (r) { return fmt(r.topics); } },
        { h: "Pages", n: 1, f: function (r) { return fmt(r.pages); } },
        { h: "Pictures", n: 1, f: function (r) { return fmt(r.pictures); } },
        { h: "Google clicks", n: 1, f: function (r) { return vs(r.clicks, r.prevClicks); } },
        { h: "Impressions", n: 1, f: function (r) { return vs(r.impressions, r.prevImpressions); } },
        { h: "Visitors", n: 1, f: function (r) { return fmt(r.visitors); } },
        { h: "First colours", n: 1, f: function (r) { return fmt(r.fills); } }], se, "No seasonal topics."),
        "topic + picture pages under each season's topic URLs", true) + "</div>";
  }

  // Weekly parent pack (growth plan R4): numbers only, never an address.
  function secParentPack(d) {
    var p = d.parentPack; if (!p) return "";
    var per100 = function (a, b) { return b ? (100 * a / b).toFixed(1) : "—"; };
    var btn = function (act, label) { return '<button class="btn" data-pack="' + act + '">' + label + "</button> "; };
    var T = p.totals;
    var status = "<p><b>" + (p.enabled ? "ON" : "OFF") + "</b>" + (p.launched ? " · first switched on " + esc(p.launched) : " · nobody sees the form, nothing is sent") + "</p>" +
      '<p class="' + (p.mailChecked ? "" : "bad") + '">' + (p.mailChecked ? "✓ Test mail checked: no tracking pixel" : p.mailReady ? "✗ Cannot be switched on yet: send the test mails, check their source for a tracking pixel, then confirm here." : "✗ Cannot be switched on yet: Amazon SES (the mail service without a tracking pixel) is not set up. Steps: docs/parent-pack-ses-setup.md.") + "</p>" +
      '<div class="report-actions">' + btn(p.enabled ? "disable" : "enable", p.enabled ? "Switch off" : "Switch on") + btn("testmails", "Send the 3 test mails to our inbox") +
      btn(p.mailChecked ? "mailunchecked" : "mailchecked", p.mailChecked ? "Undo the mail check" : "Test mail has no tracking pixel") + "</div>";
    var numbers = table([{ h: "", f: function (r) { return esc(r[0]); } }, { h: "Total", n: 1, f: function (r) { return r[1]; } }], [
      ["Parents subscribed now", fmt(p.subscribers.confirmed)], ["Waiting for confirmation", fmt(p.subscribers.waiting)],
      ["Sign-ups confirmed", fmt(T.confirmed)], ["Confirmed per 100 web visitors", per100(T.confirmed, p.visitors)],
      ["Confirmed per 100 who saw the form", per100(T.confirmed, p.formSeen)], ["Requested, before confirming", fmt(T.requested)],
      ["Unsubscribed", fmt(T.unsubscribed)], ["Deleted: never confirmed or no answer after a year", fmt(T.expired)], ["Deleted: address does not work", fmt(T.bounced)]]);
    var sends = table([{ h: "Pack", f: function (r) { return '<a href="/en/coloring-pages/pack/' + esc(r.week) + '/">' + esc(r.week) + "</a>"; } }, { h: "Friday", f: function (r) { return esc(r.send_date); } },
      { h: "Mails", n: 1, f: function (r) { return fmt(r.recipients); } }, { h: "Visitors in 7 days", n: 1, f: function (r) { return fmt(r.visitors); } },
      { h: "Per 100 mails", n: 1, f: function (r) { return per100(r.visitors, r.recipients); } }, { h: "PDF opened", n: 1, f: function (r) { return fmt(r.downloads); } }], p.sends, "No pack sent yet.");
    var cols = function (key, h) { return [{ h: h, f: function (r) { return esc(r[key]); } }, { h: "Requested", n: 1, f: function (r) { return fmt(r.requested); } }, { h: "Confirmed", n: 1, f: function (r) { return fmt(r.confirmed); } }, { h: "Left", n: 1, f: function (r) { return fmt(r.unsubscribed); } }]; };
    var next = p.planned.map(function (w) {
      return "<p><b>" + esc(w.week) + "</b> · Friday " + esc(w.date) + (w.stored ? "" : " · preview, fixed once the pack is on") +
        (w.pictures.length < p.size ? ' · <b class="bad">only ' + w.pictures.length + " of " + p.size + " pictures</b>" : "") + '</p><div style="display:flex;flex-wrap:wrap;gap:10px">' +
        w.pictures.map(function (x) {
          return '<div style="width:130px"><img loading="lazy" alt="" src="' + esc(x.url) + '" style="width:130px;height:130px;object-fit:contain;background:#fff;border-radius:8px"><div class="muted">' + esc(x.subject) + " · " + esc(x.topic) + " · " + esc(x.role) + "</div>" +
            (w.stored ? '<button class="btn" data-pack="takeout" data-week="' + esc(w.week) + '" data-url="' + esc(x.url) + '">Take out</button>' : "") + "</div>";
        }).join("") + "</div>";
    }).join("");
    return section("✉️ Parent pack", "5 coloring pages by mail every Friday, for parents who asked for it. Counts since the first switch-on. Stop rule: after 8 weeks fewer than 20 confirmed or fewer than 20 pack visitors per 100 mails.") +
      '<div class="grid">' + card("Status", status, null, true) + card("Sign-ups", numbers) + card("Packs sent", sends, null, true) +
      card("By language", table(cols("lang", "Language"), p.byLang, "No sign-ups yet.")) + card("By page", table(cols("page", "Page"), p.byPage, "No sign-ups yet.")) +
      card("Next pack", next, null, true) + "</div>";
  }

  // ── Sections, loaded when they come near the screen ─────────────────────────
  var SECTIONS = [
    { id: "overview", title: "", parts: ["kpis", "store", "edge", "feedback", "retention", "stickiness", "classes", "unsplit", "imports"], eager: true, render: secOverview },
    { id: "scorecard", title: "📋 Scorecard", parts: ["scorecard", "digest", "freshness"], eager: true, render: secScorecard },
    { id: "cp4", title: "🧪 CP4 reads (10 January)", parts: ["checkpoint"], render: secCheckpoint },
    { id: "returns", title: "🔁 Return", parts: ["returns", "origin"], render: secReturns },
    { id: "ratings", title: "⭐ App Store &amp; Google Play ratings", parts: ["store", "imports"], render: secRatings },
    { id: "users", title: "👥 Users &amp; activity", parts: ["series", "daily"], render: secUsers },
    { id: "edge", title: "🌐 Website traffic", parts: ["edge", "imports"], render: secEdge },
    { id: "search", title: "🔎 Google Search", parts: ["search", "searchFunnel", "ranking", "imports"], render: secSearch },
    { id: "season", title: "🗓 Seasons", parts: ["season"], render: secSeason },
    { id: "prompts", title: "🎨 What people draw", parts: ["prompts"], render: secPrompts },
    { id: "usage", title: "📱 Screens, pages &amp; actions", parts: ["usage"], render: secUsage },
    { id: "behaviour", title: "🔍 Why people stop", parts: ["behaviour"], render: secBehaviour },
    { id: "journeys", title: "🧭 User journeys", parts: ["journeys"], render: secJourneys },
    { id: "acquisition", title: "📣 Where users come from", parts: ["acquisition", "imports"], render: secAcquisition },
    { id: "feedback", title: "💬 In-app feedback &amp; ratings", parts: ["feedback"], render: secFeedback },
    { id: "vitals", title: "🛠 App quality (Android vitals)", parts: ["vitals", "imports"], render: secVitals },
    { id: "safety", title: "🛡 Safety", parts: ["safety"], render: secSafety },
    { id: "pack", title: "✉️ Parent pack (weekly mail)", parts: ["parentPack"], render: secParentPack },
    { id: "health", title: "🩺 Health &amp; imports", parts: ["health", "classes", "imports"], render: secHealth },
  ];
  var byId = {}; SECTIONS.forEach(function (s) { byId[s.id] = s; });
  var D = {}, qkey = "", loaded = {}, loading = {}, visible = {}, queue = [], active = 0, gen = 0;
  var MAX_PARALLEL = 2;

  function placeholders() {
    $("root").innerHTML = SECTIONS.map(function (s) {
      return '<section class="lz" id="sec-' + s.id + '" data-sec="' + s.id + '">' + (s.title ? '<h2 class="sec">' + s.title + "</h2>" : "") + '<p class="muted lzwait">Loading…</p></section>';
    }).join("");
    SECTIONS.forEach(function (s) { io.observe($("sec-" + s.id)); });
  }
  function drawSection(id, background) {
    var s = byId[id], box = $("sec-" + id); if (!box) return;
    var html = "";
    try { html = s.render(D) || ""; } catch (e) { html = '<div class="err">Could not show this section: ' + esc(e.message) + "</div>"; }
    var draw = function () { box.innerHTML = html; box.classList.toggle("lz", false); box.hidden = !html; };
    if (background) keepingView(draw, box); else draw();
    if (id === "users") Array.prototype.forEach.call(document.querySelectorAll("#bucket button"), function (b) { b.classList.toggle("on", b.dataset.v === D.bucket); });
  }
  function setMeta(d) {
    $("meta").textContent = (d.from === d.to ? periodLabel(d.from) : periodLabel(d.from) + " → " + periodLabel(d.to)) + " (UTC) · " + d.days + (d.days === 1 ? " day" : " days") +
      " · compared with " + d.prevFrom + (d.prevFrom === d.prevTo ? "" : " → " + d.prevTo) + " · " + (PNAME[d.platform] || "All platforms") + " · " + (d.traffic === "human" ? "real users" : "all traffic") + " · updated " + new Date(d.generatedAt).toLocaleTimeString();
  }
  function pump() {
    while (active < MAX_PARALLEL && queue.length) fetchSection(queue.shift().id, false);
  }
  function want(id, background) {
    if (loading[id] || (loaded[id] === qkey && !background)) return;
    if (background) { fetchSection(id, true); return; }
    if (!queue.some(function (q) { return q.id === id; })) queue.push({ id: id });
    pump();
  }
  function fetchSection(id, background) {
    var s = byId[id], myGen = gen, myKey = qkey;
    loading[id] = true; active++;
    var t0 = Date.now();
    fetch("/api/admin/stats?" + myKey + "&parts=" + s.parts.join(","), { credentials: "same-origin" })
      .then(function (r) {
        if (r.status === 401) { location.href = "/admin/login"; throw new Error("auth"); }
        if (!r.ok) throw new Error("HTTP " + r.status);
        return r.json();
      })
      .then(function (d) {
        if (myGen !== gen) return; // the period changed meanwhile
        Object.keys(d).forEach(function (k) { D[k] = d[k]; });
        loaded[id] = myKey;
        if (!$("meta").dataset.set || background) { setMeta(d); $("meta").dataset.set = "1"; }
        drawSection(id, background);
        timings[id] = Date.now() - t0;
      })
      .catch(function (e) {
        if (e.message === "auth" || myGen !== gen) return;
        var box = $("sec-" + id); if (box && !background) box.innerHTML = (s.title ? '<h2 class="sec">' + s.title + "</h2>" : "") + '<div class="err">Could not load: ' + esc(e.message) + ' <a data-retry="' + id + '">Try again</a></div>';
      })
      .then(function () { loading[id] = false; active--; pump(); });
  }
  var timings = {};
  window.__statsTimings = timings;
  var io = new IntersectionObserver(function (entries) {
    entries.forEach(function (e) {
      var id = e.target.dataset.sec;
      visible[id] = e.isIntersecting;
      if (e.isIntersecting) want(id);
    });
  }, { rootMargin: "600px 0px" });

  // A background refresh must leave the reader where they were.
  function keepingView(draw, scope) {
    var root = scope || $("root"), all = function (sel) { return Array.prototype.slice.call(root.querySelectorAll(sel)); };
    var open = all("details").map(function (x) { return x.open; }), tops = all(".scroll,.xscroll").map(function (x) { return x.scrollTop; });
    draw();
    all("details").forEach(function (x, i) { if (open[i]) x.open = true; });
    all(".scroll,.xscroll").forEach(function (x, i) { if (tops[i]) x.scrollTop = tops[i]; });
  }

  function $(id) { return document.getElementById(id); }
  function todayUtc() { return new Date().toISOString().slice(0, 10); }
  function addDays(s, n) { var t = new Date(s + "T00:00:00Z"); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); }
  function addMonths(s, n) { var t = new Date(s.slice(0, 8) + "01T00:00:00Z"); t.setUTCMonth(t.getUTCMonth() + n); return t.toISOString().slice(0, 10); }

  function setPills() {
    ["range", "platform", "traffic"].forEach(function (id) {
      Array.prototype.forEach.call(document.querySelectorAll("#" + id + " button"), function (b) { b.classList.toggle("on", b.dataset.v === state[id]); });
    });
    var stepping = ["day", "week", "month"].indexOf(state.range) >= 0;
    $("step").style.display = stepping ? "" : "none";
    $("custom").style.display = state.range === "custom" ? "" : "none";
    var at = state.at || todayUtc();
    $("at").value = at; $("at").max = todayUtc();
    $("from").max = $("to").max = todayUtc();
    $("from").value = state.from || addDays(todayUtc(), -29); $("to").value = state.to || todayUtc();
    $("next").disabled = !state.at || state.at >= todayUtc();
  }

  function query() {
    var q = "range=" + state.range + "&platform=" + state.platform + "&traffic=" + state.traffic;
    if (state.bucket) q += "&bucket=" + state.bucket;
    if (state.at && ["day", "week", "month"].indexOf(state.range) >= 0) q += "&at=" + state.at;
    if (state.range === "custom") q += "&from=" + ($("from").value || "") + "&to=" + ($("to").value || "");
    return q;
  }

  // Each period/platform/traffic choice starts over: placeholders, then every
  // section fetches only its own parts once it comes near the screen.
  function load() {
    gen++; qkey = query(); D = {}; loaded = {}; loading = {}; queue = []; active = 0;
    setPills();
    try { localStorage.setItem("lala-stats", JSON.stringify({ range: state.range, platform: state.platform, traffic: state.traffic, from: state.from, to: state.to })); } catch (e) {}
    $("meta").textContent = "Loading…"; delete $("meta").dataset.set;
    placeholders();
    SECTIONS.forEach(function (s) { if (s.eager) want(s.id); });
  }
  function refresh(id) { if (loaded[id]) fetchSection(id, true); }
  ["range", "platform", "traffic", "bucket"].forEach(function (id) {
    $(id).addEventListener("click", function (e) {
      var v = e.target.dataset && e.target.dataset.v; if (!v) return;
      if (id === "range" && v !== state.range) { state.at = null; state.bucket = ""; } // the new period picks its own bucket
      state[id] = v; load();
    });
  });
  function step(n) {
    var at = state.at || todayUtc();
    at = state.range === "month" ? addMonths(at, n) : addDays(at, n * (state.range === "week" ? 7 : 1));
    state.at = at >= todayUtc() ? null : at; load();
  }
  $("prev").addEventListener("click", function () { step(-1); });
  $("next").addEventListener("click", function () { step(1); });
  $("now").addEventListener("click", function () { state.at = null; load(); });
  $("at").addEventListener("change", function () { var v = this.value; state.at = v && v < todayUtc() ? v : null; load(); });
  $("apply").addEventListener("click", function () { state.from = $("from").value; state.to = $("to").value; load(); });
  $("root").addEventListener("click", function (e) {
    if (!e.target) return;
    if (e.target.id === "csv") downloadCsv();
    if (e.target.dataset && e.target.dataset.traffic) { state.traffic = e.target.dataset.traffic; load(); }
    if (e.target.dataset && e.target.dataset.platform) { state.platform = e.target.dataset.platform; load(); }
    if (e.target.dataset && e.target.dataset.wlMore) { wlAll = !wlAll; drawSection("search", true); return; }
    if (e.target.dataset && e.target.dataset.retry) { want(e.target.dataset.retry); return; }
    if (e.target.dataset && e.target.dataset.copyDigest && D.digest) {
      var b = e.target;
      (navigator.clipboard ? navigator.clipboard.writeText(D.digest.text) : Promise.reject()).then(function () { b.textContent = "Copied ✓"; }, function () { b.textContent = "Copy failed"; });
      return;
    }
    if (e.target.dataset && e.target.dataset.journey) openJourney(e.target.dataset.journey);
    if (e.target.dataset && e.target.dataset.journeyClose) { $("journey").hidden = true; }
    if (e.target.dataset && e.target.dataset.pack) {
      var pb = e.target, act = pb.dataset.pack, body = { action: act };
      if (act === "takeout") { body.week = pb.dataset.week; body.url = pb.dataset.url; }
      if (act === "mailchecked" || act === "mailunchecked") body = { action: "mailchecked", ok: act === "mailchecked" };
      pb.disabled = true;
      fetch("/api/admin/parent-pack", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
        .then(function (r) { if (!r.ok) throw new Error(r.status === 409 ? (D.parentPack && D.parentPack.mailReady ? "The test mail must be checked first." : "Amazon SES is not set up yet.") : "Could not save that. Please try again.");
          if (act === "testmails") { pb.textContent = "Sent ✓"; return; } refresh("pack"); })
        .catch(function (err) { pb.disabled = false; alert(err.message); });
    }
    if (e.target.dataset && e.target.dataset.library) {
      e.target.disabled = true;
      fetch("/api/admin/library-review", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: e.target.dataset.library, verdict: e.target.dataset.verdict }) })
        .then(function (r) { if (!r.ok) throw new Error(); refresh("safety"); })
        .catch(function () { e.target.disabled = false; alert("Could not save that. Please try again."); });
    }
    if (e.target.dataset && e.target.dataset.report) {
      var verdict = e.target.dataset.verdict;
      e.target.disabled = true;
      fetch("/api/admin/content-reports", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: Number(e.target.dataset.report), status: verdict, blockSubject: verdict === "actioned" }) })
        .then(function (r) { if (!r.ok) throw new Error(); var sec = e.target.closest("[data-sec]"); refresh(sec ? sec.dataset.sec : "health"); })
        .catch(function () { e.target.disabled = false; alert("Could not save that. Please try again."); });
    }
  });
  // ── One install's timeline (GET ?journey=<id>), oldest first, split into sessions.
  var STEP = { app_open: "📱 Opened the app", complete: "✅ Finished a picture", save: "💾 Saved", print: "🖨️ Printed",
    share: "📤 Shared", share_art: "🖼️ Shared art", community_share: "🌍 Shared to community", challenge_create: "🏆 Made a challenge",
    challenge_open: "🏆 Opened a challenge", page_cta_open: "📄 Came from a coloring page", gallery_open: "🖼️ Opened the gallery", scene_open: "🏞️ Opened a scene",
    journal_open: "📔 Opened the journal", report_content: "🚩 Reported a picture", review_prompt: "⭐ Saw the rating prompt",
    review_store_open: "⭐ Opened the store page", feedback_open: "💬 Opened feedback", engage: "👆 First interaction",
    error: "⚠️ App error" };
  function stepLabel(s) {
    var p = s.props || {};
    if (s.kind === "draw") {
      var subj = p.subject ? " “" + esc(p.subject) + "”" : "";
      var meta = [s.detail, p.difficulty, p.ms != null ? (p.ms / 1000).toFixed(1) + "s" : ""].filter(Boolean).map(esc).join(" · ");
      return (s.what === "ok" ? "🎨 Drew" + subj : '<span class="bad">⛔ Drawing refused (' + esc(s.what) + ")" + subj + "</span>") +
        (meta ? ' <span class="muted">' + meta + "</span>" : "");
    }
    if (s.what === "screen_view") return "👀 " + esc(s.detail || "screen");
    if (s.what === "page_view") return "🌐 " + esc(s.detail || "page");
    var extra = Object.keys(p).filter(function (k) { return !/^acq_/.test(k); }).map(function (k) { return esc(k) + " " + esc(String(p[k])); }).join(" · ");
    return (STEP[s.what] || esc(s.what.replace(/_/g, " "))) + (extra ? ' <span class="muted">' + extra + "</span>" : "");
  }
  function renderJourney(box, j) {
    var steps = j.steps.slice().reverse(), rows = [], prev = null, n = 0;
    steps.forEach(function (s) {
      var t = new Date(s.ts).getTime();
      if (prev == null || t - prev > 30 * 60000) {
        n++;
        rows.push('<tr><td colspan="3"><b>Session ' + n + "</b> · " + esc(String(s.ts).slice(0, 16).replace("T", " ")) + " UTC · " +
          esc(PNAME[s.platform] || s.platform) + (s.app_version ? " " + esc(s.app_version) : "") + (s.traffic !== "human" ? ' · <span class="muted">' + esc(s.traffic) + "</span>" : "") + "</td></tr>");
      }
      rows.push('<tr><td class="muted">' + esc(String(s.ts).slice(11, 16)) + "</td><td>" + (prev == null || t - prev > 30 * 60000 ? "" : "+" + Math.round((t - prev) / 1000) + "s") + "</td><td>" + stepLabel(s) + "</td></tr>");
      prev = t;
    });
    var i = j.install || {};
    box.innerHTML = "<h2>Install " + esc(j.id.slice(0, 8)) + "… <small>" + [i.country, i.first_version, i.acq_source ? "came from " + i.acq_source : "", i.traffic].filter(Boolean).map(esc).join(" · ") +
      '</small> <button class="btn" data-journey-close="1" style="margin-left:auto">Close</button></h2>' +
      (rows.length ? '<div class="tw"><table>' + rows.join("") + "</table></div>" : '<p class="muted">Nothing recorded for this install.</p>') +
      (j.truncated ? '<p class="muted">Showing the latest 500 steps.</p>' : "");
  }
  function openJourney(id) {
    var box = $("journey"); if (!box) return;
    box.hidden = false; box.innerHTML = '<p class="muted">Loading…</p>';
    box.scrollIntoView({ block: "nearest" });
    fetch("/api/admin/stats?journey=" + encodeURIComponent(id), { credentials: "same-origin" })
      .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
      .then(function (j) { renderJourney(box, j); })
      .catch(function (e) { box.innerHTML = '<p class="bad">Could not load this journey: ' + esc(e.message) + "</p>"; });
  }

  // One tooltip for every chart; a tap shows it on touch screens.
  var tip = $("tip");
  function showTip(e) {
    var t = e.target.closest && e.target.closest("[data-tip]");
    if (!t) { tip.style.display = "none"; return; }
    tip.textContent = t.getAttribute("data-tip");
    tip.style.display = "block";
    var x = Math.min(e.clientX + 12, innerWidth - tip.offsetWidth - 8), y = e.clientY - tip.offsetHeight - 10;
    tip.style.transform = "translate(" + Math.max(8, x) + "px," + (y < 8 ? e.clientY + 14 : y) + "px)";
  }
  document.addEventListener("pointermove", showTip);
  document.addEventListener("pointerdown", showTip);
  addEventListener("scroll", function () { tip.style.display = "none"; }, { passive: true });
  document.getElementById("import").addEventListener("click", function () {
    var b = this; b.disabled = true; b.textContent = "Import started…";
    fetch("/api/admin/stats", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "import" }) })
      .then(function () { setTimeout(function () { b.disabled = false; b.textContent = "↻ Store import"; load(); }, 20000); });
  });
  load();
  // Auto-refresh, but never while someone is working in a field on the page.
  setInterval(function () {
    var a = document.activeElement;
    if (document.hidden || (a && /^(INPUT|SELECT)$/.test(a.tagName))) return;
    // Only what is loaded and on screen; the rest refreshes when scrolled to.
    SECTIONS.forEach(function (s) { if (visible[s.id] && loaded[s.id] === qkey) fetchSection(s.id, true); else if (!visible[s.id]) delete loaded[s.id]; });
  }, 60 * 1000);
})();
</script>
</body>
</html>`;
}

module.exports = { renderAdminStatsPage };
