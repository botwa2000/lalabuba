"use strict";
// Keeps the single prod process answering drawings and its healthcheck when
// something hogs the event loop, and tells the team when that happens.
//
// Why (2026-12-02): crawler bursts of ~10 SEO pages/s each blocked the loop for
// 60-230 ms (gallery.json re-parsed ~70x per page). /api/health stopped answering
// within 5 s, Swarm killed the only replica and children's drawings got 502
// "busy" screens (11-28, 11-29, 11-30). The parse is fixed in lib/gallery.js;
// this module is the safety net so the NEXT slow path degrades crawlers, not kids.
//
//  1. lag sampler      — timer drift every 250 ms = how late the loop is right now
//  2. shouldShed(req)  — while lag > SHED_LAG_MS, extension-less page GETs (what
//                        crawlers hammer) get a fast 503 + Retry-After instead of
//                        queueing; /api/*, /admin, static files are never shed
//  3. per-minute stats — monitorEventLoopDelay p99/max; a slow minute is logged
//                        and (throttled) emailed to the team inbox
//  4. restart check    — a heartbeat file on the data volume; booting the SAME
//                        commit shortly after the last heartbeat with no clean
//                        shutdown recorded = an unplanned restart → email
const fs = require("fs");
const path = require("path");
const { monitorEventLoopDelay } = require("perf_hooks");

const SHED_LAG_MS = Number(process.env.SHED_LAG_MS) || 1000;
const SLOW_MINUTE_MAX_MS = 2000;          // a minute whose worst stall exceeds this is "slow"
const ALERT_EVERY_MS = 6 * 3600 * 1000;   // at most one lag email per 6 h
const SAMPLE_MS = 250;

let lagMs = 0;
let shed = 0;
let lastAlertAt = 0;
const minutes = []; // last 60: { at, p99, max, shed }
let histogram = null;
let started = false;

function currentLagMs() { return lagMs; }

function isSheddable(req) {
  if (req.method !== "GET" && req.method !== "HEAD") return false;
  const p = (req.url || "/").split("?")[0];
  if (p.startsWith("/api/") || p.startsWith("/admin") || p.startsWith("/docs")) return false;
  if (/\.[a-z0-9]{2,5}$/i.test(p)) return false; // css/js/png/xml … — cheap and needed by real visitors
  return true;
}

/** true → the caller should answer 503 now instead of rendering. */
function shouldShed(req) {
  if (lagMs < SHED_LAG_MS || !isSheddable(req)) return false;
  shed++;
  return true;
}

function sendShed(res) {
  res.writeHead(503, { "Content-Type": "text/plain; charset=utf-8", "Retry-After": "30", "Cache-Control": "no-store" });
  res.end("Busy — please retry shortly.");
}

function stats() {
  const last = minutes.slice(-60);
  return {
    lagMs: Math.round(lagMs),
    shedLastHour: last.reduce((a, m) => a + m.shed, 0),
    slowMinutesLastHour: last.filter((m) => m.max > SLOW_MINUTE_MAX_MS).length,
    worstMaxMsLastHour: last.reduce((a, m) => Math.max(a, m.max), 0),
    p99MsLastMinute: last.length ? last[last.length - 1].p99 : null,
  };
}

function alert(subject, text) {
  try { require("./email").sendAdminAlert(subject, text).catch(() => {}); } catch { /* never throws */ }
}

