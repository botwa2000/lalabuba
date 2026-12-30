"use strict";
// HTML of the weekly parent pack (growth plan R4): the sign-up form on picture, topic
// and PDF pages, the pack page, and the pages behind the links in the mails.
const crypto = require("crypto");
const path = require("path");
const gallery = require("./gallery");
const i18n = require("./coloring-i18n");
const { topicPageUrl } = require("./topic-nav");
const { pictureUrl } = require("./image-names");
const { buildNav } = require("./lp-nav-component");
const pack = require("./parent-pack");
const { LANGS, text } = require("./parent-pack-text");
const { cachedPdf } = require("./pdf-pack");

const esc = (v) => String(v).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const DATA_DIR = process.env.LALABUBA_DATA_DIR || path.join(__dirname, "../data");
const TURNSTILE_KEY = "0x4AAAAAAC1F8nOkL4VkmWEd";
const VERSION = "450";
const htmlLang = (lang) => i18n.LANGS[lang]?.htmlLang || lang;

const CSS = `<link rel="stylesheet" href="/css/parent-pack.css?v=${VERSION}"/>`;

// ── Sign-up form (parents only; never in the app, on the canvas or the finish card) ──
function formHtml(lang) {
  const t = text(lang);
  return `<section class="pp-form-box" data-pp lang="${htmlLang(lang)}">
    ${CSS}
    <form class="pp-form" data-sitekey="${TURNSTILE_KEY}" data-lang="${lang}" data-sent="${esc(t.sent)}" data-bad="${esc(t.bad)}" data-fail="${esc(t.fail)}" data-tick="${esc(t.tick)}" novalidate>
      <p class="pp-title">✉️ ${esc(t.formTitle)}</p>
      <p class="pp-line">${esc(t.formLine)}</p>
      <div class="pp-row">
        <input type="email" name="email" class="pp-email" autocomplete="email" inputmode="email" maxlength="254" required aria-label="${esc(t.emailLabel)}" placeholder="${esc(t.emailLabel)}"/>
        <input type="text" name="website" class="pp-hp" tabindex="-1" autocomplete="off" aria-hidden="true"/>
        <label class="pp-agree"><input type="checkbox" name="consent" required/><span>${esc(t.agree)} ${esc(t.opens)}</span></label>
        <button type="submit" class="pp-btn">${esc(t.btn)}</button>
      </div>
      <div class="pp-check"></div>
      <p class="pp-small">${esc(t.consent)} <a href="/parent-pack/privacy?l=${lang}" rel="nofollow">${esc(t.privacy)}</a></p>
      <p class="pp-msg" role="status" aria-live="polite"></p>
    </form>
    <script type="module" src="/js/parent-pack.js?v=${VERSION}"></script>
  </section>`;
}

const MARK = "<!--parent-pack-form-->";
/** Put the form at the page's marker, else right before the topic navigation (after the
 *  pictures and the PDF banner). Unchanged page while the pack is off. */
function withForm(html, lang) {
  if (typeof html !== "string") return html;
  if (!pack.enabled()) return html.replace(MARK, "");
  if (html.includes(MARK)) return html.replace(MARK, () => formHtml(lang));
  const at = html.indexOf('<section class="lp-section lp-topic-nav');
  return at === -1 ? html : `${html.slice(0, at)}${formHtml(lang)}\n  ${html.slice(at)}`;
}

// ── Page frame ───────────────────────────────────────────────────────────────
function frame(lang, title, body, { nav = "", head = "" } = {}) {
  return `<!doctype html>
<html lang="${htmlLang(lang)}">
<head>
  <meta charset="utf-8"/>
  <script>(function(){try{var t=localStorage.getItem('lalabuba-theme')||(matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light');document.documentElement.setAttribute('data-theme',t)}catch(e){}})()</script>
  <meta name="viewport" content="width=device-width, initial-scale=1"/>
  <title>${esc(title)} | Lalabuba</title>
  <meta name="robots" content="noindex"/>
  <link rel="icon" href="/favicon.svg" type="image/svg+xml"/>
  <link rel="stylesheet" href="/css/legal.css?v=306"/>
  ${CSS}${head}
</head>
<body>
${nav}
${body}
<footer class="legal-footer">
  <span>© Lalabuba</span><span class="sep">·</span><a href="/parent-pack/privacy?l=${lang}">${esc(text(lang).privacy)}</a><span class="sep">·</span><a href="/impressum">Impressum</a>
</footer>
</body>
</html>`;
}

