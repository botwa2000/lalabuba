"use strict";
// /api/admin/library-review — the person-in-the-loop step for the public picture
// library (owner rule 2026-12-12). lib/gallery.js stores every new library or
// daily picture as `review: "pending"` in a private folder; nothing is served to
// children or crawlers until someone looks at it here (/admin/stats → Safety).
// Auth: admin session cookie or X-Admin-Key, as api/admin/content-reports.js.
//
// GET                 → { pending: [{ url, kind, topic, difficulty, subject, date }] }
// GET ?preview=<url>  → the pending picture itself (image/*, no-store)
// POST { url, verdict: "approve" | "reject" }
//        approve → file moves to the public folder, entry goes live
//        reject  → entry removed, file kept privately in data/reports/quarantine

const fs        = require("fs");
const gallery   = require("../../lib/gallery");
const adminAuth = require("../../lib/admin-auth");

function send(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  res.end(JSON.stringify(body));
}

async function readBody(req) {
  let raw = "";
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 4_096) throw new Error("body too large");
  }
  return JSON.parse(raw || "{}");
}

module.exports = async function adminLibraryReviewHandler(req, res) {
  if (!adminAuth.isAdminRequest(req)) return send(res, 401, { error: "Unauthorized" });
  const url = new URL(req.url, "http://localhost");

  try {
    if (req.method === "GET") {
      const preview = url.searchParams.get("preview");
      if (preview) {
        const abs = gallery.pendingPath(preview);
        if (!abs) return send(res, 404, { error: "Not a pending picture." });
        res.writeHead(200, { "Content-Type": /\.jpe?g$/i.test(abs) ? "image/jpeg" : "image/png", "Cache-Control": "no-store" });
        return res.end(fs.readFileSync(abs));
      }
      return send(res, 200, { pending: gallery.listPending() });
    }

    if (req.method === "POST") {
      // Cookie-authenticated POSTs must come from our own page, as in api/admin/stats.js.
      const origin = req.headers.origin;
      if (!adminAuth.hasAdminKey(req) && origin && !/^https:\/\/(www\.|dev\.)?lalabuba\.com$|^http:\/\/localhost(:\d+)?$/.test(origin)) {
        return send(res, 403, { error: "Bad origin" });
      }
      let body;
      try { body = await readBody(req); } catch (e) { return send(res, 400, { error: e.message }); }
      if (typeof body.url !== "string") return send(res, 400, { error: "url required." });
      if (body.verdict !== "approve" && body.verdict !== "reject") {
        return send(res, 400, { error: 'verdict must be "approve" or "reject".' });
      }
      const ok = body.verdict === "approve" ? gallery.approvePending(body.url) : gallery.rejectPending(body.url);
      if (!ok) return send(res, 404, { error: "Not a pending picture." });
      console.warn(`[admin/library-review] ${body.verdict} ${body.url}`);
      return send(res, 200, { ok: true, pending: gallery.listPending().length });
    }

    return send(res, 405, { error: "Method not allowed" });
  } catch (err) {
    console.error("[admin/library-review]", err.message);
    return send(res, 500, { error: "Internal server error" });
  }
};
