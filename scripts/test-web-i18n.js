// Web UI translations (public/js/i18n.js): every key the web uses exists in every language.
// Fails if any language lacks an English key, has a key English lacks, mixes up
// string vs function, or a function text throws / returns nothing. Also fails if the
// HTML (data-i18n*) or JS (t('key')) uses a key English doesn't define.
const assert = require("assert");
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..", "public");
const src = fs.readFileSync(path.join(root, "js", "i18n.js"), "utf8");
const start = src.indexOf("const TRANSLATIONS =");
const end = src.indexOf("\n};", start);
assert.ok(start >= 0 && end > start, "TRANSLATIONS object not found in i18n.js");
const T = new Function(src.slice(start, end + 3).replace("const TRANSLATIONS =", "return "))();

const LANGS = ["en", "de", "ru", "fr", "es", "pt", "it", "nl", "pl", "tr", "zh", "hi"];
assert.deepStrictEqual(Object.keys(T).sort(), [...LANGS].sort(), "language list changed");

const en = T.en;
const enKeys = Object.keys(en);
const problems = [];

// Sample arguments: numbers work for counts, strings for names/emoji.
const sampleArgs = (fn) => Array.from({ length: Math.max(fn.length, 3) }, (_, i) => (i % 2 ? "🎨" : 2));
const callOk = (fn) => {
  for (const args of [sampleArgs(fn), Array(Math.max(fn.length, 3)).fill(1), Array(Math.max(fn.length, 3)).fill(0)]) {
    let out;
    try { out = fn(...args); } catch (e) { return `throws: ${e.message}`; }
    if (out == null || (typeof out === "string" && !out.trim())) return "returns empty";
  }
  return null;
};

for (const lang of LANGS.slice(1)) {
  const tr = T[lang];
  const missing = enKeys.filter((k) => !(k in tr));
  const extra = Object.keys(tr).filter((k) => !(k in en));
  if (missing.length) problems.push(`${lang}: ${missing.length} missing — ${missing.join(", ")}`);
  if (extra.length) problems.push(`${lang}: ${extra.length} not in English — ${extra.join(", ")}`);
  for (const k of enKeys) {
    if (!(k in tr)) continue;
    const a = typeof en[k], b = typeof tr[k];
    if (a !== b) { problems.push(`${lang}.${k}: is ${b}, English is ${a}`); continue; }
    if (b === "string" && !tr[k].trim() && en[k].trim()) problems.push(`${lang}.${k}: empty`);
    if (b === "function") { const err = callOk(tr[k]); if (err) problems.push(`${lang}.${k}: ${err}`); }
  }
}

// Keys used by the pages and scripts must exist in English (t() falls back to English, then to the raw key).
const used = new Map();
const note = (k, where) => { if (!used.has(k)) used.set(k, where); };
for (const f of fs.readdirSync(root).filter((f) => f.endsWith(".html"))) {
  const html = fs.readFileSync(path.join(root, f), "utf8");
  for (const m of html.matchAll(/data-i18n(-[a-z-]+)?="([^"]+)"/g)) {
    // applyTranslations() only reads these four attributes; any other spelling is never translated.
    if (m[1] && !["-placeholder", "-title", "-aria-label"].includes(m[1])) problems.push(`${f}: data-i18n${m[1]} is not applied by applyTranslations()`);
    note(m[2], f);
  }
}
for (const f of fs.readdirSync(path.join(root, "js")).filter((f) => f.endsWith(".js"))) {
  const js = fs.readFileSync(path.join(root, "js", f), "utf8");
  for (const m of js.matchAll(/\bt\(\s*['"]([A-Za-z][A-Za-z0-9_]*)['"]/g)) note(m[1], `js/${f}`);
}
for (const [k, where] of used) if (!(k in en)) problems.push(`"${k}" used in ${where} but not defined in English`);

if (problems.length) {
  console.error(`web i18n: ${problems.length} problem(s)\n  ` + problems.join("\n  "));
  process.exit(1);
}
console.log(`web i18n: ${enKeys.length} keys × ${LANGS.length} languages complete; ${used.size} keys used by pages/scripts all defined ✓`);