// ── /<hub>/pack/<week>/ ──────────────────────────────────────────────────────
function issuePage(lang, row) {
  const t = text(lang), base = pack.packPath(lang, row.week);
  const label = (p) => { const l = gallery.subjectLabel(lang, p.subject); return l.charAt(0).toUpperCase() + l.slice(1); };
  const pics = row.pictures.map((p) => {
    const color = `/?s=1&img=${encodeURIComponent(p.url)}&q=${encodeURIComponent(gallery.subjectLabel(lang, p.subject))}&d=${p.difficulty}`;
    const page = `${topicPageUrl(lang, p.topic)}${p.slug}/`;
    return `<li class="pp-pic">
        <a href="${page}"><img src="${pictureUrl(lang, p.topic, p) || p.url}" alt="${esc(label(p))}" width="300" height="300" decoding="async"/></a>
        <a class="pp-color" href="${esc(color)}" rel="nofollow">✏️ ${esc(t.color)}</a>
      </li>`;
  }).join("\n      ");
  const nav = buildNav({
    lang, breadcrumbs: [{ href: pack.HUB[lang], label: "Lalabuba" }, { label: t.mSubject }],
    hreflangMap: Object.fromEntries(LANGS.map((l) => [l, `https://lalabuba.com${pack.packPath(l, row.week)}`])), ctaHref: lang === "en" ? "/" : `/${lang}/`,
  });
  const print = `<a class="lp-cta" href="${base}lalabuba-${row.week}.pdf" target="_blank" rel="noopener nofollow" data-track="pack_download">🖨️ ${esc(t.print)}</a>`;
  return frame(lang, t.mSubject, `<div class="lp-hero"><div class="lp-hero-inner">
    <h1>${esc(t.mSubject)}</h1>
    ${print}
  </div></div>
<main class="legal-content lp-wide">
    <ul class="pp-grid">
      ${pics}
    </ul>
    ${pack.enabled() ? formHtml(lang) : ""}
</main>`, { nav, head: '\n  <script type="module" src="/js/lp-nav.js"></script>' });
}

/** The pack as PDF. A picture withdrawn later changes the name, so no old file is served. */
function issuePdf(lang, row) {
  const files = row.pictures.map((p) => path.join(DATA_DIR, "images", "g", path.basename(p.url)));
  const id = crypto.createHash("sha256").update(files.map((f) => path.basename(f)).join("|")).digest("hex").slice(0, 10);
  return cachedPdf(path.join(DATA_DIR, "parent-pack"), `${row.week}-${lang}-${id}`, files, lang, text(lang).mSubject);
}

// ── Pages behind the mail links ──────────────────────────────────────────────
// Opening a link changes nothing (mail scanners open links): confirm and renew need the
// button; unsubscribe presses it by script, so for a person it is one click.
function actionPage(kind, lang, token) {
  const t = text(lang), h1 = kind === "unsubscribe" ? t.uBtn : t.cH1, btn = kind === "unsubscribe" ? t.uBtn : t.cBtn;
  return frame(lang, h1, `<main class="legal-content pp-action"><h1>${esc(h1)}</h1>
  <form method="post" action="/parent-pack/${kind}"><input type="hidden" name="t" value="${esc(token)}"/><button class="pp-btn">${esc(btn)}</button></form>
  ${kind === "unsubscribe" ? "" : `<p>${esc(t.opens)} <a href="/parent-pack/privacy?l=${lang}">${esc(t.privacy)}</a></p>`}
  ${kind === "unsubscribe" ? "<script>document.forms[0].submit()</script>" : ""}</main>`);
}
function donePage(kind, lang, latest) {
  const t = text(lang), msg = kind === "unsubscribe" ? t.uDone : kind === "gone" ? t.gone : t.cDone;
  const more = latest && (kind === "confirm" || kind === "renew") ? `<p><a class="pp-btn" href="${pack.packPath(lang, latest.week)}">${esc(t.mSubject)}</a></p>` : "";
  return frame(lang, msg, `<main class="legal-content pp-action"><h1>${esc(msg)}</h1>${more}<p><a href="${lang === "en" ? "/" : `/${lang}/`}">lalabuba.com</a></p></main>`);
}
function privacyPage(lang) {
  const t = text(lang);
  return frame(lang, `${t.privacy}: ${t.formTitle}`, `<main class="legal-content"><h1>${esc(t.privacy)}</h1><h2>${esc(t.formTitle)}</h2>
  <p>${esc(t.pv)}</p><p><a href="/privacy">lalabuba.com/privacy</a></p></main>`);
}

module.exports = { MARK, withForm, formHtml, issuePage, issuePdf, actionPage, donePage, privacyPage };
