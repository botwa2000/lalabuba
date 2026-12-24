"use strict";
// Descriptive picture URLs in the page's language (growth plan L3, image SEO):
//   /img/p/<topic slug>/<topic slug>-<picture slug>.<ext>   e.g. /img/p/araba/araba-sporty-hard.png
// The topic slug is the one in that language's topic-page URL, so the file name reads like
// the search ("araba", "kolorowanki samochod", "hund"). They resolve to the stored library
// file (/img/g/…). Print, save, the app and the API keep using entry.url.
const gallery = require("./gallery");

// Lazy (topic-nav and lead-picture require gallery too) but memoised: pictureUrl runs
// per picture on every page render; a cached require() still re-resolves the path.
let _nav, _lead;
function nav() { return _nav || (_nav = require("./topic-nav")); }
function lead() { return _lead || (_lead = require("./lead-picture")); }

const lastSeg = (u) => u.split("/").filter(Boolean).pop();
const extOf = (url) => (/\.(jpe?g|png)$/i.exec(url || "") || [, "png"])[1].toLowerCase();

/** Descriptive URL for a library picture as shown on the `lang` page of `topic`, or null. */
function pictureUrl(lang, topic, entry) {
  if (!entry || !entry.slug || !entry.url) return null;
  // The topic's lead picture is named after the phrase people search (lib/lead-picture.js).
  const leadSrc = lead().leadUrlFor(lang, topic, entry);
  if (leadSrc) return leadSrc;
  const page = nav().topicPageUrl(lang, topic);
  if (!page) return null;
  const t = lastSeg(page);
  // Older picture slugs already start with the topic id (dragon-easy-9): no doubled prefix.
  const name = entry.slug.startsWith(t + "-") ? entry.slug : `${t}-${entry.slug}`;
  return `/img/p/${t}/${name}.${extOf(entry.url)}`;
}

/** The library entry behind a descriptive URL's (topic slug, file name), or null. */
function resolve(topicSlug, file) {
  const { topicPageUrl, PAGE_LANGS } = nav();
  // Lead pictures are named after the searched phrase, which need not start with the topic slug.
  const led = lead().resolveLead(topicSlug, file);
  if (led) return led;
  if (!file.startsWith(topicSlug + "-")) return null;
  const m = /^(.+)\.(png|jpe?g)$/i.exec(file);
  if (!m) return null;
  const slugs = [m[1].slice(topicSlug.length + 1), m[1]]; // prefixed, or a slug that starts with the topic slug
  for (const topic of gallery.TOPICS) {
    if (!PAGE_LANGS.some((l) => { const u = topicPageUrl(l, topic); return u && lastSeg(u) === topicSlug; })) continue;
    const all = gallery.getAllForTopic(topic);
    for (const d of ["easy", "medium", "hard"]) {
      const e = (all[d] || []).find((x) => slugs.includes(x.slug));
      if (e && extOf(e.url) === m[2].toLowerCase()) return e;
    }
  }
  return null;
}

/**
 * The address pages use today for `entry` under topic slug `topicSlug`. `asked` is returned
 * when any language still uses it (two languages can share a slug: "robot"), else the first
 * current one; null when no page uses the picture under that slug.
 */
function currentUrl(topicSlug, entry, asked) {
  const { topicPageUrl, PAGE_LANGS } = nav();
  let first = null;
  for (const topic of gallery.TOPICS) {
    const langs = PAGE_LANGS.filter((l) => { const u = topicPageUrl(l, topic); return u && lastSeg(u) === topicSlug; });
    if (!langs.length) continue;
    const all = gallery.getAllForTopic(topic);
    if (!["easy", "medium", "hard"].some((d) => (all[d] || []).some((x) => x.url === entry.url))) continue;
    for (const l of langs) {
      const u = pictureUrl(l, topic, entry);
      if (u === asked) return asked;
      first = first || u;
    }
  }
  return first;
}

// Pixel size of a stored library picture (/img/g/…), read from the file header
// once and cached: PNG IHDR, or the first JPEG SOF marker. null when unknown.
const fs = require("fs");
const path = require("path");
const G_DIR = path.join(__dirname, "..", "data", "images", "g");
const sizes = new Map();
function pictureSize(url) {
  const m = /^\/img\/g\/([A-Za-z0-9_.-]+)$/.exec(url || "");
  if (!m) return null;
  if (sizes.has(m[1])) return sizes.get(m[1]);
  let out = null;
  try {
    const fd = fs.openSync(path.join(G_DIR, m[1]), "r");
    const b = Buffer.alloc(65536);
    const n = fs.readSync(fd, b, 0, b.length, 0);
    fs.closeSync(fd);
    if (n > 24 && b.readUInt32BE(0) === 0x89504e47) out = { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
    else if (n > 4 && b[0] === 0xff && b[1] === 0xd8) {
      for (let i = 2; i + 9 < n;) {
        if (b[i] !== 0xff) { i++; continue; }
        const mk = b[i + 1];
        if (mk >= 0xc0 && mk <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(mk)) { out = { w: b.readUInt16BE(i + 7), h: b.readUInt16BE(i + 5) }; break; }
        i += 2 + b.readUInt16BE(i + 2);
      }
    }
  } catch { /* missing file → unknown */ }
  sizes.set(m[1], out);
  return out;
}

module.exports = { currentUrl, pictureUrl, resolve, pictureSize };
