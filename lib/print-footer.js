"use strict";
// Growth plan R7 — printed sheets bring people back. Every printout (the server
// print page, the canvas print in the app, the PDF packs) carries a small QR code
// to the home page in the page's language plus one line of text. The link is the
// same for every sheet of a language, so the QR codes are static SVGs made once by
// scripts/make-print-qr.py (public/img/qr/print-<lang>.svg): nothing is generated
// at request time and no third-party QR service is called.
//
// Visits arrive tagged utm_source=print&utm_medium=qr (PDF packs add their own
// utm_campaign) and are counted by the existing first-party acquisition fields
// (public/js/t.js → lib/usage.js); no new field is collected.
//
// The same lines live in public/js/i18n.js as `printFoot` (the canvas print);
// scripts/test-print-footer.js checks the two copies stay equal.

const APP_ROOT = { en: "/", de: "/de/", fr: "/fr/", es: "/es/", pt: "/pt/", ru: "/ru/", it: "/it/", nl: "/nl/", pl: "/pl/", tr: "/tr/", zh: "/zh/", hi: "/hi/" };

const TEXT = {
  en: "A new picture to color every day — scan or visit lalabuba.com",
  de: "Jeden Tag ein neues Ausmalbild — scannen oder lalabuba.com besuchen",
  ru: "Каждый день новая раскраска — сканируй или заходи на lalabuba.com",
  fr: "Un nouveau coloriage chaque jour — scanne ou va sur lalabuba.com",
  es: "Un dibujo nuevo para colorear cada día — escanea o visita lalabuba.com",
  pt: "Um desenho novo para colorir todo dia — escaneie ou visite lalabuba.com",
  it: "Un nuovo disegno da colorare ogni giorno — scansiona o visita lalabuba.com",
  nl: "Elke dag een nieuwe kleurplaat — scan of ga naar lalabuba.com",
  pl: "Codziennie nowa kolorowanka — zeskanuj lub wejdź na lalabuba.com",
  tr: "Her gün yeni bir boyama sayfası — tara ya da lalabuba.com'a gir",
  zh: "每天一张新的涂色画 — 扫码或访问 lalabuba.com",
  hi: "हर दिन रंग भरने के लिए एक नई तस्वीर — स्कैन करें या lalabuba.com पर जाएँ",
};

const LANGS = Object.keys(APP_ROOT);
const norm = (lang) => (APP_ROOT[lang] ? lang : "en");

/** The link a printed sheet's QR code opens. `campaign` only for PDF packs. */
function qrUrl(lang, campaign) {
  const base = `https://lalabuba.com${APP_ROOT[norm(lang)]}?utm_source=print&utm_medium=qr`;
  return campaign ? `${base}&utm_campaign=${encodeURIComponent(campaign)}` : base;
}

/** Served path of the static QR code for a language. */
function qrSvgPath(lang) {
  return `/img/qr/print-${norm(lang)}.svg`;
}

function text(lang) {
  return TEXT[norm(lang)];
}

module.exports = { LANGS, APP_ROOT, TEXT, qrUrl, qrSvgPath, text };
