"use strict";
// Today's picture + tomorrow's teaser (growth plan R2, 2026-12-04).
// 1–24 Dec: today's picture is that day's Advent door (lib/advent.js), so the two
// rituals are one. 27 Dec – 6 Jan: a winter picture each day. Other days: one reviewed easy library picture per date, the
// same for everyone (seeded by the date). Seasonal topics only in their season.
// The date is the child's local date (the client sends it); the server accepts
// it only within a day of its own, so the teaser never reveals further ahead.
const gallery = require("./gallery");
const advent = require("./advent");
const { WINTER_TOPICS } = require("./season");

const DAY_MS = 86_400_000;
const isoDay = (d) => d.toISOString().slice(0, 10);

function parseDay(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s || ""))) return null;
  const d = new Date(`${s}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || isoDay(d) !== s ? null : d;
}

/** The client's date if within ±1 day of the server's (UTC), else the server's. */
function clampDate(s, now = new Date()) {
  const today = new Date(`${isoDay(now)}T00:00:00Z`);
  const d = parseDay(s);
  return d && Math.abs(d - today) <= DAY_MS ? d : today;
}

function hash(s) { let h = 2166136261; for (const ch of String(s)) h = Math.imul(h ^ ch.codePointAt(0), 16777619); return h >>> 0; }

function inSeason(topic, d) {
  const season = (gallery.TOPIC_META[topic] || {}).season;
  if (!season) return true;
  const m = d.getUTCMonth();
  if (WINTER_TOPICS.includes(topic)) return m === 11 || m <= 1;
  if (season === "christmas") return m === 11 && d.getUTCDate() <= 26;
  return false; // other seasonal topics wait for their own season logic
}

function pool(d) {
  const out = [];
  for (const topic of gallery.TOPICS) {
    if (!inSeason(topic, d)) continue;
    for (const e of gallery.getAllForTopic(topic).easy || []) {
      if (e.url && e.subject) out.push({ topic, subject: e.subject, url: e.url });
    }
  }
  return out.sort((a, b) => a.url.localeCompare(b.url));
}

// The days after Christmas: easy winter pictures, topics alternating, no subject twice.
function afterChristmas(d) {
  const md = isoDay(d).slice(5);
  if (md < "12-27" && md > "01-06") return null;
  const seen = new Set();
  const lists = WINTER_TOPICS.map((topic) => pool(d).filter((e) => e.topic === topic && !seen.has(e.subject) && seen.add(e.subject)));
  const list = [];
  for (let i = 0; lists.some((l) => i < l.length); i++) for (const l of lists) if (l[i]) list.push(l[i]);
  const n = md >= "12-27" ? d.getUTCDate() - 27 : d.getUTCDate() + 4;
  return list.length ? list[n % list.length] : null;
}

function label(lang, subject) {
  const l = gallery.subjectLabel(lang, subject) || subject;
  return l.charAt(0).toUpperCase() + l.slice(1);
}

/** The picture for one date (a UTC-midnight Date of the child's local day). */
function pictureFor(d, lang = "en") {
  if (d.getUTCMonth() === 11 && d.getUTCDate() <= 24) {
    const door = advent.doors(lang).doors[d.getUTCDate() - 1];
    return { date: isoDay(d), url: door.url, subject: door.subject, label: door.label, topic: door.topic, difficulty: "easy", advent: door.day };
  }
  const p = pool(d);
  if (!p.length) return null;
  const e = afterChristmas(d) || p[hash(isoDay(d)) % p.length];
  return { date: isoDay(d), url: e.url, subject: e.subject, label: label(lang, e.subject), topic: e.topic, difficulty: "easy", advent: null };
}

/** { today, tomorrow } for the child's local date `date` (YYYY-MM-DD). */
function daily(lang = "en", date, now = new Date()) {
  const d = clampDate(date, now);
  return { today: pictureFor(d, lang), tomorrow: pictureFor(new Date(d.getTime() + DAY_MS), lang) };
}

module.exports = { daily, pictureFor, clampDate };
