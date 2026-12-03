"use strict";
// Ready-made library pictures that fit what a child asked for (G7, 2026-12-03).
// Offered instead of a dead end when drawing is paused (rate limit) or the same
// words were re-drawn too often (reroll cap). Matches the child's own words in
// their language against picture subjects (English + the localized label) and
// topic names, so no translation call is needed. Pictures are already reviewed
// library pictures (data/gallery.json), never generated ones.
const gallery = require("./gallery");

function nav() { return require("./topic-nav"); }

// Folding for comparison: lower case, no accents (ı→i, ł→l), letters/digits only.
function fold(s) {
  return String(s || "").toLowerCase()
    .replace(/ı/g, "i").replace(/ł/g, "l").replace(/ß/g, "ss")
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}
// Words worth matching (≥3 letters; CJK keeps single characters as one word).
const words = (s) => fold(s).split(" ").filter((w) => w.length >= 3 || /[㐀-鿿]/.test(w));
const STOP = new Set(["the", "and", "with", "for", "von", "und", "mit", "der", "die", "das", "una", "uno", "con", "del", "les", "des", "une", "avec", "para", "com", "dla", "bir", "ile", "het", "een", "met", "che"]);

// Word w matches a candidate word c when one is a prefix of the other (gatos/gato,
// Katzen/Katze) and the shared part has ≥4 letters, or they are equal.
function wordHit(w, c) {
  if (w === c) return true;
  const n = Math.min(w.length, c.length);
  return n >= 4 && (w.startsWith(c) || c.startsWith(w));
}

function candidates(lang) {
  const out = [];
  for (const topic of gallery.TOPICS) {
    const all = gallery.getAllForTopic(topic);
    const topicWords = [...words(topic), ...words(nav().topicDisplayName(lang, topic)), ...words(nav().topicDisplayName("en", topic))];
    for (const d of ["easy", "medium", "hard"]) {
      for (const e of all[d] || []) {
        if (!e.url) continue;
        out.push({ e, d, topic, subjWords: [...words(e.subject), ...words(gallery.subjectLabel(lang, e.subject || topic))], topicWords });
      }
    }
  }
  return out;
}

// Small deterministic hash so the same request gets the same fill-in pictures.
function hash(s) { let h = 2166136261; for (const ch of String(s)) h = Math.imul(h ^ ch.codePointAt(0), 16777619); return h >>> 0; }

/**
 * Up to `n` library pictures for `subject` in `lang`, best match first, each a
 * different subject: [{ url, subject, label, difficulty, topic }]. Fills up with
 * easy pictures from other topics when fewer match.
 */
function match(subject, lang = "en", n = 3, { difficulty } = {}) {
  const want = words(subject).filter((w) => !STOP.has(w));
  const all = candidates(lang);
  const scored = [];
  for (const c of all) {
    let s = 0;
    for (const w of want) {
      if (c.subjWords.some((x) => wordHit(w, x))) s += 3;
      else if (c.topicWords.some((x) => wordHit(w, x))) s += 2;
    }
    if (s > 0) scored.push({ c, s: s + (c.d === (difficulty || "easy") ? 0.5 : 0) + (c.d === "easy" ? 0.25 : 0) });
  }
  scored.sort((a, b) => b.s - a.s || a.c.e.url.localeCompare(b.c.e.url));
  const out = [], seen = new Set();
  const push = (c) => {
    const key = fold(c.e.subject);
    if (seen.has(key) || out.length >= n) return;
    seen.add(key);
    const label = gallery.subjectLabel(lang, c.e.subject || c.topic);
    out.push({ url: c.e.url, subject: c.e.subject || c.topic, label: label.charAt(0).toUpperCase() + label.slice(1), difficulty: c.d, topic: c.topic });
  };
  for (const x of scored) push(x.c);
  if (out.length < n) {
    const easy = all.filter((c) => c.d === "easy");
    const h = hash(`${subject}|${lang}`);
    for (let i = 0; i < easy.length && out.length < n; i++) push(easy[(h + i * 7919) % easy.length]);
  }
  return out;
}

module.exports = { match, _fold: fold };
