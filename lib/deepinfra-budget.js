"use strict";
// DeepInfra balance protection (2026-12-13). One prepaid account pays for the
// children's live traffic (tier-1 pictures, translation, both moderation layers)
// AND for bulk jobs (library screen, daily-word buffer, gallery top-up). On 12-12
// a bulk re-screen spent the last credit: HTTP 402 → moderation failed closed →
// every child's drawing was refused for hours.
//
// 1. Hourly balance check (startMonitor) → email info@ below ALERT_USD, again
//    below URGENT_USD, and on any 402 seen by live traffic (noteHttpStatus).
// 2. Bulk jobs run inside runBulk(): refused below BULK_MIN_USD, re-checked with
//    checkpoint() while they run, and every DeepInfra call they make uses a
//    scoped token with its own spending cap (one per model: DeepInfra only caps
//    single-model tokens). A bulk job can never spend the children's reserve.
// 3. key(model): the key for a call. Inside runBulk → the job's capped token
//    (minted on first use, never falls back to the account key); anywhere else →
//    DEEPINFRA_API_KEY. AsyncLocalStorage keeps the two apart in one process.

const { AsyncLocalStorage } = require("async_hooks");

const API = "https://api.deepinfra.com";
const usd = (name, dflt) => { const n = Number(process.env[name]); return Number.isFinite(n) && n > 0 ? n : dflt; };
// Usual spend is ~$0.6/week (Nov $2.59, Dec to 12-13 $1.54), so "20 % of a week"
// would be ~12 cents: too late to act on. Fixed floors, raised by real spend.
const ALERT_USD    = () => usd("DEEPINFRA_ALERT_USD", 10);
const URGENT_USD   = () => usd("DEEPINFRA_URGENT_USD", 3);
const BULK_MIN_USD = () => usd("DEEPINFRA_BULK_MIN_USD", 15);
const HOUR = 3600_000;

const als = new AsyncLocalStorage();
let state = { creditUsd: null, suspended: null, checkedAt: 0, weeklyUsd: null, error: null };
let inflight = null;
const lastAlert = {};

class BulkPausedError extends Error {
  constructor(msg) { super(msg); this.name = "BulkPausedError"; this.code = "BULK_PAUSED"; }
}

