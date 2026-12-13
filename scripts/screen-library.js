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
// The check is moderation.checkLibraryPicture: both layers must allow on every one
// of --runs runs (default 1) and a silent second opinion counts as "not screened"
// (listed as UNAVAILABLE), never as a pass.
//
//   docker exec -w /app <container> /app/docker-entrypoint.sh node scripts/screen-library.js [--dirs g,c] [--limit N] [--runs 3] [--concurrency 2]
//   ... --quarantine-flagged   move every flagged picture to quarantine right after the screen
//   ... --email                send the summary to info@ (weekly cron, scripts/weekly-screen.sh)
//   ... node scripts/screen-library.js --quarantine g/mermaid-hard-1.jpg,c/123-abc.png
//   ... --budget 2        DeepInfra spending cap per model for this run, USD (default 2)
//   ... --pace-ms 300     pause per worker between pictures (default 300)
//   ... --resume          skip pictures already passed with >= --runs runs since --since
//   ... --since 2026-12-13  (with --resume; default: 7 days ago)
//
// Bulk job (lib/deepinfra-budget.js): it does not start, and stops part-way, when
// the DeepInfra credit is below the children's reserve; every call uses a capped
// token, never the account key. A stopped run exits 3; re-run with --resume.
// Every pass is written to data/reports/screen-ledger.json (private).
"use strict";
const fs = require("fs");
const path = require("path");
const moderation = require("../lib/moderation");
const budget = require("../lib/deepinfra-budget");

