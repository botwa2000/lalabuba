"use strict";
// /api/admin/parent-pack — controls of the weekly parent pack (growth plan R4).
// Auth: admin session cookie or X-Admin-Key, as api/admin/library-review.js.
// GET  → numbers (lib/parent-pack.js stats; never an address)
// POST { action: "enable" | "disable" }          the flag
//      { action: "takeout", week, url }           drop a picture from a pack not out yet
//      { action: "testmails", lang }              the three mails to the team inbox
//      { action: "mailchecked", ok: true|false }  "test mail arrived without a tracking pixel"
const adminAuth = require("../../lib/admin-auth");
const pack = require("../../lib/parent-pack");

function send(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  res.end(JSON.stringify(body));
}

module.exports = async function adminParentPack(req, res) {
  if (!adminAuth.isAdminRequest(req)) return send(res, 401, { error: "Unauthorized" });
  try {
    if (req.method === "GET") return send(res, 200, await pack.stats());
    if (req.method !== "POST") return send(res, 405, { error: "Method not allowed" });
    const origin = req.headers.origin;
    if (!adminAuth.hasAdminKey(req) && origin && !/^https:\/\/(www\.|dev\.)?lalabuba\.com$|^http:\/\/localhost(:\d+)?$/.test(origin)) return send(res, 403, { error: "Bad origin" });
    let raw = "";
    for await (const c of req) { raw += c; if (raw.length > 4096) return send(res, 400, { error: "body too large" }); }
    let b;
    try { b = JSON.parse(raw || "{}"); } catch { return send(res, 400, { error: "Invalid JSON" }); }
    if (b.action === "enable" || b.action === "disable") {
      const r = await pack.setEnabled(b.action === "enable");
      console.warn(`[admin/parent-pack] ${b.action}: ${r.ok ? "done" : r.error}`);
      return send(res, r.ok ? 200 : 409, r);
    }
    if (b.action === "takeout") {
      const row = await pack.takeOut(String(b.week || ""), String(b.url || ""));
      return row ? send(res, 200, { ok: true }) : send(res, 404, { error: "Not in a pack that can still change." });
    }
    if (b.action === "testmails") {
      if (!pack.mailReady()) return send(res, 409, { error: "mail_not_set_up" });
      await pack.sendTestMails(b.lang);
      return send(res, 200, { ok: true });
    }
    if (b.action === "mailchecked") { const r = await pack.setMailChecked(b.ok === true); return send(res, r.ok ? 200 : 409, r); }
    return send(res, 400, { error: "Unknown action" });
  } catch (err) {
    console.error("[admin/parent-pack]", err.message);
    return send(res, 500, { error: "Internal server error" });
  }
};
