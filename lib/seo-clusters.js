"use strict";
// Competing pages (search-terms work list): when several of our pages rank for one
// search term, Google splits the signals and none ranks well. Every term here has ONE
// target page. The other pages of the cluster link to it with the exact term as link
// text, the topic page links down to targets that are picture pages, and the titles in
// lib/title-overrides.js give the term to the target only.
//
// How a target is chosen:
//  - a term about the whole topic ("noel baba boyama") → the topic page;
//  - a term about one subject ("yarış arabası boyama") → the picture page Google ranks best.
// Not done on purpose: rel=canonical from one picture page to another. The pictures
// differ, so Google may ignore it, and where it is followed the picture leaves Google
// Images, which shows us ~5× more often than web search.
//
// History: 2026-12-03 first 5 terms (links only moved nothing; links + new titles moved
// "zor araba boyama" 4.5 → 3.6). 2026-12-24 all 37 competing terms of the work list.
// Before/after: docs/GROWTH-PLAN.md §8.

const TR = "/boyama-sayfalari/", IT = "/disegni-da-colorare/", NL = "/kleurplaten/";
/** Every page below a topic page, plus listed extra pages (e.g. the topic's PDF pack). */
const under = (base, ...extra) => (p) => p.startsWith(base) || extra.includes(p);
/** Picture pages of one topic whose slug matches. */
const pics = (base, re) => (p) => p.startsWith(base) && re.test(p.slice(base.length).replace(/\/$/, ""));

// terms[0] is the link text; the other terms are the same search in other words.
const CLUSTERS = [
  // ── Turkish: the topic page is the target ──
  { terms: ["zor araba boyama", "araba boyama zor"], winner: `${TR}araba/`, member: pics(`${TR}araba/`, /-hard(-\d+)?$/) },
  { terms: ["ejderha boyama"], winner: `${TR}ejderha/`, member: under(`${TR}ejderha/`, `${TR}ejderha-boyama-pdf/`) },
  { terms: ["roket boyama", "roket boyama sayfası"], winner: `${TR}roket/`, member: under(`${TR}roket/`, `${TR}roket-boyama-pdf/`) },
  { terms: ["noel baba boyama", "noel baba boyama sayfası", "noel baba boyama pdf", "yılbaşı noel baba boyama"], winner: `${TR}noel-baba/`, member: under(`${TR}noel-baba/`) },
  { terms: ["yılbaşı ağacı boyama", "yılbaşı ağacı boyama pdf", "yılbaşı ağacı boyama sayfası"], winner: `${TR}yilbasi-agaci/`, member: under(`${TR}yilbasi-agaci/`) },
  { terms: ["yılbaşı boyama", "yılbaşı boyama pdf"], winner: `${TR}yilbasi/`, member: under(`${TR}yilbasi/`, `${TR}yilbasi-boyama-kitabi-pdf/`) },
  { terms: ["kardan adam boyama", "kardan adam boyama pdf"], winner: `${TR}kardan-adam/`, member: under(`${TR}kardan-adam/`, `${TR}kardan-adam-boyama-pdf/`) },
  { terms: ["şato boyama"], winner: `${TR}sato/`, member: under(`${TR}sato/`) },
  { terms: ["melek boyama"], winner: `${TR}melek/`, member: under(`${TR}melek/`) },
  { terms: ["itfaiye boyama"], winner: `${TR}itfaiye/`, member: under(`${TR}itfaiye/`) },
  { terms: ["kurabiye adam boyama"], winner: `${TR}zencefilli-kurabiye/`, member: under(`${TR}zencefilli-kurabiye/`) },
  { terms: ["tek boynuzlu at boyama"], winner: `${TR}unicorn/`, member: under(`${TR}unicorn/`) },
  // ── Turkish: one subject, the picture page is the target ──
  { terms: ["yarış arabası boyama"], winner: `${TR}araba/sporty-hard/`, member: pics(`${TR}araba/`, /^sporty-/) },
  { terms: ["canavar kamyon boyama", "canavar araba boyama"], winner: `${TR}araba/monster-medium/`, member: pics(`${TR}araba/`, /^monster-/) },
  { terms: ["çekici boyama"], winner: `${TR}araba/tow-medium/`, member: pics(`${TR}araba/`, /^tow-/) },
  { terms: ["arazi arabası boyama", "dağ arabası boyama"], winner: `${TR}araba/off-road-easy/`, member: pics(`${TR}araba/`, /^off-road-/) },
  { terms: ["üstü açık araba boyama"], winner: `${TR}araba/convertible-hard/`, member: pics(`${TR}araba/`, /^convertible-/) },
  // Was t-rex-medium until 12-24: Google never took it up and now ranks the easy one.
  { terms: ["t rex boyama"], winner: `${TR}dinozor/t-rex-easy/`, member: pics(`${TR}dinozor/`, /^t-rex-/) },
  { terms: ["yılbaşı çorabı boyama"], winner: `${TR}yilbasi/christmas-easy-3/`, member: pics(`${TR}yilbasi/`, /^christmas-(medium-2|hard-4)$/) },
  { terms: ["yılbaşı boyama zor"], winner: `${TR}yilbasi/christmas-hard-2/`,
    member: (p) => pics(`${TR}yilbasi/`, /-hard(-\d+)?$/)(p) || pics(`${TR}yilbasi-agaci/`, /-hard(-\d+)?$/)(p) },
  { terms: ["prenses şato boyama"], winner: `${TR}sato/princess-hard/`, member: pics(`${TR}prenses/`, /^princess-(easy-[89]|medium-9|hard-[28])$/) },
  // ── Italian ──
  { terms: ["pan di zenzero da colorare", "pan di zenzero da colorare e stampare"], winner: `${IT}pan-di-zenzero/`, member: under(`${IT}pan-di-zenzero/`) },
  { terms: ["macchinina disegno"], winner: `${IT}auto/tow-easy/`, member: pics(`${IT}auto/`, /^tow-/) },
  { terms: ["renna disegno difficile"], winner: `${IT}renna/reindeer-hard/`, member: pics(`${IT}renna/`, /-hard(-\d+)?$/) },
  // ── Dutch ──
  { terms: ["peperkoek kleurplaat"], winner: `${NL}peperkoek/`, member: under(`${NL}peperkoek/`) },
  { terms: ["kleurplaat draak moeilijk"], winner: `${NL}draak/dragon-hard/`, member: pics(`${NL}draak/`, /-hard(-\d+)?$/) },
  { terms: ["kleurplaat jeep"], winner: `${NL}auto/off-road-easy/`, member: pics(`${NL}auto/`, /^off-road-/) },
];

