"use strict";
// Search terms on /admin/stats: which Google searches show our pages, and the SEO
// work list built from them (migration 021). Read-only Search Console data.
//
//   importQueries()   nightly (store-import source "search_terms"): Search Analytics
//                     with dimensions date + query + page + country, separately for
//                     web and image search; 90 days on the first run, then the last
//                     10 days (Google keeps revising the most recent ones).
//   buildWorklist()   right after the import, from the last 28 days:
//     almost     position 4–20 with ≥20 impressions          → strengthen that page
//     noclick    position ≤5, CTR <2 % (≥20 impressions)     → rewrite title/snippet
//     competing  2+ of our pages rank for the term            → decide on one
//     missing    only a hub or an unrelated page ranks        → candidate for a new page
//   termsPanel(w)     top terms of a dashboard period vs the previous one + the list.
//
// Google leaves out rare ("anonymized") queries, so terms never add up to the
// page totals in gsc_pages; the panel says how much of the total they cover.

const { targetFor } = require("./seo-clusters");
const db = require("./db");

const TYPES = ["web", "image"];
const BACKFILL_DAYS = 90;
const REFRESH_DAYS = 10;
const KEEP_DAYS = 480;
const WORK_DAYS = 28;
const WORK_MAX = 200;
const MIN_IMPR = 20;          // almost + noclick: below this a CTR / position says nothing
const MIN_PAGE_IMPR = 5;      // competing: a page counts as ranking for the term from here
const MIN_MISSING_IMPR = 10;  // missing: the term must show up at least this often
const SITE = "https://lalabuba.com";

const isoDay = (d) => d.toISOString().slice(0, 10);
const daysAgo = (n) => isoDay(new Date(Date.now() - n * 86_400_000));
const int = (x) => Number(x) || 0;

// ── import ────────────────────────────────────────────────────────────────────
async function insertRows(type, rows) {
  for (let i = 0; i < rows.length; i += 2000) {
    const part = rows.slice(i, i + 2000);
    const col = (k) => part.map((r) => r[k]);
    await db.query(
      `INSERT INTO gsc_queries (day, search_type, query, page, country, clicks, impressions, position_sum)
       SELECT d::date, $1, q, p, c, cl, im, ps
         FROM unnest($2::text[], $3::text[], $4::text[], $5::text[], $6::int[], $7::int[], $8::numeric[]) AS t(d, q, p, c, cl, im, ps)
       ON CONFLICT (day, search_type, query, page, country) DO UPDATE
         SET clicks = EXCLUDED.clicks, impressions = EXCLUDED.impressions, position_sum = EXCLUDED.position_sum`,
      [type, col("day"), col("query"), col("page"), col("country"), col("clicks"), col("impressions"), col("pos")]);
  }
}