function rollMinute() {
  const p99 = Math.round(histogram.percentile(99) / 1e6);
  const max = Math.round(histogram.max / 1e6);
  histogram.reset();
  const m = { at: Date.now(), p99, max, shed };
  shed = 0;
  minutes.push(m);
  if (minutes.length > 60) minutes.shift();
  if (max > SLOW_MINUTE_MAX_MS || m.shed > 0) {
    console.warn(`[eventloop] slow minute p99=${p99}ms max=${max}ms shed=${m.shed}`);
    if (Date.now() - lastAlertAt > ALERT_EVERY_MS && process.env.APP_ENV === "prod") {
      lastAlertAt = Date.now();
      alert("Lalabuba prod: event loop stalled",
        `The prod server's event loop stalled: worst ${max} ms in the last minute (p99 ${p99} ms); ${m.shed} crawler page(s) were answered 503 to protect drawings.\n` +
        `While it stalls, /api/health slows down and Swarm may restart the container (502s for children).\n` +
        `Look at: docker service logs lalabuba-prod_app | grep eventloop ; nginx access log for the burst; a CPU profile of the hot route.\n` +
        `Last hour: ${JSON.stringify(stats())}`);
    }
  }
}

// ── unplanned-restart detection ──────────────────────────────────────────────
const STATE_FILE = process.env.LALABUBA_RUNTIME_STATE || path.join(__dirname, "..", "data", "runtime-state.json"); // tests override
const BEAT_MS = 30_000;

function buildCommit() {
  try { return fs.readFileSync(path.join(__dirname, "..", "BUILD_COMMIT"), "utf8").trim().slice(0, 40) || null; }
  catch { return null; }
}

function writeState(extra) {
  try { fs.writeFileSync(STATE_FILE, JSON.stringify({ commit: buildCommit(), pid: process.pid, beatAt: Date.now(), ...extra })); }
  catch { /* data volume missing (local dev) */ }
}

/** Pure: did the previous run end unplanned? (exported for the test) */
function classifyPrevious(prev, commit, now = Date.now()) {
  if (!prev || !prev.beatAt) return null;
  if (prev.clean) return null;                        // SIGTERM handler ran → deploy/scale/stop
  if (!commit || prev.commit !== commit) return null; // new build → a deploy
  if (now - prev.beatAt > 15 * 60_000) return null;   // long gap → host reboot / maintenance
  return { lastBeatAt: new Date(prev.beatAt).toISOString(), downForS: Math.round((now - prev.beatAt) / 1000) };
}

function checkPreviousRun() {
  let prev = null;
  try { prev = JSON.parse(fs.readFileSync(STATE_FILE, "utf8")); } catch { /* first run */ }
  const verdict = classifyPrevious(prev, buildCommit());
  if (verdict) {
    console.error(`[restart] UNPLANNED restart of the same build — last heartbeat ${verdict.lastBeatAt} (${verdict.downForS}s ago). Usually: healthcheck kill (event loop stalled) or a crash.`);
    if (process.env.APP_ENV === "prod") {
      alert("Lalabuba prod restarted unexpectedly",
        `The prod app restarted without a deploy (same build ${buildCommit()}). Last heartbeat ${verdict.lastBeatAt}, ~${verdict.downForS}s before this boot.\n` +
        `Requests during the gap got 502 — the app shows children "The drawing service is busy".\n` +
        `Check: docker service ps lalabuba-prod_app --no-trunc (exit 137 + "unhealthy" = event loop stalled), ` +
        `docker logs <previous container> | tail, and grep "[eventloop]" in the logs before it.`);
    }
  }
}

function start() {
  if (started) return;
  started = true;
  histogram = monitorEventLoopDelay({ resolution: 20 });
  histogram.enable();
  let expected = Date.now() + SAMPLE_MS;
  setInterval(() => {
    const now = Date.now();
    lagMs = Math.max(0, now - expected);
    expected = now + SAMPLE_MS;
  }, SAMPLE_MS).unref();
  setInterval(rollMinute, 60_000).unref();

  checkPreviousRun();
  writeState();
  setInterval(() => writeState(), BEAT_MS).unref();
  const clean = () => { writeState({ clean: true }); };
  process.once("SIGTERM", () => { clean(); process.exit(0); });
  process.once("SIGINT", () => { clean(); process.exit(0); });
}

module.exports = { start, shouldShed, sendShed, stats, currentLagMs, _isSheddable: isSheddable, _classifyPrevious: classifyPrevious };
