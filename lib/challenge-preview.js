"use strict";
// Link preview for challenge links (CP1+, 2026-11-28): 3 challenge links were
// created, 0 opened. A shared link was the bare home page, so WhatsApp &
// co. showed the generic Lalabuba card instead of the picture to colour.
//
// Now /?s=1&img=/img/(g|c)/<file>&l=<lang> gets og tags in the sender's
// language and a 1200×630 card (/img/og/<g|c>-<file>.png): the picture
// itself, centred on a soft background. The subject (q=) is never put in the
// preview: anyone can write any q= into a link, so only our own stored picture
// and fixed strings go out under our name.
const fs = require("fs");
const path = require("path");

const DATA = path.join(__dirname, "..", "data", "images");
const OG_DIR = path.join(DATA, "og");

const STRINGS = {
  en: ["🏆 Coloring challenge: can you beat me?", "Tap to color the same picture — free, right in the browser, no app needed."],
  de: ["🏆 Ausmal-Challenge: Schaffst du es schneller?", "Tippen und dasselbe Bild ausmalen – kostenlos im Browser, ohne App."],
  ru: ["🏆 Вызов: раскрасишь быстрее меня?", "Нажми и раскрась ту же картинку — бесплатно, прямо в браузере, без приложения."],
  fr: ["🏆 Défi coloriage : tu fais mieux que moi ?", "Touche pour colorier le même dessin — gratuit, dans le navigateur, sans appli."],
  es: ["🏆 Reto de colorear: ¿me ganas?", "Toca para colorear el mismo dibujo: gratis, en el navegador, sin app."],
  pt: ["🏆 Desafio de pintar: você me vence?", "Toque para pintar o mesmo desenho — grátis, no navegador, sem app."],
  it: ["🏆 Sfida da colorare: mi batti?", "Tocca per colorare lo stesso disegno: gratis, nel browser, senza app."],
  nl: ["🏆 Kleuruitdaging: ben jij sneller?", "Tik en kleur dezelfde plaat — gratis, in de browser, geen app nodig."],
  pl: ["🏆 Wyzwanie: pokolorujesz szybciej?", "Dotknij i pokoloruj ten sam obrazek — za darmo, w przeglądarce, bez aplikacji."],
  tr: ["🏆 Boyama yarışması: Beni geçebilir misin?", "Dokun ve aynı resmi boya — ücretsiz, tarayıcıda, uygulama gerekmez."],
  zh: ["🏆 涂色挑战：你能赢我吗？", "点一下就能给同一幅画涂色——免费，直接在浏览器里，无需下载应用。"],
  hi: ["🏆 रंग भरने की चुनौती: क्या तुम जीत सकते हो?", "टैप करें और वही चित्र रंगें — मुफ़्त, ब्राउज़र में, बिना ऐप।"],
};
const OG_LOCALE = { en: "en_US", de: "de_DE", ru: "ru_RU", fr: "fr_FR", es: "es_ES", pt: "pt_BR", it: "it_IT", nl: "nl_NL", pl: "pl_PL", tr: "tr_TR", zh: "zh_CN", hi: "hi_IN" };

const IMG_RE = /^\/img\/(g|c)\/([A-Za-z0-9_-]+\.(?:png|jpe?g))$/;

/** { kind, file } of a picture we stored ourselves, or null. */
function storedPicture(img) {
  const m = IMG_RE.exec(String(img || ""));
  if (!m) return null;
  return fs.existsSync(path.join(DATA, m[1], m[2])) ? { kind: m[1], file: m[2] } : null;
}

const cardName = (p) => `${p.kind}-${p.file.replace(/\.(png|jpe?g)$/i, "")}.png`;
const CARD_RE = /^(g|c)-([A-Za-z0-9_-]+)\.png$/;

/** The 1200×630 preview card for /img/og/<name>, built once and kept on disk. */
async function card(name) {
  const m = CARD_RE.exec(String(name || ""));
  if (!m) return null;
  const src = ["png", "jpg", "jpeg"].map((e) => path.join(DATA, m[1], `${m[2]}.${e}`)).find((f) => fs.existsSync(f));
  if (!src) return null;
  const out = path.join(OG_DIR, name);
  if (fs.existsSync(out)) return fs.readFileSync(out);
  const sharp = require("sharp");
  const pic = await sharp(src).flatten({ background: "#ffffff" }).resize(570, 570, { fit: "contain", background: "#ffffff" }).png().toBuffer();
  // White card with a soft border around the picture (the preview shows the domain).
  const frame = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600"><rect x="1.5" y="1.5" width="597" height="597" rx="28" fill="#fff" stroke="#e6dcff" stroke-width="3"/></svg>`);
  const layers = [
    { input: frame, left: 300, top: 15 },
    { input: pic, left: 315, top: 30 },
  ];
  const buf = await sharp({ create: { width: 1200, height: 630, channels: 3, background: "#fff4d6" } })
    .composite(layers).png({ compressionLevel: 9 }).toBuffer();
  try { fs.mkdirSync(OG_DIR, { recursive: true }); fs.writeFileSync(out, buf); } catch { /* serve uncached */ }
  return buf;
}

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

/**
 * index.html with challenge og tags, or null when the link has no picture of
 * ours (then the normal page is served).
 */
function withPreview(indexHtml, params) {
  if (params.get("s") !== "1") return null;
  const pic = storedPicture(params.get("img"));
  if (!pic) return null;
  const lang = STRINGS[params.get("l")] ? params.get("l") : "en";
  const [title, desc] = STRINGS[lang].map(esc);
  const image = `https://lalabuba.com/img/og/${cardName(pic)}`;
  const set = (html, re, tag) => (re.test(html) ? html.replace(re, tag) : html.replace("</head>", `  ${tag}\n</head>`));
  let html = indexHtml;
  html = set(html, /<meta property="og:title"[^>]*>/, `<meta property="og:title" content="${title}" />`);
  html = set(html, /<meta property="og:description"[^>]*>/, `<meta property="og:description" content="${desc}" />`);
  html = set(html, /<meta property="og:image" [^>]*>/, `<meta property="og:image" content="${image}" />`);
  html = set(html, /<meta property="og:image:width"[^>]*>/, `<meta property="og:image:width" content="1200" />`);
  html = set(html, /<meta property="og:image:height"[^>]*>/, `<meta property="og:image:height" content="630" />`);
  html = set(html, /<meta property="og:image:alt"[^>]*>/, `<meta property="og:image:alt" content="${title}" />`);
  html = set(html, /<meta property="og:locale"[^>]*>/, `<meta property="og:locale" content="${OG_LOCALE[lang]}" />`);
  html = set(html, /<meta name="twitter:title"[^>]*>/, `<meta name="twitter:title" content="${title}" />`);
  html = set(html, /<meta name="twitter:description"[^>]*>/, `<meta name="twitter:description" content="${desc}" />`);
  html = set(html, /<meta name="twitter:image"[^>]*>/, `<meta name="twitter:image" content="${image}" />`);
  // A challenge link is a copy of the home page with a query string: keep it out of the index.
  html = set(html, /<meta name="robots"[^>]*>/, `<meta name="robots" content="noindex" />`);
  return html;
}

module.exports = { withPreview, card, storedPicture, STRINGS, IMG_RE };
