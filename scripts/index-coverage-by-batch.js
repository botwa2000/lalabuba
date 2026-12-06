#!/usr/bin/env node
"use strict";
// Search Console index coverage per page batch (growth plan L15; read at CP2b 12-13 and CP3 12-20).
// Read-only. Runs INSIDE the prod app container (needs the DB + the live picture library):
//
//   ssh root@<server> 'C=$(docker ps -q -f name=lalabuba-prod_app|head -1); docker exec -i -w /app "$C" \
//     sh -c "export DATABASE_URL=\$(cat /run/secrets/lalabuba_prod_DATABASE_URL); node - [since=YYYY-MM-DD]"' \
//     < scripts/index-coverage-by-batch.js
//
// For every sitemap URL: the latest gsc_index verdict (lib/store-import.js inspects ~500 URLs a
// night, so one full pass takes ~3 weeks). Batches: L2 batch 1 (lib/subject-topics), Christmas
// & winter (L1), the original topics, and hubs/other. Kinds: topic page vs picture page.
// "since" (optional) also counts only verdicts checked on/after that date, e.g. 2026-12-06 for
// "after L15".

const db = require("./lib/db");
const gallery = require("./lib/gallery");
const { topicPageUrl, PAGE_LANGS } = require("./lib/topic-nav");
const { TOPICS: L2 } = require("./lib/subject-topics");
const sitemap = require("./lib/sitemap");

const since = (process.argv.find((a) => a.startsWith("since=")) || "").slice(6) || null;
const ORIGIN = "https://lalabuba.com";

const batchOf = new Map(); // topic page URL prefix → batch
for (const id of gallery.TOPICS) {
  const b = L2[id] ? "L2 batch 1" : gallery.TOPIC_META[id].season === "christmas" ? "Christmas (L1)" : "original topics";
  for (const l of PAGE_LANGS) { const u = topicPageUrl(l, id); if (u) batchOf.set(ORIGIN + u, b); }
}
function classify(url) {
  if (batchOf.has(url)) return [batchOf.get(url), "topic"];
  const parent = url.replace(/[^/]+\/$/, "");
  if (batchOf.has(parent)) return [batchOf.get(parent), "picture"];
  return ["hubs + other", "page"];
}
const short = (c) => !c ? "not inspected"
  : /indexed/i.test(c) && /submitted|indexed$/i.test(c) && !/not indexed/i.test(c) ? "indexed"
  : /unknown/i.test(c) ? "unknown to Google"
  : /discovered/i.test(c) ? "discovered, not indexed"
  : /crawled/i.test(c) ? "crawled, not indexed"
  : "other: " + c;

(async () => {
  const urls = sitemap.sitemapUrls();
  const { rows } = await db.query(
    `SELECT DISTINCT ON (page) page, coverage, checked_at FROM gsc_index
      WHERE page = ANY($1) ORDER BY page, checked_at DESC`, [urls]);
  const latest = new Map(rows.map((r) => [r.page, r]));
  const table = new Map();
  for (const u of urls) {
    const [batch, kind] = classify(u);
    const r = latest.get(u);
    const fresh = r && (!since || new Date(r.checked_at) >= new Date(since));
    const key = `${batch} | ${kind}`;
    if (!table.has(key)) table.set(key, { pages: 0 });
    const t = table.get(key);
    t.pages++;
    const s = short(fresh ? r.coverage : null);
    t[s] = (t[s] || 0) + 1;
  }
  const cols = ["indexed", "discovered, not indexed", "unknown to Google", "crawled, not indexed", "not inspected"];
  console.log(`index coverage by batch · ${new Date().toISOString().slice(0, 10)}${since ? ` · verdicts checked since ${since}` : ""} · ${urls.length} sitemap URLs`);
  console.log(["batch | kind", "pages", ...cols, "indexed % of inspected", "unknown % of inspected"].join(" ; "));
  for (const [k, t] of [...table].sort()) {
    const insp = t.pages - (t["not inspected"] || 0);
    const pct = (n) => (insp ? `${Math.round((100 * (n || 0)) / insp)} %` : "—");
    console.log([k, t.pages, ...cols.map((c) => t[c] || 0), pct(t.indexed), pct(t["unknown to Google"])].join(" ; "));
    const other = Object.keys(t).filter((x) => x.startsWith("other:"));
    if (other.length) console.log("   other verdicts:", other.map((o) => `${o.slice(7)} ×${t[o]}`).join(", "));
  }
  process.exit(0);
})().catch((e) => { console.error(e.message); process.exit(1); });