const parentOf = (p) => p.replace(/[^/]+\/$/, "");
const targets = new Map(CLUSTERS.flatMap((c) => c.terms.map((t) => [t, c.winner])));

/** Links from the page at `path` (picture or PDF pack page) to its cluster targets: [{ term, href }]. */
function linksFor(path) {
  return CLUSTERS.filter((c) => c.winner !== path && c.member(path)).map((c) => ({ term: c.terms[0], href: c.winner }));
}

/** Links from a topic page down to its own picture pages that are a term's target: [{ term, href }]. */
function linksFromTopic(topicPath) {
  return CLUSTERS.filter((c) => c.winner !== topicPath && parentOf(c.winner) === topicPath).map((c) => ({ term: c.terms[0], href: c.winner }));
}

/** The page chosen for a search term, or null when nobody has decided yet. */
const targetFor = (term) => targets.get(String(term || "").trim().toLowerCase()) || null;

/** The term a picture page is the target of, capitalised, or null. Topic pages have their own headings. */
function ownTerm(path) {
  const c = CLUSTERS.find((x) => x.winner === path);
  return c ? cap(c.terms[0], c.winner.startsWith(TR) ? "tr" : undefined) : null;
}

// Title of a page that is NOT the target: what the picture shows, without the term as a phrase.
const PLAIN = {
  tr: ["Ücretsiz Yazdır, Online Boya", "Ücretsiz Yazdır", "Ücretsiz"],
  it: ["Gratis da Stampare e Online", "Gratis"],
  nl: ["Gratis Printen of Online Kleuren", "Gratis"],
};
function plainTitle(lang, subject, diff) {
  for (const s of PLAIN[lang] || []) {
    const t = `${subject} (${diff}) — ${s}`;
    if ([...t].length <= 60) return t;
  }
  return PLAIN[lang] ? `${subject} (${diff})` : null;
}

const cap = (s, lang) => s.charAt(0).toLocaleUpperCase(lang) + s.slice(1);
const escHtml = (s) => String(s).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
/** One paragraph of links, or "". */
function linksHtml(links, lang) {
  if (!links.length) return "";
  return `<p class="lp-image-desc lp-cluster-links">${links.map((l) => `<a href="${l.href}">${escHtml(cap(l.term, lang))}</a> →`).join(" · ")}</p>`;
}

module.exports = { TERMS: [...targets.keys()], CLUSTERS, linksFor, linksFromTopic, targetFor, ownTerm, plainTitle, linksHtml };