/** Pull query rows for both search types. `fetchJson(url, opts)` → { status, body, text }. */
async function importQueries({ site, auth, fetchJson }) {
  const done = [];
  for (const type of TYPES) {
    const { rows: [m] } = await db.query("SELECT MAX(day)::text AS last, MIN(day)::text AS first FROM gsc_queries WHERE search_type = $1", [type]);
    const fresh = m.first && m.first <= daysAgo(BACKFILL_DAYS - 5);
    // After a gap (importer down) start 3 days before the last imported day.
    let start = fresh ? daysAgo(REFRESH_DAYS) : daysAgo(BACKFILL_DAYS);
    if (fresh && m.last) {
      const resume = isoDay(new Date(Date.parse(m.last + "T00:00:00Z") - 3 * 86_400_000));
      if (resume < start) start = resume < daysAgo(BACKFILL_DAYS) ? daysAgo(BACKFILL_DAYS) : resume;
    }
    const end = daysAgo(0);
    const rows = [];
    for (let startRow = 0; ; startRow += 25_000) {
      const r = await fetchJson(`https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(site)}/searchAnalytics/query`, {
        method: "POST", headers: auth,
        body: JSON.stringify({ startDate: start, endDate: end, type, dataState: "all",
          dimensions: ["date", "query", "page", "country"], rowLimit: 25_000, startRow }),
      });
      if (r.status !== 200) throw new Error(`Search Analytics (${type} queries): HTTP ${r.status} ${String(r.text).slice(0, 200)}`);
      const list = r.body?.rows || [];
      for (const x of list) {
        rows.push({ day: x.keys[0], query: String(x.keys[1]).slice(0, 300), page: String(x.keys[2]).slice(0, 500),
          country: String(x.keys[3] || "zzz").slice(0, 8), clicks: Math.round(x.clicks), impressions: Math.round(x.impressions),
          pos: x.position * x.impressions });
      }
      if (list.length < 25_000) break;
    }
    // Replace the refreshed window: a row Google no longer reports must not linger.
    await db.query("DELETE FROM gsc_queries WHERE search_type = $1 AND day >= $2::date", [type, start]);
    await insertRows(type, rows);
    done.push(`${type} ${rows.length} rows since ${start}`);
  }
  await db.query("DELETE FROM gsc_queries WHERE day < CURRENT_DATE - $1::int", [KEEP_DAYS]);
  return done.join(", ");
}

// ── page vocabulary: what a page is about ─────────────────────────────────────
const fold = (s) => String(s || "").toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/ı/g, "i");
const tokens = (s) => fold(s).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const CJK = /[぀-ヿ㐀-鿿]/;

// Generic words of coloring-page searches in our 12 languages: a term made only
// of these ("ausmalbilder kostenlos") belongs on a hub, not on a missing page.
const GENERIC = new Set(tokens(`
  coloring colouring color colour colors pages page sheet sheets printable print printables free kids kid children
  child for the and of to a an with easy hard simple cute online pdf drawing drawings draw book adults adult
  lalabuba ai generator app hard easy difficult medium simple
  zor kolay moeilijk makkelijk difficile dificil dificiles facil dificeis dificil trudne latwe schwierig leicht
  dibujar desenhar disegnare zeichnen tekenen rysowanie rysunki rysunek cizim ciz dessiner
  сложные сложная легкая рисунки рисовать
  ausmalbild ausmalbilder ausmalen malen malvorlage malvorlagen kinder kind kostenlos zum fur und einfach schwer
  ausdrucken drucken bilder bild vorlage vorlagen
  kleurplaat kleurplaten kleuren kleurprent printen gratis voor en makkelijk
  kolorowanka kolorowanki do druku dla dzieci darmowe malowanka malowanki
  boyama boyamasi sayfasi sayfalari cocuk cocuklar icin resim resimleri resmi kolay
  coloriage coloriages dessin dessins colorier enfant enfants imprimer gratuit gratuits a de la le les des pour facile
  dibujos dibujo colorear pintar ninos nino para imprimir de la el los las gratis facil
  desenhos desenho colorir pintar criancas crianca para imprimir gratis de do da facil
  disegni disegno colorare bambini da stampare gratis facili facile per il la
  раскраска раскраски раскрасить для детей распечатать бесплатно легкие простые
  रंग भरने चित्र बच्चों के लिए
`));
const GENERIC_CJK = ["涂色", "着色", "填色", "图片", "图画", "儿童", "简单", "打印", "免费", "卡通"];

/** Words that say what the term is about (generic coloring words removed). */
function topicWords(query) {
  let q = fold(query);
  for (const g of GENERIC_CJK) q = q.split(g).join(" ");
  return tokens(q).filter((t) => !GENERIC.has(t) && !/^\d+$/.test(t) && (t.length >= 3 || CJK.test(t)));
}