async function api(pathname, init = {}) {
  const key = process.env.DEEPINFRA_API_KEY;
  if (!key) throw new Error("DEEPINFRA_API_KEY not set");
  const res = await fetch(API + pathname, { ...init, signal: AbortSignal.timeout(10_000),
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", ...(init.headers || {}) } });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`DeepInfra ${pathname.split("?")[0]} HTTP ${res.status}`);
  return body;
}

// Only numbers are read from the billing answer (it also holds the billing
// address): stripe_balance < 0 is prepaid credit, > 0 is money owed.
async function refresh() {
  const c = await api("/payment/checklist");
  const sb = Number(c.stripe_balance);
  const next = { creditUsd: Number.isFinite(sb) ? Math.round(-sb * 100) / 100 : null, suspended: !!c.suspended,
    checkedAt: Date.now(), weeklyUsd: state.weeklyUsd, error: null };
  try { next.weeklyUsd = await weeklySpendUsd(); } catch { /* keep the last figure */ }
  state = next;
  return state;
}

/** Spend per 7 days over last month + this month so far (USD). */
async function weeklySpendUsd(now = new Date()) {
  const prev = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  const per = (d) => `${d.getUTCFullYear()}.${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
  const j = await api(`/payment/usage?from=${per(prev)}&to=${per(now)}`);
  let cents = 0;
  for (const m of j.months || []) for (const it of m.items || []) cents += Number(it.cost) || 0;
  const days = (now - prev) / 86400_000;
  return Math.round((cents / 100) / days * 7 * 100) / 100;
}

/** Current balance, cached for maxAgeMs. Never throws: { creditUsd: null, error } on failure. */
async function balance({ maxAgeMs = 10 * 60_000 } = {}) {
  if (state.checkedAt && Date.now() - state.checkedAt < maxAgeMs) return state;
  if (!inflight) inflight = refresh().catch((e) => { state = { ...state, error: e.message }; return state; }).finally(() => { inflight = null; });
  return inflight;
}

const alertThreshold = () => Math.max(ALERT_USD(), 2 * (state.weeklyUsd || 0));
const bulkThreshold  = () => Math.max(BULK_MIN_USD(), 3 * (state.weeklyUsd || 0));

async function alertOnce(kind, everyMs, subject, text) {
  if (lastAlert[kind] && Date.now() - lastAlert[kind] < everyMs) return false;
  lastAlert[kind] = Date.now();
  await require("./email").sendAdminAlert(subject, text).catch((e) => console.error("[deepinfra-budget] alert failed:", e.message));
  return true;
}

function explain(s) {
  return `DeepInfra credit: $${s.creditUsd} (usual spend ~$${s.weeklyUsd ?? "?"}/week).\n` +
    `Below $${bulkThreshold()} bulk jobs (library screen, daily-word buffer, top-up) pause by themselves.\n` +
    `At $0 every new drawing is refused (moderation fails closed) and the app/website shows ready-made pictures instead.\n\n` +
    `Top up: https://deepinfra.com/dash/billing (auto top-up is off).`;
}

/** Hourly check; also called right away after a live 402. */
async function check() {
  const s = await balance({ maxAgeMs: 0 });
  if (s.creditUsd == null) {
    console.warn("[deepinfra-budget] balance unknown:", s.error);
    return s;
  }
  console.log(`[deepinfra-budget] credit $${s.creditUsd}, ~$${s.weeklyUsd}/week`);
  if (s.suspended || s.creditUsd <= 0) {
    await alertOnce("empty", 2 * HOUR, "Lalabuba: DeepInfra credit is EMPTY — drawings are refused", explain(s));
  } else if (s.creditUsd < URGENT_USD()) {
    await alertOnce("urgent", 3 * HOUR, `Lalabuba: DeepInfra credit $${s.creditUsd} — top up today`, explain(s));
  } else if (s.creditUsd < alertThreshold()) {
    await alertOnce("low", 24 * HOUR, `Lalabuba: DeepInfra credit low ($${s.creditUsd})`, explain(s));
  }
  return s;
}

/** Live traffic saw this HTTP status from DeepInfra: 402 = out of credit → check now. */
function noteHttpStatus(status) {
  if (status === 402 && !als.getStore()) {
    state.checkedAt = 0;
    check().catch(() => {});
  }
}

let timer = null;
function startMonitor() {
  if (timer || !process.env.DEEPINFRA_API_KEY) return;
  setTimeout(() => check().catch(() => {}), 60_000).unref?.();
  timer = setInterval(() => check().catch(() => {}), HOUR);
  timer.unref?.();
}

/**
 * Run a bulk job. Throws BulkPausedError when the credit is below the bulk
 * minimum or unknown. capUsd = spending cap per model for this run.
 */
async function runBulk(job, { capUsd = 1, ttlSec = 12 * 3600 } = {}, fn) {
  const s = await balance({ maxAgeMs: 60_000 });
  if (s.creditUsd == null) throw new BulkPausedError(`${job}: DeepInfra balance unknown (${s.error}) — not starting`);
  if (s.creditUsd < bulkThreshold()) throw new BulkPausedError(`${job}: DeepInfra credit $${s.creditUsd} < $${bulkThreshold()} reserved for children — paused`);
  const store = { job, capUsd, ttlSec, tokens: new Map() };
  return als.run(store, fn);
}

/** Inside runBulk: throw BulkPausedError if the credit fell below the bulk minimum. */
async function checkpoint() {
  const store = als.getStore();
  if (!store) return;
  const s = await balance({ maxAgeMs: 5 * 60_000 });
  if (s.creditUsd == null || s.creditUsd < bulkThreshold()) {
    throw new BulkPausedError(`${store.job}: DeepInfra credit ${s.creditUsd == null ? "unknown" : "$" + s.creditUsd} < $${bulkThreshold()} — paused`);
  }
}

/** The key for a call to `model`. Bulk → capped scoped token; live → account key. */
async function key(model) {
  const store = als.getStore();
  if (!store) return process.env.DEEPINFRA_API_KEY;
  if (!store.tokens.has(model)) {
    const p = api("/v1/scoped-jwt", { method: "POST",
      body: JSON.stringify({ models: [model], expires_delta: store.ttlSec, spending_limit: store.capUsd }) })
      .then((j) => { if (!j.token) throw new Error("no token in answer"); return j.token; });
    store.tokens.set(model, p);
    p.catch(() => store.tokens.delete(model));
  }
  try {
    return await store.tokens.get(model);
  } catch (e) {
    throw new BulkPausedError(`${store.job}: no capped DeepInfra token for ${model} (${e.message})`);
  }
}

const inBulk = () => !!als.getStore();
const status = () => ({ ...state, alertUsd: alertThreshold(), bulkMinUsd: bulkThreshold(), urgentUsd: URGENT_USD() });

module.exports = { key, runBulk, checkpoint, inBulk, balance, check, noteHttpStatus, startMonitor, status, BulkPausedError,
  _setState: (s) => { state = { ...state, ...s }; }, _als: als };
