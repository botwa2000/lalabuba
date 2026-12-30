"use strict";
// Which seasonal theme the home screen, the finish card and the topic-page headers
// promote: "advent" (the Advent calendar), "winter" (the winter pictures) or null.
//
// By date (UTC), every year: first Advent Sunday (2027: 28 Nov) – 26 Dec = advent,
// 27 Dec – 28 Jan = winter. The config key `season_theme` overrides it without a
// deploy (picked up within a minute): auto (default) | advent | winter | off, e.g.
//   INSERT INTO config (key, value) VALUES ('season_theme', 'off')
//   ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW();
// Web (public/js/season.js) and app (≥ 1.0.35, season_service.dart) ask GET /api/season.
// Apps up to 1.0.34 decide by the device's date and show the calendar 1 Dec – 6 Jan;
// they still need GET /api/advent.
const db = require("./db");
const { topicPageUrl } = require("./topic-nav");
const seasonal = require("./seasonal-topics");

const MODES = ["auto", "advent", "winter", "off"];
const WINTER_TOPICS = ["winter", "schneemann", "winteranimals"];
let mode = "auto";

const iso = (d) => d.toISOString().slice(0, 10);

/** The 4th Sunday before Christmas Day. */
function firstAdvent(year) {
  const xmas = new Date(Date.UTC(year, 11, 25));
  const fourth = 25 - (xmas.getUTCDay() || 7); // Sunday before 25 Dec
  return new Date(Date.UTC(year, 11, fourth - 21));
}

function byDate(d) {
  const day = iso(d), md = day.slice(5);
  if (day >= iso(firstAdvent(d.getUTCFullYear())) && md <= "12-26") return "advent";
  if (md >= "12-27" || md <= "01-28") return "winter";
  return null;
}

function theme(now = new Date()) {
  if (mode === "off") return null;
  return mode === "auto" ? byDate(now) : mode;
}

async function refresh() {
  const v = await db.getConfig("season_theme", "auto");
  mode = MODES.includes(v) ? v : "auto";
  return mode;
}
function start() {
  const tick = () => refresh().catch((e) => console.error("[season]", e.message));
  tick();
  setInterval(tick, 60_000).unref();
}

// Second line of the winter banner: what is on the winter page.
const WINTER_LINE = {
  en: "Sledding, skating and snowflakes: pick a picture!", de: "Schlitten, Eislaufen, Schneeflocken: Such dir ein Bild aus!",
  fr: "Luge, patin à glace et flocons : choisis un dessin !", es: "Trineos, patinaje y copos de nieve: ¡elige un dibujo!",
  pt: "Trenós, patinação e flocos de neve: escolha um desenho!", ru: "Санки, коньки и снежинки: выбери картинку!",
  it: "Slitte, pattini e fiocchi di neve: scegli un disegno!", nl: "Sleeën, schaatsen en sneeuwvlokken: kies een plaat!",
  pl: "Sanki, łyżwy i płatki śniegu: wybierz obrazek!", tr: "Kızak, buz pateni ve kar taneleri: bir resim seç!",
  zh: "雪橇、滑冰、雪花：选一张图吧！", hi: "स्लेज, स्केटिंग और बर्फ़ के फाहे: कोई चित्र चुनो!",
};
function winter(lang) {
  const l = WINTER_LINE[lang] ? lang : "en";
  return { topic: "winter", emoji: "❄️", name: seasonal.TOPICS.winter.name[l], title: seasonal.TOPICS.winter.h1[l], line: WINTER_LINE[l], url: topicPageUrl(l, "winter") };
}

/** GET /api/season */
function info(lang = "en", now = new Date()) {
  const t = theme(now);
  return { theme: t, winter: t === "winter" ? winter(lang) : null };
}

const STYLE = "display:inline-block;max-width:100%;padding:10px 18px;border-radius:50px;color:#fff;font-weight:700;line-height:1.3;text-decoration:none;";
function heroLinkHtml(lang, topic, now) {
  const t = theme(now);
  if (t === "advent") {
    const { LINK_TEXT } = require("./advent");
    // `/?advent=1` opens the calendar (public/js/advent.js counts those doors as source "page").
    return `<p class="lp-season-hero" style="margin:14px 0 0"><a href="/?advent=1" style="${STYLE}background:#2e7d32;box-shadow:0 3px 12px rgba(46,125,50,.3)">🎄 ${LINK_TEXT[lang] || LINK_TEXT.en} →</a></p>`;
  }
  if (t === "winter" && topic !== "winter") {
    const w = winter(lang);
    return `<p class="lp-season-hero" style="margin:14px 0 0"><a href="${w.url}" style="${STYLE}background:#1565c0;box-shadow:0 3px 12px rgba(21,101,192,.3)">❄️ ${w.title} →</a></p>`;
  }
  return "";
}

/** Insert the theme's link at the end of a topic page's header
 *  (<div class="lp-hero"><div class="lp-hero-inner">…</div></div>), under the main
 *  button. Unchanged without a theme, on the winter page itself in winter, or
 *  without a header. */
function withHeroLink(html, lang, topic, now = new Date()) {
  if (html.includes('class="lp-season-hero"')) return html;
  const link = heroLinkHtml(lang, topic, now);
  const start = html.indexOf('<div class="lp-hero"');
  if (!link || start === -1) return html;
  const end = html.indexOf('<div class="legal-content', start);
  if (end === -1) return html;
  const outerClose = html.lastIndexOf("</div>", end);
  const innerClose = html.lastIndexOf("</div>", outerClose - 1);
  if (innerClose <= start) return html;
  return html.slice(0, innerClose) + "  " + link + "\n  " + html.slice(innerClose);
}

module.exports = { theme, info, withHeroLink, refresh, start, firstAdvent, WINTER_TOPICS, WINTER_LINE, _mode: (m) => { mode = m; } };
