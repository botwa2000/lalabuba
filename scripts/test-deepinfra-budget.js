"use strict";
// DeepInfra balance protection (lib/deepinfra-budget.js), offline: fetch + email stubbed.
const assert = require("assert");
const path = require("path");
process.env.DEEPINFRA_API_KEY = "account-key";
const root = path.join(__dirname, "..");
const mails = [];
const emailId = require.resolve(path.join(root, "lib/email.js"));
require.cache[emailId] = { id: emailId, filename: emailId, loaded: true, exports: { sendAdminAlert: async (s) => { mails.push(s); return { ok: true }; } } };

let credit = 51.55, mintFails = false;
const mints = [];
global.fetch = async (url, init = {}) => {
  const u = new URL(url);
  const auth = init.headers?.Authorization;
  const json = (status, body) => ({ ok: status < 300, status, json: async () => body });
  assert.strictEqual(auth, "Bearer account-key", "billing + minting always use the account key");
  if (u.pathname === "/payment/checklist") return json(200, { stripe_balance: -credit, suspended: false, billing_address_info: { line1: "x" } });
  if (u.pathname === "/payment/usage") return json(200, { months: [{ items: [{ cost: 259 }] }, { items: [{ cost: 154 }] }] });
  if (u.pathname === "/v1/scoped-jwt") {
    if (mintFails) return json(422, {});
    const b = JSON.parse(init.body);
    mints.push(b);
    return json(200, { token: `jwt:${b.models[0]}` });
  }
  throw new Error("unexpected " + url);
};

const b = require("../lib/deepinfra-budget");
let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; };

(async () => {
  // Live traffic: the account key.
  ok((await b.key("m1")) === "account-key", "outside a bulk job → account key");

  // Bulk: capped single-model tokens, minted once per model, never the account key.
  await b.runBulk("t", { capUsd: 0.5 }, async () => {
    ok((await b.key("m1")) === "jwt:m1", "bulk → scoped token");
    ok((await b.key("m1")) === "jwt:m1" && mints.length === 1, "minted once per model");
    ok((await b.key("m2")) === "jwt:m2" && mints.length === 2, "one token per model");
    ok(mints.every((m) => m.models.length === 1 && m.spending_limit === 0.5 && m.expires_delta > 0), "cap + single model + expiry");
    ok(b.inBulk(), "inBulk inside");
    await Promise.resolve();
    ok((await b.key("m1")) === "jwt:m1", "store survives awaits");
  });
  ok(!b.inBulk() && (await b.key("m1")) === "account-key", "store does not leak out");

  // Mint failure: paused, never a fallback to the account key.
  mintFails = true;
  await b.runBulk("t2", {}, async () => {
    await assert.rejects(b.key("m3"), (e) => e instanceof b.BulkPausedError);
    n++;
  });
  mintFails = false;

  // Weekly spend: (259+154) cents over last month + this month so far → per 7 days.
  ok(b.status().weeklyUsd > 0 && b.status().weeklyUsd < 2, `weekly spend plausible (${b.status().weeklyUsd})`);

  // Credit falls below the reserve: a running job stops at its next checkpoint, a new one doesn't start.
  await b.runBulk("t3", {}, async () => {
    credit = 12; await b.check();
    await assert.rejects(b.checkpoint(), (e) => e instanceof b.BulkPausedError);
    n++;
  });
  await assert.rejects(b.runBulk("t4", {}, async () => {}), (e) => e instanceof b.BulkPausedError && /reserved for children/.test(e.message));
  n++;
  ok(mails.length === 0, "$12: above the alert line, no email yet");

  credit = 8; await b.check();
  ok(mails.length === 1 && /low/.test(mails[0]), "below $10 → 'low' email");
  await b.check();
  ok(mails.length === 1, "no repeat within a day");
  credit = 2; await b.check();
  ok(mails.length === 2 && /top up today/.test(mails[1]), "below $3 → urgent email");
  credit = 0; await b.check();
  ok(mails.length === 3 && /EMPTY/.test(mails[2]), "empty → email");

  // Never a number from the billing address in the state.
  ok(!JSON.stringify(b.status()).includes("line1"), "no billing details kept");

  // A live 402 triggers an immediate check (no throw, async).
  b.noteHttpStatus(402);
  await new Promise((r) => setTimeout(r, 10));
  ok(b.status().creditUsd === 0, "402 → fresh check");

  console.log(`deepinfra-budget: ${n} checks passed`);
})().catch((e) => { console.error("FAIL", e.message); process.exit(1); });
