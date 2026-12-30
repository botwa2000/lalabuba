"use strict";
// Amazon SES, Frankfurt (eu-central-1): mail for which we promise "no tracking pixel"
// (weekly parent pack, lib/parent-pack.js). Brevo adds an open pixel to every mail and
// can only switch it off on its Enterprise plan; everything else still goes through
// Brevo (lib/email.js). SES adds a pixel or rewrites links only when asked to, and we
// refuse both on every single mail as well (ConfigurationOverrides), so no setting in
// the AWS account can turn them on. Setup: docs/parent-pack-ses-setup.md.
const crypto = require("crypto");

const REGION = "eu-central-1";
const HOST = `email.${REGION}.amazonaws.com`;

const sha256 = (s) => crypto.createHash("sha256").update(s, "utf8").digest("hex");
const hmac = (key, s) => crypto.createHmac("sha256", key).update(s, "utf8").digest();
const enc = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());

/** AWS Signature Version 4: the Authorization header. `headers` must hold host and x-amz-date. */
function authorization({ method, path, query = "", headers, body = "", keyId, secret, region = REGION, service = "ses" }) {
  const names = Object.keys(headers).map((h) => h.toLowerCase()).sort();
  const value = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), String(v).trim()]));
  const signed = names.join(";"), date = value["x-amz-date"];
  const scope = `${date.slice(0, 8)}/${region}/${service}/aws4_request`;
  const canonical = [method, path, query, ...names.map((n) => `${n}:${value[n]}`), "", signed, sha256(body)].join("\n");
  const key = [region, service, "aws4_request"].reduce(hmac, hmac("AWS4" + secret, date.slice(0, 8)));
  const signature = crypto.createHmac("sha256", key).update(["AWS4-HMAC-SHA256", date, scope, sha256(canonical)].join("\n")).digest("hex");
  return `AWS4-HMAC-SHA256 Credential=${keyId}/${scope}, SignedHeaders=${signed}, Signature=${signature}`;
}

const configured = () => Boolean(process.env.SES_ACCESS_KEY_ID && process.env.SES_SECRET_ACCESS_KEY);

/** One API call. Throws with err.status and err.code when SES refuses, without them when it does not answer. */
async function call(method, path, params = {}, payload = null) {
  const query = Object.keys(params).sort().map((k) => `${enc(k)}=${enc(params[k])}`).join("&");
  const body = payload ? JSON.stringify(payload) : "";
  const headers = { host: HOST, "x-amz-date": new Date().toISOString().replace(/[-:]|\.\d{3}/g, "") };
  if (payload) headers["content-type"] = "application/json";
  const auth = authorization({ method, path, query, headers, body, keyId: process.env.SES_ACCESS_KEY_ID, secret: process.env.SES_SECRET_ACCESS_KEY });
  delete headers.host; // fetch sets it
  const res = await fetch(`https://${HOST}${path}${query ? `?${query}` : ""}`, { method, headers: { ...headers, authorization: auth }, body: body || undefined, signal: AbortSignal.timeout(15_000) });
  const text = await res.text();
  if (res.ok) return text ? JSON.parse(text) : {};
  let type = res.headers.get("x-amzn-errortype");
  if (!type) try { type = JSON.parse(text).__type; } catch { /* not JSON */ }
  const code = String(type || "Unknown").split(":")[0].split("#").pop();
  // The message of SES can name the address, so only the code goes into errors and logs.
  throw Object.assign(new Error(`SES ${res.status} ${code}`), { status: res.status, code });
}

/** Plain-text mail to one person. err.badAddress = SES will never take this address. */
async function send({ from, to, replyTo, subject, text, headers = {} }) {
  const part = (Data) => ({ Data, Charset: "UTF-8" });
  try {
    await call("POST", "/v2/email/outbound-emails", {}, {
      FromEmailAddress: from, Destination: { ToAddresses: [to] }, ReplyToAddresses: [replyTo],
      Content: { Simple: { Subject: part(subject), Body: { Text: part(text) }, Headers: Object.entries(headers).map(([Name, Value]) => ({ Name, Value })) } },
      ConfigurationOverrides: { Tracking: { OpenTrackingEnabled: "DISABLED", ClickTrackingEnabled: "DISABLED" } },
    });
  } catch (err) {
    // Everything but the address is the same for every parent, so "bad request" means the
    // address. The other 400s (sandbox, paused, domain not verified) concern the account.
    err.badAddress = err.code === "BadRequestException";
    throw err;
  }
}

/** Addresses SES no longer delivers to: hard bounces and complaints (lower case; never logged). */
async function suppressed() {
  const out = [];
  let next = null;
  do {
    const r = await call("GET", "/v2/email/suppression/addresses", { PageSize: "1000", ...(next ? { NextToken: next } : {}) });
    for (const a of r.SuppressedDestinationSummaries || []) out.push(String(a.EmailAddress).toLowerCase());
    next = r.NextToken;
  } while (next);
  return out;
}

module.exports = { configured, send, suppressed, authorization };