let pageIndex = null;
/** { topics: [{ prefix, words }] longest prefix first, pictures: Map(path → words) } from the live library. */
function topicPrefixes() {
  if (pageIndex) return pageIndex;
  const topics = [], pictures = new Map();
  const wordsOf = (names) => names.flatMap((n) => [fold(n), ...tokens(n)]).filter((w) => w.length >= 3 || CJK.test(w));
  try {
    const nav = require("./topic-nav");
    const gallery = require("./gallery");
    const langs = ["en", "de", ...Object.keys(require("./coloring-i18n").LANGS)];
    for (const id of gallery.TOPICS) {
      const all = gallery.getAllForTopic(id);
      const entries = ["easy", "medium", "hard"].flatMap((d) => all[d] || []).filter((e) => e.slug);
      for (const lang of langs) {
        const url = nav.topicPageUrl(lang, id);
        if (!url) continue;
        const words = wordsOf([nav.topicDisplayName(lang, id), nav.topicDisplayName("en", id), id, url.split("/").filter(Boolean).pop()]);
        topics.push({ prefix: url, words });
        for (const e of entries) {
          let label = "";
          try { label = gallery.subjectLabel(lang, e.subject || id) || ""; } catch { /* no label */ }
          pictures.set(`${url}${e.slug}/`, [...words, ...wordsOf([label, e.subject || ""]),
            ...tokens(e.slug).filter((t) => t.length >= 3 && !/^(easy|medium|hard|extreme)$/.test(t))]);
        }
      }
    }
  } catch { /* library not loaded (tests) */ }
  pageIndex = { topics: topics.sort((a, b) => b.prefix.length - a.prefix.length), pictures };
  return pageIndex;
}

/** { kind: "topic" | "picture" | "hub", words } for one of our URLs. */
function describePage(url, index = topicPrefixes()) {
  let path;
  try { path = new URL(url).pathname; } catch { return { kind: "hub", words: [] }; }
  if (!path.endsWith("/")) path += "/";
  const pic = index.pictures.get(path);
  if (pic) return { kind: "picture", words: pic };
  const p = index.topics.find((x) => path.startsWith(x.prefix));
  if (!p) return { kind: "hub", words: [] };
  const rest = path.slice(p.prefix.length).replace(/\/+$/, "");
  if (!rest) return { kind: "topic", words: p.words };
  return { kind: "picture", words: [...p.words, ...tokens(rest).filter((t) => t.length >= 3 && !/^(easy|medium|hard|extreme)$/.test(t))] };
}

/** Does the page's vocabulary cover a word of the term? Handles inflection by prefix. */
function pageMatches(words, qWords, query) {
  const fq = fold(query).replace(/\s+/g, "");
  for (const w of words) {
    if ((w.length >= 4 || CJK.test(w)) && fq.includes(w.replace(/\s+/g, ""))) return true;
    for (const q of qWords) {
      const [a, b] = q.length <= w.length ? [q, w] : [w, q];
      if (a.length >= 4 ? b.startsWith(a.slice(0, Math.max(4, a.length - 2))) : (a === b || b === a + "s" || b === a + "es")) return true;
    }
  }
  return false;
}

// ── work list ─────────────────────────────────────────────────────────────────
const KIND_ORDER = { competing: 0, missing: 1, noclick: 2, almost: 3 };

