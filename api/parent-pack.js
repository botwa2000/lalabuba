"use strict";
// Weekly parent pack (growth plan R4), public routes:
//   POST /api/parent-pack/subscribe            sign-up (JSON; Turnstile, honeypot, rate limits)
//   GET|POST /parent-pack/{confirm,renew,unsubscribe}   links from the mails
//   GET  /parent-pack/privacy?l=de
//   GET  /<hub>/pack/<week>/[lalabuba-<week>.pdf]       the pack
// Returns false when the path is not ours.
const { clientIp } = require("../lib/client-ip");
const adminAuth = require("../lib/admin-auth");
const rateLimit = require("../lib/rate-limit");
const pack = require("../lib/parent-pack");
const pages = require("../lib/parent-pack-pages");
const { LANGS } = require("../lib/parent-pack-text");

const HUB_LANG = new Map(LANGS.map((l) => [pack.HUB[l], l]));

function readBody(req, max = 4096) {
  return new Promise((resolve, reject) => {
    let s = "";
    req.on("data", (c) => { s += c; if (s.length > max) { reject(new Error("too large")); req.destroy(); } });
    req.on("end", () => resolve(s));
    req.on("error", reject);
  });
}
const page = (res, status, html) => {
  res.writeHead(status, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex", "Referrer-Policy": "no-referrer" });
  res.end(html);
};
const json = (res, status, body) => { res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" }); res.end(JSON.stringify(body)); };

async function subscribe(req, res) {
  if (req.method !== "POST") return json(res, 405, { error: "method" });
  if (!pack.enabled()) return json(res, 404, { error: "off" });
  let b;
  try { b = JSON.parse((await readBody(req)) || "{}"); } catch { return json(res, 400, { error: "bad_request" }); }
  if (b.website) return json(res, 200, { ok: true }); // honeypot
  if (b.consent !== true) return json(res, 400, { error: "consent" });
  const ip = clientIp(req);
  if (!(await adminAuth.verifyTurnstile(String(b.turnstileToken || ""), ip))) return json(res, 403, { error: "bot_check" });
  try {
    const r = await pack.subscribe({ address: b.email, lang: b.lang, page: b.page, ip });
    return r === "ok" ? json(res, 200, { ok: true }) : json(res, r === "bad_email" ? 400 : r === "off" ? 404 : 429, { error: r });
  } catch (err) {
    console.error("[parent-pack] sign-up failed:", err.message); // never the address
    return json(res, 502, { error: "mail" });
  }
}

async function mailLink(req, res, kind, url) {
  if ((await rateLimit.consume("parentpack:link", clientIp(req), 60, 3_600_000)).limited) return page(res, 429, pages.donePage("gone", "en"));
  if (req.method === "POST") {
    // One-click unsubscribe (RFC 8058) posts to the link itself: token in the query.
    const t = new URLSearchParams(await readBody(req).catch(() => "")).get("t") || url.searchParams.get("t");
    const row = await pack[kind](t);
    if (!row) return page(res, 410, pages.donePage(kind === "unsubscribe" ? "unsubscribe" : "gone", pack.cleanLang(url.searchParams.get("l"))));
    return page(res, 200, pages.donePage(kind, row.lang, await pack.latestReleased()));
  }
  const t = url.searchParams.get("t"), row = await pack.subscriberFor(kind, t);
  // Already unsubscribed = already deleted: say so instead of "invalid".
  if (!row) return page(res, 410, pages.donePage(kind === "unsubscribe" ? "unsubscribe" : "gone", "en"));
  return page(res, 200, pages.actionPage(kind, row.lang, t));
}

module.exports = async function parentPackRoutes(req, res, p, url, { serveHtml }) {
  if (p === "/api/parent-pack/subscribe") { await subscribe(req, res); return true; }
  const link = /^\/parent-pack\/(confirm|renew|unsubscribe)\/?$/.exec(p);
  if (link && (req.method === "GET" || req.method === "POST")) { await mailLink(req, res, link[1], url); return true; }
  if (req.method !== "GET" && req.method !== "HEAD") return false;
  if (p === "/parent-pack/privacy") { page(res, 200, pages.privacyPage(pack.cleanLang(url.searchParams.get("l")))); return true; }

  const m = /^(\/(?:[\w-]+\/){1,2})pack\/(\d{4}-w\d{2})(?:\/(?:lalabuba-\2\.pdf)?)?$/.exec(p);
  const lang = m && HUB_LANG.get(m[1]);
  if (!lang) return false;
  const row = await pack.visibleIssue(m[2], { admin: adminAuth.isAdminRequest(req) });
  if (!row) return false; // → the site's normal 404
  res.setHeader("X-Robots-Tag", "noindex");
  if (p.endsWith(".pdf")) {
    const buf = await pages.issuePdf(lang, row);
    res.writeHead(200, { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="lalabuba-${row.week}.pdf"`,
      "Content-Length": buf.length, "Cache-Control": row.released_at ? "public, max-age=3600" : "no-store" });
    res.end(req.method === "HEAD" ? undefined : buf);
  } else serveHtml(res, pages.issuePage(lang, row));
  return true;
};
