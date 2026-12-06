#!/usr/bin/env node
"use strict";
// Link-graph audit (growth plan L15): crawls a Lalabuba origin from the home page
// the way a search engine does and checks it against the sitemaps.
//
//   node scripts/link-audit.js [origin] [--max-depth=3] [--concurrency=6] [--json=out.json]
//
// Follows only <a href> links Google follows: same origin, no rel="nofollow", no
// query string, no /print or /api URLs. The sitemap index (/sitemap.xml) and every
// child sitemap are read for the list of pages that should exist.
// Reports: click depth per page (home = 0), sitemap pages the crawl never reached
// (orphans), pages deeper than --max-depth, crawled pages missing from the sitemaps,
// pages without breadcrumbs (visible nav + BreadcrumbList JSON-LD), and non-200s.
// Exit code 1 when any orphan, too-deep page, breadcrumb gap or broken link is found.
//
// Run it against a local server (prod library copied into data/), not production:
// it fetches every page once (~10k requests).

const args = process.argv.slice(2);
const opt = (name, def) => {
  const a = args.find((x) => x.startsWith(`--${name}=`));
  return a ? a.slice(name.length + 3) : def;
};
const ORIGIN = (args.find((a) => !a.startsWith("--")) || "http://127.0.0.1:3000").replace(/\/$/, "");
const MAX_DEPTH = Number(opt("max-depth", 3));
const CONCURRENCY = Number(opt("concurrency", 6));
const JSON_OUT = opt("json", null);
const SITE = "https://lalabuba.com";

const norm = (u) => {
  try {
    const url = new URL(u, ORIGIN);
    let p = decodeURI(url.pathname);
    return p;
  } catch { return null; }
};
const skip = (p) => !p || /^\/(api|css|js|img|images|fonts|icons|printables|mockups|admin)\//.test(p)
  || /\/print\/?$/.test(p) || /\.(png|jpe?g|svg|webp|ico|css|js|json|webmanifest|xml|pdf|txt)$/i.test(p);

async function get(path) {
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(ORIGIN + encodeURI(path), { redirect: "manual", headers: { "user-agent": "lalabuba-link-audit" } });
      return { status: r.status, location: r.headers.get("location"), body: r.status === 200 ? await r.text() : "" };
    } catch (e) {
      if (i === 2) return { status: 0, error: e.message, body: "" };
      await new Promise((res) => setTimeout(res, 500));
    }
  }
}