/** Pure: rows [{search_type, query, page, clicks, impressions, pos}] (pos = position_sum) → ranked list. */
function worklistFrom(rows, prefixes = topicPrefixes()) {
  const terms = new Map();
  for (const r of rows) {
    const key = r.search_type + "\u0000" + r.query;
    const t = terms.get(key) || { search_type: r.search_type, query: r.query, clicks: 0, impressions: 0, pos: 0, pages: [] };
    const imp = int(r.impressions);
    t.clicks += int(r.clicks); t.impressions += imp; t.pos += Number(r.pos) || 0;
    t.pages.push({ page: r.page, clicks: int(r.clicks), impressions: imp, position: imp ? (Number(r.pos) || 0) / imp : null });
    terms.set(key, t);
  }
  const out = [];
  const item = (t, kind, p, pages) => out.push({
    search_type: t.search_type, kind, query: t.query, page: p.page, pages: pages || null,
    clicks: p.clicks, impressions: p.impressions, position: p.position,
  });
  for (const t of terms.values()) {
    t.pages.sort((a, b) => b.impressions - a.impressions || b.clicks - a.clicks);
    const position = t.impressions ? t.pos / t.impressions : null;
    for (const p of t.pages) {
      if (p.impressions < MIN_IMPR || p.position == null) continue;
      const ctr = p.clicks / p.impressions;
      if (p.position <= 5 && ctr < 0.02) item(t, "noclick", p);
      else if (p.position >= 4 && p.position <= 20) item(t, "almost", p);
    }
    const ranking = t.pages.filter((p) => p.impressions >= MIN_PAGE_IMPR);
    // Image search shows many of our pictures for one term by design: web only.
    if (t.search_type === "web" && ranking.length >= 2) {
      item(t, "competing", { page: ranking[0].page, clicks: t.clicks, impressions: t.impressions, position }, ranking.slice(0, 6));
    }
    const qWords = topicWords(t.query);
    if (t.impressions >= MIN_MISSING_IMPR && qWords.length) {
      const specific = t.pages.some((p) => {
        const d = describePage(p.page, prefixes);
        return d.kind !== "hub" && pageMatches(d.words, qWords, t.query);
      });
      if (!specific) item(t, "missing", { page: t.pages[0].page, clicks: t.clicks, impressions: t.impressions, position }, t.pages.slice(0, 4));
    }
  }
  // Web and image search alternate (each by impressions): image impressions are
  // ~6× web ones and would otherwise fill the top 10 on their own.
  const by = (type) => out.filter((x) => x.search_type === type)
    .sort((a, b) => b.impressions - a.impressions || KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.query.localeCompare(b.query));
  const web = by("web"), image = by("image"), list = [];
  for (let i = 0; list.length < WORK_MAX && (i < web.length || i < image.length); i++) {
    if (i < web.length) list.push(web[i]);
    if (i < image.length && list.length < WORK_MAX) list.push(image[i]);
  }
  return list.map((x, i) => ({ rank: i + 1, ...x }));
}

