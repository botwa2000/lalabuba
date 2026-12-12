// Screens every published picture with the CURRENT image moderation (policy model +
// second opinion), as api/generate-image.js would before returning it. Library and
// share pictures made before a model change were never judged by the new layer: run
// this after any moderation model or policy change.
//
// Report only (default). A person looks at every flagged picture, then quarantines
// the confirmed ones by name. Nothing is deleted: files move to
// data/reports/quarantine/<dir>-<file> (same as the 2026-11-06 sweep) and their
// gallery.json entries are removed after a timestamped backup. Pictures that code
// refers to (Advent doors, lead pictures) are listed, never moved: change the code.
//
//   docker exec -w /app <container> /app/docker-entrypoint.sh node scripts/screen-library.js [--dirs g,c] [--limit N]
//   ... node scripts/screen-library.js --quarantine g/mermaid-hard-1.jpg,c/123-abc.png
"use strict";
const fs = require("fs");
const path = require("path");
const moderation = require("../lib/moderation");

const ROOT = path.join(__dirname, "..");
const IMAGES = path.join(ROOT, "data/images");
const GALLERY = process.env.LALABUBA_GALLERY_FILE || path.join(ROOT, "data/gallery.json");
const QUARANTINE = path.join(ROOT, "data/reports/quarantine");

const arg = (name, dflt) => {
  const i = process.argv.indexOf(`--${name}`);
  return i < 0 ? dflt : process.argv[i + 1];
};

// "/img/g/x.png" → every place in lib/ and api/ that names it.
function codeRefs(url) {
  const hits = [];
  for (const dir of ["lib", "api", "api/community"]) {
    const abs = path.join(ROOT, dir);
    if (!fs.existsSync(abs)) continue;
    for (const f of fs.readdirSync(abs)) {
      if (!f.endsWith(".js")) continue;
      if (fs.readFileSync(path.join(abs, f), "utf8").includes(url)) hits.push(`${dir}/${f}`);
    }
  }
  return hits;
}

function galleryRefs(gallery, url) {
  const hits = [];
  for (const [topic, byDiff] of Object.entries(gallery)) {
    for (const [diff, list] of Object.entries(byDiff || {})) {
      if (Array.isArray(list)) list.forEach((e) => { if (e && e.url === url) hits.push(`${topic}/${diff}/${e.slug || e.id}`); });
    }
  }
  return hits;
}

async function screen() {
  const dirs = String(arg("dirs", "g,c")).split(",");
  const limit = Number(arg("limit", 0)) || Infinity;
  const files = [];
  for (const d of dirs) {
    const abs = path.join(IMAGES, d);
    for (const f of fs.readdirSync(abs).sort()) if (/\.(png|jpe?g|webp)$/i.test(f)) files.push(`${d}/${f}`);
  }
  const todo = files.slice(0, limit);
  const gallery = JSON.parse(fs.readFileSync(GALLERY, "utf8"));
  const flagged = [], unavailable = [];
  let i = 0, passed = 0, unreadable = 0, done = 0;
  await Promise.all([0, 1].map(async () => {
    while (i < todo.length) {
      const rel = todo[i++];
      let verdict;
      try {
        verdict = await moderation.checkImage(fs.readFileSync(path.join(IMAGES, rel)));
      } catch (err) {
        if (/decode failed/.test(err.message)) unreadable++;
        else unavailable.push(`${rel}: ${err.message}`);
        continue;
      } finally {
        if (++done % 100 === 0) console.error(`[screen] ${done}/${todo.length}`);
      }
      if (verdict.allow) { passed++; continue; }
      const url = `/img/${rel}`;
      flagged.push({ file: rel, category: verdict.category, model: verdict.model,
        gallery: galleryRefs(gallery, url), code: codeRefs(url) });
    }
  }));
  console.log(JSON.stringify({ screened: todo.length, passed, flagged: flagged.length, unreadable, unavailable: unavailable.length }));
  for (const f of flagged) console.log("FLAGGED " + JSON.stringify(f));
  for (const u of unavailable.slice(0, 10)) console.log("UNAVAILABLE " + u);
  process.exit(unavailable.length ? 2 : 0);
}

function quarantine(list) {
  const gallery = JSON.parse(fs.readFileSync(GALLERY, "utf8"));
  const stamp = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 15);
  let removed = 0;
  fs.mkdirSync(QUARANTINE, { recursive: true });
  for (const rel of list) {
    if (!/^[a-z]+\/[\w.-]+$/.test(rel)) throw new Error(`bad name ${rel}`);
    const url = `/img/${rel}`;
    const code = codeRefs(url);
    if (code.length) { console.log(`KEPT ${rel}: named in ${code.join(", ")} — replace it there first`); continue; }
    for (const byDiff of Object.values(gallery)) {
      for (const [diff, list2] of Object.entries(byDiff || {})) {
        if (!Array.isArray(list2)) continue;
        const keep = list2.filter((e) => !(e && e.url === url));
        removed += list2.length - keep.length;
        byDiff[diff] = keep;
      }
    }
    const src = path.join(IMAGES, rel);
    if (fs.existsSync(src)) fs.renameSync(src, path.join(QUARANTINE, rel.replace("/", "-")));
    console.log(`QUARANTINED ${rel}`);
  }
  if (removed) {
    fs.copyFileSync(GALLERY, `${GALLERY}.bak-${stamp}-screen`);
    // In place, never by rename: a root-owned replacement breaks the app's own writes.
    fs.writeFileSync(GALLERY, JSON.stringify(gallery, null, 2));
  }
  console.log(`gallery entries removed: ${removed}${removed ? ` (backup gallery.json.bak-${stamp}-screen)` : ""}`);
}

const q = arg("quarantine", null);
if (q) quarantine(q.split(",").filter(Boolean));
else screen().catch((e) => { console.error(e); process.exit(1); });
