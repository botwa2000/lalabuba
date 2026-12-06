"use strict";
// Interactive Advent calendar (growth plan R1, 2026-12-04): one reviewed library
// picture behind each of 24 doors. Fixed list (not drawn from the gallery at
// runtime) so a door never changes picture between visits or deploys. All
// pictures are existing, reviewed library pictures (data/gallery.json, easy).
// Which doors are open is decided on the child's device by its local date and
// stored there (it's the feature itself); the server only serves the list.
const gallery = require("./gallery");

// [day, topic, subject, url]
const DOORS = [
  [1, "adventskalender", "advent wreath with four candles and pine branches", "/img/g/adventskalender-easy-1668680778.png"],
  [2, "adventskalender", "burning candle with holly leaves", "/img/g/adventskalender-easy-591952052.png"],
  [3, "schneemann", "happy snowman with scarf and top hat", "/img/g/schneemann-easy-415694242.png"],
  [4, "adventskalender", "cute penguin with a Christmas hat", "/img/g/adventskalender-easy-983674913.png"],
  [5, "nikolaus", "boot filled with nuts, apples and sweets", "/img/g/nikolaus-easy-1520148555.png"],
  [6, "nikolaus", "Saint Nicholas carrying a sack of gifts through the snow", "/img/g/nikolaus-easy-1841525269.png"],
  [7, "adventskalender", "Christmas cookies in star and heart shapes", "/img/g/adventskalender-easy-1051973782.png"],
  [8, "reindeer", "cute baby reindeer in the snow", "/img/g/reindeer-easy-1958305351.png"],
  [9, "adventskalender", "squirrel with a lantern in the snow", "/img/g/adventskalender-easy-466805292.png"],
  [10, "gingerbread", "gingerbread man with icing buttons", "/img/g/gingerbread-easy-1183450098.png"],
  [11, "winteranimals", "owl on a snowy branch", "/img/g/winteranimals-easy-556599161.png"],
  [12, "adventskalender", "Christmas star with sparkles", "/img/g/adventskalender-easy-983222933.png"],
  [13, "schneemann", "children building a snowman", "/img/g/schneemann-easy-247377502.png"],
  [14, "winteranimals", "polar bear cub on the ice", "/img/g/winteranimals-easy-714840745.png"],
  [15, "christmasangel", "little Christmas angel with wings and a halo", "/img/g/christmasangel-easy-32048323.png"],
  [16, "gingerbread", "gingerbread house with a candy roof", "/img/g/gingerbread-easy-1314972355.png"],
  [17, "winteranimals", "fox curled up in the snow", "/img/g/winteranimals-easy-63094087.png"],
  [18, "weihnachten", "Christmas bells with a ribbon bow", "/img/g/weihnachten-easy-1198060880.png"],
  [19, "christmasstar", "star lantern hanging in a window", "/img/g/christmasstar-easy-1743063291.png"],
  [20, "reindeer", "reindeer wearing a scarf and a Christmas hat", "/img/g/reindeer-easy-1318023883.png"],
  [21, "adventskalender", "wrapped present with a big bow", "/img/g/adventskalender-easy-331656546.png"],
  [22, "weihnachten", "Christmas stocking hanging on a fireplace", "/img/g/weihnachten-easy-1054957279.png"],
  [23, "santa", "Santa Claus flying his sleigh over the rooftops", "/img/g/santa-easy-1127386256.png"],
  [24, "weihnachten", "decorated Christmas tree with presents underneath", "/img/g/weihnachten-easy-1267667399.png"],
];
// Door 24's surprise: a second picture.
const BONUS = ["santa", "Santa Claus waving with a big smile", "/img/g/santa-easy-348542687.png"];

// Labels the gallery has no translation for yet.
const EXTRA_LABELS = {
  "boot filled with nuts, apples and sweets": {
    ru: "сапожок с орехами, яблоками и сладостями", fr: "botte remplie de noix, de pommes et de bonbons",
    es: "bota llena de nueces, manzanas y dulces", pt: "bota cheia de nozes, maçãs e doces",
    it: "stivale pieno di noci, mele e dolcetti", nl: "laars vol noten, appels en snoep",
    pl: "but pełen orzechów, jabłek i słodyczy", tr: "ceviz, elma ve şekerle dolu çizme",
    zh: "装满坚果、苹果和糖果的靴子", hi: "मेवे, सेब और मिठाइयों से भरा जूता",
  },
  "Saint Nicholas carrying a sack of gifts through the snow": {
    ru: "Святой Николай несёт мешок подарков по снегу", fr: "saint Nicolas portant un sac de cadeaux dans la neige",
    es: "San Nicolás con un saco de regalos en la nieve", pt: "São Nicolau carregando um saco de presentes na neve",
    it: "San Nicola con un sacco di regali nella neve", nl: "Sinterklaas met een zak cadeautjes in de sneeuw",
    pl: "Święty Mikołaj niesie worek prezentów przez śnieg", tr: "karda hediye çuvalı taşıyan Aziz Nikolaos",
    zh: "背着礼物袋走在雪中的圣尼古拉", hi: "बर्फ़ में उपहारों की थैली ले जाते संत निकोलस",
  },
};