function links(html) {
  const out = [];
  for (const m of html.matchAll(/<a\b([^>]*)>/gi)) {
    const attrs = m[1];
    if (/\brel\s*=\s*["'][^"']*nofollow/i.test(attrs)) continue;
    const h = /\bhref\s*=\s*"([^"]*)"/i.exec(attrs) || /\bhref\s*=\s*'([^']*)'/i.exec(attrs);
    if (!h) continue;
    let href = h[1].replace(/&amp;/g, "&");
    if (/^(mailto:|tel:|javascript:|#)/i.test(href)) continue;
    if (href.startsWith(SITE)) href = href.slice(SITE.length) || "/";
    if (/^https?:\/\//i.test(href)) continue;
    if (href.includes("?")) continue;
    const p = norm(href.split("#")[0]);
    if (p && !skip(p)) out.push(p);
  }
  return out;
}

// Breadcrumbs = BreadcrumbList JSON-LD + a visible trail (lp-nav crumbs, or the legal pages' "Lalabuba › Page" nav).
const hasBreadcrumbs = (html) => /"BreadcrumbList"/.test(html)
  && (/class="lp-nav-crumbs"/.test(html) || /<nav class="legal-nav">[\s\S]*?class="nav-sep"[\s\S]*?<\/nav>/.test(html));
// The home page and its 12 language versions (/de/, /fr/, …) are "home": no trail expected.
const isHome = (p) => p === "/" || /^\/[a-z]{2}\/$/.test(p);

async function sitemapPages() {
  const pages = new Set();
  const files = [];
  const queue = ["/sitemap.xml"];
  while (queue.length) {
    const f = queue.shift();
    const r = await get(f);
    if (r.status !== 200) { console.error(`sitemap ${f}: HTTP ${r.status}`); continue; }
    files.push(f);
    const locs = [...r.body.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1].replace(/&amp;/g, "&"));
    if (/<sitemapindex/.test(r.body)) for (const l of locs) queue.push(norm(l.replace(SITE, "")));
    else for (const l of locs) if (!/<image:loc>/.test(l)) pages.add(norm(l.replace(SITE, "")));
  }
  return { pages, files };
}

(async () => {
  const t0 = Date.now();
  const { pages: inSitemap, files } = await sitemapPages();
  const depth = new Map([["/", 0]]);
  const inbound = new Map();
  const info = new Map();
  const broken = [];
  let frontier = ["/"];
  for (let d = 0; frontier.length; d++) {
    const next = [];
    for (let i = 0; i < frontier.length; i += CONCURRENCY) {
      await Promise.all(frontier.slice(i, i + CONCURRENCY).map(async (p) => {
        const r = await get(p);
        let body = r.body;
        let status = r.status;
        if (status >= 300 && status < 400 && r.location) {
          // Count the redirect target as one more hop.
          const to = norm(r.location.replace(SITE, ""));
          if (to && !skip(to) && !depth.has(to)) { depth.set(to, d + 1); next.push(to); }
          info.set(p, { status, redirect: to });
          return;
        }
        info.set(p, { status, crumbs: status === 200 ? hasBreadcrumbs(body) : null });
        if (status !== 200) return;
        for (const l of new Set(links(body))) {
          if (l === p) continue;
          if (!inbound.has(l)) inbound.set(l, new Set());
          inbound.get(l).add(p);
          if (!depth.has(l)) { depth.set(l, d + 1); next.push(l); }
        }
      }));
    }
    frontier = next;
  }
  for (const [p, i] of info) if (i.status !== 200 && !(i.status >= 300 && i.status < 400)) broken.push({ page: p, status: i.status, from: [...(inbound.get(p) || [])].slice(0, 3) });

  const ok = [...info].filter(([, i]) => i.status === 200).map(([p]) => p);
  const hist = {};
  for (const p of ok) hist[depth.get(p)] = (hist[depth.get(p)] || 0) + 1;
  const orphans = [...inSitemap].filter((p) => !info.has(p));
  const tooDeep = ok.filter((p) => depth.get(p) > MAX_DEPTH && inSitemap.has(p));
  const notInSitemap = ok.filter((p) => !inSitemap.has(p));
  const noCrumbs = ok.filter((p) => !isHome(p) && inSitemap.has(p) && !info.get(p).crumbs);
  const sample = (a) => a.slice(0, 15).map((x) => "    " + (typeof x === "string" ? x : JSON.stringify(x))).join("\n");

  console.log(`origin ${ORIGIN} · ${files.length} sitemap file(s), ${inSitemap.size} pages listed · crawled ${info.size} URLs (${ok.length} × 200) in ${Math.round((Date.now() - t0) / 1000)} s`);
  console.log(`click depth (200s): ${Object.entries(hist).map(([d, n]) => `${d}: ${n}`).join(" · ")}`);
  console.log(`orphans (in sitemap, never reached): ${orphans.length}\n${sample(orphans)}`);
  console.log(`deeper than ${MAX_DEPTH} clicks: ${tooDeep.length}\n${sample(tooDeep.map((p) => `${depth.get(p)} ${p}`))}`);
  console.log(`no breadcrumbs: ${noCrumbs.length}\n${sample(noCrumbs)}`);
  console.log(`broken links (non-200, non-redirect): ${broken.length}\n${sample(broken)}`);
  console.log(`crawled but not in a sitemap (info): ${notInSitemap.length}\n${sample(notInSitemap)}`);
  const weak = ok.filter((p) => inSitemap.has(p) && p !== "/" && (inbound.get(p)?.size || 0) < 2);
  console.log(`pages with < 2 linking pages (info): ${weak.length}\n${sample(weak)}`);

  if (JSON_OUT) {
    require("fs").writeFileSync(JSON_OUT, JSON.stringify({ origin: ORIGIN, hist, orphans, tooDeep, noCrumbs, broken, notInSitemap, weak,
      depth: Object.fromEntries(ok.map((p) => [p, depth.get(p)])), inbound: Object.fromEntries(ok.map((p) => [p, inbound.get(p)?.size || 0])) }, null, 1));
  }
  process.exit(orphans.length || tooDeep.length || noCrumbs.length || broken.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
