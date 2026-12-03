"use strict";
// Competing pages (search-terms work list, 2026-12-03): when several of our pages
// rank for one search term, Google splits the signals and none ranks well. Here
// one page per term is the winner and every other page in the cluster links to
// it with the exact search term as link text.
// - roket / zor araba: the topic page wins (it has every rocket / every hard car).
// - canavar kamyon / t rex / çekici: no topic page is about the term (araba and
//   dinozor are broader), so the picture page Google already ranks highest wins
//   and its sibling difficulties link to it.
// Logged in docs/GROWTH-PLAN.md §8 (before/after at the next checkpoint).

const CLUSTERS = [
  { term: "roket boyama", winner: "/boyama-sayfalari/roket/",
    member: (p) => p.startsWith("/boyama-sayfalari/roket/") },
  { term: "zor araba boyama", winner: "/boyama-sayfalari/araba/",
    member: (p) => /^\/boyama-sayfalari\/araba\/[a-z-]+-hard(-\d+)?\/$/.test(p) },
  { term: "canavar kamyon boyama", winner: "/boyama-sayfalari/araba/monster-medium/",
    member: (p) => /^\/boyama-sayfalari\/araba\/monster-(easy|hard)(-\d+)?\/$/.test(p) },
  { term: "t rex boyama", winner: "/boyama-sayfalari/dinozor/t-rex-medium/",
    member: (p) => /^\/boyama-sayfalari\/dinozor\/t-rex-(easy|medium|hard)(-\d+)?\/$/.test(p) },
  { term: "çekici boyama", winner: "/boyama-sayfalari/araba/tow-medium/",
    member: (p) => /^\/boyama-sayfalari\/araba\/tow-(easy|hard)(-\d+)?\/$/.test(p) },
];

/** Links from the picture page at `path` to its cluster winners: [{ term, href }]. */
function linksFor(path) {
  return CLUSTERS.filter((c) => c.winner !== path && c.member(path)).map((c) => ({ term: c.term, href: c.winner }));
}

module.exports = { CLUSTERS, linksFor };