async function buildWorklist() {
  pageIndex = null; // the library grows nightly: describe pages from today's gallery
  const { rows } = await db.query(
    `SELECT search_type, query, page, SUM(clicks) AS clicks, SUM(impressions) AS impressions, SUM(position_sum) AS pos
       FROM gsc_queries WHERE day > CURRENT_DATE - $1::int GROUP BY 1, 2, 3`, [WORK_DAYS]);
  const list = worklistFrom(rows);
  await db.query("DELETE FROM gsc_worklist");
  for (const x of list) {
    await db.query(
      `INSERT INTO gsc_worklist (rank, search_type, kind, query, page, pages, clicks, impressions, position)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [x.rank, x.search_type, x.kind, x.query, x.page, x.pages ? JSON.stringify(x.pages) : null, x.clicks, x.impressions, x.position]);
  }
  const n = (k) => list.filter((x) => x.kind === k).length;
  return `work list ${list.length} (almost ${n("almost")}, no clicks ${n("noclick")}, competing ${n("competing")}, missing ${n("missing")})`;
}

// ── dashboard ─────────────────────────────────────────────────────────────────
const TOP = 50;

async function termsPanel(w) {
  const day = (d) => isoDay(d);
  const [cur, prev, cover, work, last] = await Promise.all([
    db.query(`SELECT search_type, query, page, SUM(clicks) AS clicks, SUM(impressions) AS impressions, SUM(position_sum) AS pos
                FROM gsc_queries WHERE day >= $1::date AND day < $2::date GROUP BY 1, 2, 3`, [day(w.from), day(w.to)]),
    db.query(`SELECT search_type, query, SUM(clicks) AS clicks, SUM(impressions) AS impressions, SUM(position_sum) AS pos
                FROM gsc_queries WHERE day >= $1::date AND day < $2::date GROUP BY 1, 2`, [day(w.prevFrom), day(w.prevTo)]),
    db.query(`SELECT (SELECT COALESCE(SUM(impressions), 0) FROM gsc_queries WHERE search_type = 'web' AND day >= $1::date AND day < $2::date) AS terms,
                     (SELECT COALESCE(SUM(impressions), 0) FROM gsc_pages WHERE day >= $1::date AND day < $2::date) AS pages`, [day(w.from), day(w.to)]),
    db.query(`SELECT rank, built_at, search_type, kind, query, page, pages, clicks, impressions, position FROM gsc_worklist ORDER BY rank`),
    db.query(`SELECT search_type, MAX(day)::text AS last FROM gsc_queries GROUP BY 1`),
  ]);
  const cc = await db.query(
    `SELECT DISTINCT ON (search_type, query) search_type, query, country FROM (
       SELECT search_type, query, country, SUM(impressions) AS i FROM gsc_queries
        WHERE day >= $1::date AND day < $2::date GROUP BY 1, 2, 3) x
      ORDER BY search_type, query, i DESC`, [day(w.from), day(w.to)]);
  const country = new Map(cc.rows.map((r) => [r.search_type + "\u0000" + r.query, r.country]));
  const before = new Map(prev.rows.map((r) => [r.search_type + "\u0000" + r.query, r]));
  const terms = new Map();
  for (const r of cur.rows) {
    const key = r.search_type + "\u0000" + r.query;
    const t = terms.get(key) || { type: r.search_type, query: r.query, clicks: 0, impressions: 0, pos: 0, top: null };
    const imp = int(r.impressions);
    t.clicks += int(r.clicks); t.impressions += imp; t.pos += Number(r.pos) || 0;
    if (!t.top || imp > t.top.impressions) t.top = { page: r.page, impressions: imp };
    terms.set(key, t);
  }
  const shape = (t) => {
    const p = before.get(t.type + "\u0000" + t.query);
    const pImp = p ? int(p.impressions) : 0;
    return {
      query: t.query, clicks: t.clicks, impressions: t.impressions,
      ctr: t.impressions ? t.clicks / t.impressions : null, position: t.impressions ? t.pos / t.impressions : null,
      page: t.top && t.top.page, country: country.get(t.type + "\u0000" + t.query) || null,
      prev: p ? { clicks: int(p.clicks), impressions: pImp, position: pImp ? Number(p.pos) / pImp : null } : null,
    };
  };
  const top = {};
  for (const type of TYPES) {
    top[type] = [...terms.values()].filter((t) => t.type === type)
      .sort((a, b) => b.impressions - a.impressions || b.clicks - a.clicks).slice(0, TOP).map(shape);
  }
  return {
    top,
    lastDay: Object.fromEntries(last.rows.map((r) => [r.search_type, r.last])),
    coverage: { termImpressions: int(cover.rows[0].terms), pageImpressions: int(cover.rows[0].pages) },
    worklist: {
      builtAt: work.rows[0] ? work.rows[0].built_at : null, days: WORK_DAYS,
      items: work.rows.map((r) => ({ rank: r.rank, type: r.search_type, kind: r.kind, query: r.query, page: r.page,
        // Already decided (lib/seo-clusters.js); the entry stays until the last 28 days show one page.
        target: r.kind === "competing" ? targetFor(r.query) : null,
        pages: r.pages, clicks: r.clicks, impressions: r.impressions, position: r.position == null ? null : Number(r.position) })),
    },
  };
}

module.exports = { importQueries, buildWorklist, termsPanel, worklistFrom, describePage, topicWords, pageMatches, SITE,
  _rules: { MIN_IMPR, MIN_PAGE_IMPR, MIN_MISSING_IMPR, WORK_DAYS } };
