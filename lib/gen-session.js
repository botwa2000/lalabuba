"use strict";
// Web drawing session for the per-session limit (G7, 2026-12-03).
// The first drawing that passes Cloudflare Turnstile gets a signed ticket back in
// the X-Gen-Session response header. The page keeps it in a JS variable only —
// no cookie, no localStorage — and sends it with its next drawings, so a reload
// starts a new session. Every drawing still needs its own Turnstile token; the
// ticket only says which session to count it against. Nothing about the session
// is stored server-side except the HMAC-hashed rate-limit counter (lib/rate-limit.js),
// which expires with its window.
const crypto = require("crypto");

const TTL_MS = 6 * 3_600_000; // a long drawing afternoon; the limit window itself is 1 h

const KEY = crypto.createHash("sha256")
  .update("lalabuba-gen-session-v1:" + (process.env.JWT_SECRET || "local-dev-only"))
  .digest();

const sign = (body) => crypto.createHmac("sha256", KEY).update(body).digest("base64url").slice(0, 32);

/** A new ticket: { id, ticket }. */
function issue(now = Date.now()) {
  const id = crypto.randomBytes(12).toString("base64url");
  const body = `${id}.${(now + TTL_MS).toString(36)}`;
  return { id, ticket: `${body}.${sign(body)}` };
}

/** The session id of a valid, unexpired ticket, or null. */
function verify(ticket, now = Date.now()) {
  const m = /^([A-Za-z0-9_-]{16})\.([0-9a-z]{1,12})\.([A-Za-z0-9_-]{32})$/.exec(String(ticket || ""));
  if (!m) return null;
  const body = `${m[1]}.${m[2]}`;
  const want = Buffer.from(sign(body)), got = Buffer.from(m[3]);
  if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) return null;
  if (parseInt(m[2], 36) < now) return null;
  return m[1];
}

module.exports = { issue, verify, TTL_MS };
