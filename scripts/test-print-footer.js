// Growth plan R7 — printed-sheet footer. Run: node scripts/test-print-footer.js
// Checks: the 12 lines in lib/print-footer.js and public/js/i18n.js (`printFoot`)
// are equal; every language has its static QR file and that file was made for
// today's link (its <title>, written by scripts/make-print-qr.py); the links carry
// utm_source=print; the canvas print markup and print.css are wired.
"use strict";
const fs = require("fs");
const path = require("path");
const assert = require("assert");
const f = require("../lib/print-footer");

const ROOT = path.join(__dirname, "..");
let n = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); n++; };

// 1. i18n.js copy equals the lib copy, per language block.
const i18n = fs.readFileSync(path.join(ROOT, "public/js/i18n.js"), "utf8");
const blocks = [...i18n.matchAll(/^ {2}([a-z]{2}): \{$/gm)].map((m) => ({ lang: m[1], at: m.index }));
ok(blocks.length === 12, `12 language blocks in i18n.js (found ${blocks.length})`);
blocks.forEach((b, i) => {
  const body = i18n.slice(b.at, i + 1 < blocks.length ? blocks[i + 1].at : undefined);
  const m = body.match(/^ {4}printFoot: ("(?:[^"\\]|\\.)*"),$/m);
  ok(m, `${b.lang}: printFoot present in i18n.js`);
  ok(JSON.parse(m[1]) === f.TEXT[b.lang], `${b.lang}: printFoot matches lib/print-footer.js`);
});
ok(f.LANGS.length === 12 && f.LANGS.every((l) => f.TEXT[l]), "lib/print-footer.js has text for all 12 languages");

// 2. Links + static QR files.
for (const l of f.LANGS) {
  const url = f.qrUrl(l);
  ok(/^https:\/\/lalabuba\.com\/([a-z]{2}\/)?\?utm_source=print&utm_medium=qr$/.test(url), `${l}: link ${url}`);
  const file = path.join(ROOT, "public", f.qrSvgPath(l));
  ok(fs.existsSync(file), `${l}: ${f.qrSvgPath(l)} exists`);
  const title = (fs.readFileSync(file, "utf8").match(/<title>([^<]*)<\/title>/) || [])[1];
  ok(title && title.replace(/&amp;/g, "&") === url, `${l}: QR file was made for ${url} — re-run scripts/make-print-qr.py`);
}
ok(f.qrUrl("xx") === f.qrUrl("en") && f.qrSvgPath("xx") === "/img/qr/print-en.svg", "unknown language falls back to English");
ok(f.qrUrl("tr", "car-pack").endsWith("&utm_campaign=car-pack"), "pack campaign is appended");

// 3. Canvas print wiring.
const html = fs.readFileSync(path.join(ROOT, "public/index.html"), "utf8");
ok(/class="print-foot"[\s\S]{0,200}data-print-qr[\s\S]{0,200}data-i18n="printFoot"/.test(html), "index.html has the print footer");
ok(/print-\$\{currentLang\}\.svg/.test(i18n), "i18n.js switches the QR with the language");
const css = fs.readFileSync(path.join(ROOT, "public/css/print.css"), "utf8");
ok(/^\.print-foot \{ display: none; \}/m.test(css), "footer hidden on screen");
ok(/@media print[\s\S]*\.print-foot \{\s*display: flex/.test(css), "footer shown in print");

console.log(`test-print-footer: ${n} checks passed`);