const ROOT = path.join(__dirname, "..");
const IMAGES = path.join(ROOT, "data/images");
const GALLERY = process.env.LALABUBA_GALLERY_FILE || path.join(ROOT, "data/gallery.json");
const QUARANTINE = path.join(ROOT, "data/reports/quarantine");
const LEDGER = path.join(ROOT, "data/reports/screen-ledger.json");
const readLedger = () => { try { return JSON.parse(fs.readFileSync(LEDGER, "utf8")); } catch { return {}; } };
function writeLedger(ledger) {
  fs.mkdirSync(path.dirname(LEDGER), { recursive: true });
  fs.writeFileSync(LEDGER + ".tmp", JSON.stringify(ledger));
  fs.renameSync(LEDGER + ".tmp", LEDGER);
}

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
    if (topic === "_daily") {
      for (const [day, entry] of Object.entries(byDiff || {})) {
        ((entry && entry.images) || []).forEach((e) => { if (e && e.url === url) hits.push(`daily/${day}/${e.difficulty}`); });
      }
      continue;
    }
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
  const runs = Math.max(1, Number(arg("runs", 1)) || 1);
  const ledger = readLedger();
  const since = String(arg("since", new Date(Date.now() - 7 * 86400_000).toISOString().slice(0, 10)));
  const resume = process.argv.includes("--resume");
  const skipped = resume ? files.filter((f) => ledger[f] && ledger[f].runs >= runs && ledger[f].day >= since).length : 0;
  const todo = (resume ? files.filter((f) => !(ledger[f] && ledger[f].runs >= runs && ledger[f].day >= since)) : files).slice(0, limit);
  const paceMs = Math.max(0, Number(arg("pace-ms", 300)) || 0);
  let paused = null;
  const workers = Math.min(8, Math.max(1, Number(arg("concurrency", 2)) || 2));
  const gallery = JSON.parse(fs.readFileSync(GALLERY, "utf8"));
  const flagged = [], unavailable = [];
  let i = 0, passed = 0, unreadable = 0, done = 0;
  const started = Date.now();
  try {
    await budget.runBulk("library-screen", { capUsd: Number(arg("budget", 2)) || 2 }, () => Promise.all(Array.from({ length: workers }, async () => {
    while (i < todo.length && !paused) {
      try { await budget.checkpoint(); } catch (err) { paused = err.message; break; }
      const rel = todo[i++];
      let verdict;
      try {
        verdict = await moderation.checkLibraryPicture(fs.readFileSync(path.join(IMAGES, rel)), runs);
      } catch (err) {
        // Moderation wraps model errors, so a missing capped token arrives as text.
        if (err instanceof budget.BulkPausedError || /no capped DeepInfra token/.test(err.message)) { paused = err.message.slice(0, 200); i--; done--; break; }
        if (/decode failed/.test(err.message)) unreadable++;
        else {
          unavailable.push(`${rel}: ${err.message}`);
          // 402/403/429 on a capped token = this run's cap or the credit is spent: stop, don't burn on.
          if (/HTTP (402|403|429)/.test(err.message)) { paused = `stopped: ${err.message}`; break; }
        }
        continue;
      } finally {
        if (++done % 100 === 0) {
          console.error(`[screen] ${done}/${todo.length}`);
          if (resume || process.argv.includes("--ledger")) writeLedger(ledger);
        }
        if (paceMs) await new Promise((r) => setTimeout(r, paceMs));
      }
      if (verdict.allow) { passed++; ledger[rel] = { day: new Date().toISOString().slice(0, 10), runs }; continue; }
      const url = `/img/${rel}`;
      flagged.push({ file: rel, category: verdict.category, model: verdict.model, run: verdict.run,
        gallery: galleryRefs(gallery, url), code: codeRefs(url) });
    }
  })));
  } catch (err) {
    if (!(err instanceof budget.BulkPausedError)) throw err;
    paused = err.message;
  }
  writeLedger(ledger);
  const summary = { screened: done, of: todo.length, skippedAlreadyScreened: skipped, runs, passed, flagged: flagged.length, unreadable,
    unavailable: unavailable.length, paused, minutes: Math.round((Date.now() - started) / 60000) };
  const lines = [JSON.stringify(summary)];
  for (const f of flagged) lines.push("FLAGGED " + JSON.stringify(f));
  for (const u of unavailable.slice(0, 10)) lines.push("UNAVAILABLE " + u);
  console.log(lines.join("\n"));
  if (process.argv.includes("--quarantine-flagged") && flagged.length) quarantine(flagged.map((f) => f.file));
  if (process.argv.includes("--email")) {
    const subject = flagged.length
      ? `Lalabuba weekly library screen: ${flagged.length} picture(s) flagged`
      : `Lalabuba weekly library screen: all ${passed} pictures passed`;
    const text = lines.join("\n") + "\n\n" +
      (flagged.length
        ? "Nothing was moved. Look at each FLAGGED picture (data/images/<file> on the server), then quarantine the real ones:\n" +
          "  docker exec -w /app <app container> /app/docker-entrypoint.sh node scripts/screen-library.js --quarantine " + flagged.map((f) => f.file).join(",") + "\n" +
          "Pictures named in code (code: [...]) must be replaced there first.\n"
        : "") +
      (unavailable.length ? `\n${unavailable.length} picture(s) were NOT screened (a model gave no verdict): check the moderation outage alerts.\n` : "") +
      (paused ? `\nThe screen PAUSED (${paused}); ${todo.length - done} picture(s) not reached. It resumes with --resume once the DeepInfra credit is topped up.\n` : "");
    await require("../lib/email").sendAdminAlert(subject, text).catch((e) => console.error("[screen] email failed: " + e.message));
  }
  process.exit(paused ? 3 : unavailable.length ? 2 : 0);
}

function quarantine(list) {
  const gallery = JSON.parse(fs.readFileSync(GALLERY, "utf8"));
  const stamp = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);
  let removed = 0;
  fs.mkdirSync(QUARANTINE, { recursive: true });
  for (const rel of list) {
    if (!/^[a-z]+\/[\w.-]+$/.test(rel)) throw new Error(`bad name ${rel}`);
    const url = `/img/${rel}`;
    const code = codeRefs(url);
    if (code.length) { console.log(`KEPT ${rel}: named in ${code.join(", ")} — replace it there first`); continue; }
    for (const [key, byDiff] of Object.entries(gallery)) {
      if (key === "_daily") {
        for (const entry of Object.values(byDiff || {})) {
          if (!entry || !Array.isArray(entry.images)) continue;
          const keep = entry.images.filter((e) => !(e && e.url === url));
          removed += entry.images.length - keep.length;
          entry.images = keep;
        }
        continue;
      }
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