function label(lang, subject) {
  const l = EXTRA_LABELS[subject]?.[lang] || gallery.subjectLabel(lang, subject) || subject;
  return l.charAt(0).toUpperCase() + l.slice(1);
}

const pic = (lang, [topic, subject, url]) => ({ url, subject, label: label(lang, subject), topic, difficulty: "easy" });

/** The 24 doors (+ door 24's bonus picture) with labels in `lang`. */
function doors(lang = "en") {
  return {
    doors: DOORS.map(([day, ...rest]) => ({ day, ...pic(lang, rest) })),
    bonus: pic(lang, BONUS),
  };
}

// Link texts for topic pages, 1 Dec – 6 Jan (UTC). linkHtml = the older in-content
// link (Christmas topics only; no longer rendered, kept for its tests).
const LINK_TEXT = {
  en: "Advent calendar: open a door and colour today's picture", de: "Adventskalender: Öffne ein Türchen und male das Bild von heute aus",
  ru: "Адвент-календарь: открой дверцу и раскрась картинку дня", fr: "Calendrier de l'Avent : ouvre une porte et colorie le dessin du jour",
  es: "Calendario de Adviento: abre una puerta y colorea el dibujo de hoy", pt: "Calendário do Advento: abra uma portinha e pinte o desenho de hoje",
  it: "Calendario dell'Avvento: apri una porticina e colora il disegno di oggi", nl: "Adventskalender: open een deurtje en kleur de plaat van vandaag",
  pl: "Kalendarz adwentowy: otwórz drzwiczki i pokoloruj dzisiejszy obrazek", tr: "Advent Takvimi: bir kapı aç ve bugünün resmini boya",
  zh: "降临节日历：打开一扇小门，给今天的画涂色", hi: "एडवेंट कैलेंडर: एक दरवाज़ा खोलो और आज की तस्वीर में रंग भरो",
};
function inSeason(d = new Date()) {
  const m = d.getUTCMonth(), day = d.getUTCDate();
  return m === 11 || (m === 0 && day <= 6);
}
function linkHtml(lang, topic, now = new Date()) {
  if (!inSeason(now) || (gallery.TOPIC_META[topic] || {}).season !== "christmas") return "";
  const text = LINK_TEXT[lang] || LINK_TEXT.en;
  return `<p class="lp-advent"><a href="/?advent=1" style="display:inline-block;padding:10px 18px;border-radius:50px;background:#2e7d32;color:#fff;font-weight:700;text-decoration:none">🎄 ${text} →</a></p>`;
}

// Topic pages, December placement (2026-12-06): the link sits in the page header
// (the .lp-hero block, under the main button) on EVERY topic page in season, not
// only on Christmas topics below the lead picture. `/?advent=1` opens the calendar
// (public/js/advent.js counts those doors as source "page").
function heroLinkHtml(lang) {
  const text = LINK_TEXT[lang] || LINK_TEXT.en;
  return `<p class="lp-advent-hero" style="margin:14px 0 0"><a href="/?advent=1" style="display:inline-block;max-width:100%;padding:10px 18px;border-radius:50px;background:#2e7d32;color:#fff;font-weight:700;line-height:1.3;text-decoration:none;box-shadow:0 3px 12px rgba(46,125,50,.3)">🎄 ${text} →</a></p>`;
}

/** Insert the Advent link at the end of the page header's inner block
 *  (<div class="lp-hero"><div class="lp-hero-inner">…</div></div>) in season.
 *  Returns the html unchanged outside the season or without a header. */
function withHeroLink(html, lang, now = new Date()) {
  if (!inSeason(now) || html.includes('class="lp-advent-hero"')) return html;
  const start = html.indexOf('<div class="lp-hero"');
  if (start === -1) return html;
  const end = html.indexOf('<div class="legal-content', start);
  if (end === -1) return html;
  const outerClose = html.lastIndexOf("</div>", end);
  const innerClose = html.lastIndexOf("</div>", outerClose - 1);
  if (innerClose <= start) return html;
  return html.slice(0, innerClose) + "  " + heroLinkHtml(lang) + "\n  " + html.slice(innerClose);
}

module.exports = { doors, linkHtml, withHeroLink, inSeason, DOORS, BONUS, LINK_TEXT };
