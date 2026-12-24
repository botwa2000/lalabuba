"use strict";
// One strong "lead picture" per topic page (image search, 2026-12-03).
// Google Images sends 6× more impressions than web search, at positions 15–90.
// Each topic page now opens with one large, clean picture whose file name, alt text
// and heading are the exact phrase people search in Google Images
// (/img/p/choinka/choinka-kolorowanka.png, alt "Choinka kolorowanka"), plus the
// topic's other image-search phrases in the page text. The lead picture is not
// repeated in the grid below, and it has this one URL everywhere in that language
// (topic page, its picture page, image sitemap).
//
// LEAD: from Search Console (gsc_queries, image search, 90 days to 2026-12-02),
// the top phrase per topic page + picture pages that names the topic; `slug` picks
// the picture that matches the phrase (default: the topic's first easy picture).
// Topics without enough data fall back to "<topic> coloring page" in the language.
const gallery = require("./gallery");

// Lazy (topic-nav requires gallery) but memoised: these run per picture on every page
// render, and even a cached require() re-resolves the path (~1 ms on Windows; the
// topic page took 120 ms — scripts/test-gallery-cache.js budget is 40).
let _nav, _titles;
function nav() { return _nav || (_nav = require("./topic-nav")); }
function titles() { return _titles || (_titles = require("./title-overrides")); }

const LEAD = {
  // Christmas trees
  "de|christmastree": { term: "Weihnachtsbaum Ausmalbild", slug: "christmas-easy", also: ["Tannenbaum Ausmalbild", "Christbaum Ausmalbild", "Ausmalbilder Weihnachtsbaum"] },
  "pl|christmastree": { term: "choinka kolorowanka", slug: "christmas-easy", also: ["kolorowanka choinka", "choinka do kolorowania", "kolorowanki do druku choinka"] },
  "nl|christmastree": { term: "kerstboom kleurplaat", slug: "christmas-easy", also: ["kerstboom tekening", "kleurplaat kerstboom"] },
  "tr|christmastree": { term: "yılbaşı ağacı boyama", slug: "christmas-easy", also: ["yılbaşı ağacı boyama sayfası", "yılbaşı ağacı boyama pdf"] },
  "it|christmastree": { term: "albero di natale da colorare", slug: "christmas-easy", also: ["albero di natale con palline da colorare", "disegni di natale da colorare"] },
  "en|christmastree": { term: "christmas tree coloring page", slug: "christmas-easy", also: [] },
  // Gingerbread
  "it|gingerbread": { term: "pan di zenzero da colorare", slug: "gingerbread-easy", also: ["pan di zenzero disegno", "pan di zenzero disegno facile"] },
  "de|gingerbread": { term: "Ausmalbild Lebkuchen", slug: "gingerbread-easy", also: ["Lebkuchen Ausmalbilder", "Lebkuchenmann Ausmalbild", "Lebkuchen malen"] },
  "pl|gingerbread": { term: "kolorowanka piernik", slug: "gingerbread-easy", also: ["pierniczek kolorowanka", "piernikowy domek kolorowanka"] },
  "nl|gingerbread": { term: "peperkoek kleurplaat", slug: "gingerbread-easy", also: ["gingerbread kleurplaat", "peperkoek tekenen"] },
  "tr|gingerbread": { term: "kurabiye boyama", slug: "gingerbread-easy", also: ["zencefilli kurabiye boyama"] },
  // Robots, machines
  "tr|robot":      { term: "robot boyama", slug: "robot-easy", also: ["robot resmi boyama", "robot boyama sayfası", "robot boyamaları"] },
  "tr|excavator":  { term: "iş makinesi boyama", slug: "excavator-easy", also: ["dozer boyama", "kepçe boyama sayfası"] },
  "nl|motorcycle": { term: "kleurplaat crossmotor", slug: "dirt-easy", also: ["crossmotor kleurplaat", "kleurplaat motor"] },
  // Cars
  "en|car": { term: "car drawing easy", slug: "sporty-easy", also: ["car drawing", "car coloring pages"] },
  "tr|car": { term: "araba boyama", slug: "sporty-easy", also: ["yarış arabası boyama", "araba boyama sayfası", "zor araba boyama"] },
  "de|car": { term: "Auto Ausmalbild", slug: "sporty-easy", also: ["Auto Ausmalbilder", "Ausmalbild Abschleppwagen"] },
  "pl|car": { term: "kolorowanki samochody", slug: "sporty-easy", also: ["kolorowanka samochody", "laweta kolorowanka", "kamper kolorowanka"] },
  "it|car": { term: "macchinina da colorare", slug: "cartoon-easy", also: ["macchina da corsa da colorare", "macchina da colorare", "macchinina disegno"] },
  "nl|car": { term: "kleurplaat auto", slug: "sporty-easy", also: ["race auto kleurplaat", "kleurplaat jeep", "kleurplaat auto moeilijk"] },
  "fr|car": { term: "coloriage voiture", slug: "sporty-easy", also: ["dessin voiture difficile"] },
  "ru|car": { term: "гоночная машина раскраска", slug: "sporty-easy", also: ["раскраска сложная машина", "внедорожник раскраска"] },
  "pt|car": { term: "guincho para colorir", slug: "tow-easy", also: ["jipe para colorir", "carro de corrida para colorir"] },
  // Santa, angels, advent
  "it|santa": { term: "disegni di babbo natale", slug: "santa-easy", also: ["babbo natale da colorare", "disegni natale da colorare"] },
  "de|santa": { term: "Weihnachtsmann Ausmalbild", slug: "santa-easy", also: ["Weihnachtsmann Ausmalbild kostenlos"] },
  "pl|santa": { term: "mikołaj w saniach kolorowanka", slug: "santa-easy-2", also: ["mikołaj kolorowanka", "mikołaj w saniach rysunek"] },
  "en|santa": { term: "santa claus coloring pages", slug: "santa-easy", also: ["easy santa claus coloring pages"] },
  "nl|santa": { term: "kerstman kleurplaat", slug: "santa-easy", also: ["kerstman kleurplaat makkelijk", "kerstman tekening makkelijk"] },
  "pt|santa": { term: "papai noel no trenó para colorir", slug: "santa-easy-2", also: ["trenó do papai noel para colorir"] },
  "it|christmasangel": { term: "angelo di natale da colorare", slug: "little-easy", also: ["angioletto da colorare", "angioletti di natale da colorare"] },
  "de|christmasangel": { term: "Weihnachtsengel Ausmalbild", slug: "little-easy", also: ["Ausmalbilder Weihnachtsengel", "Weihnachtsengel zum Ausmalen"] },
  "pt|adventskalender": { term: "coroa do advento para colorir", slug: "advent-easy", also: ["velas do advento para colorir"] },
  "nl|adventskalender": { term: "adventskrans kleurplaat", slug: "advent-easy", also: ["kleurplaat adventskrans", "advent kaarsen kleurplaat"] },
  // Seasons 2027 (2026-12-24): the searched phrase from day one, before Google indexes the page.
  "tr|winter": { slug: "cozy-easy", term: "kış boyama", also: ["kış mevsimi boyama", "kış boyama sayfası", "kar tanesi boyama"] },
  "de|winter": { slug: "cozy-easy", term: "Winter Ausmalbild", also: ["Ausmalbilder Winter", "Winterbilder zum Ausmalen"] },
  "nl|winter": { slug: "cozy-easy", term: "kleurplaat winter", also: ["winter kleurplaat", "kleurplaat winter makkelijk"] },
  "tr|ramadan": { slug: "mosque-easy", term: "ramazan boyama", also: ["ramazan boyama sayfası", "ramazan bayramı boyama", "ramazan davulcusu boyama"] },
  "de|ramadan": { slug: "mosque-easy", term: "Ramadan Ausmalbild", also: ["Ausmalbilder Ramadan", "Zuckerfest Ausmalbilder"] },
  "nl|ramadan": { slug: "mosque-easy", term: "ramadan kleurplaat", also: ["kleurplaat ramadan", "Suikerfeest kleurplaat"] },
  "tr|childrensday": { slug: "children-medium-2", term: "23 Nisan boyama", also: ["23 Nisan boyama sayfası", "23 Nisan Çocuk Bayramı boyama"] },
  "tr|valentine": { term: "sevgililer günü boyama", also: ["kalp boyama", "sevgililer günü boyama sayfası"] },
  "de|carnival": { term: "Fasching Ausmalbild", also: ["Ausmalbilder Fasching", "Karneval Ausmalbilder", "Faschingsmaske Ausmalbild"] },
  "de|easter": { term: "Ostern Ausmalbild", also: ["Ausmalbilder Ostern", "Osterhase Ausmalbild", "Osterei Ausmalbild"] },
  "nl|easter": { term: "kleurplaat pasen", also: ["pasen kleurplaat", "paashaas kleurplaat"] },
  // Cats, princesses
  "tr|cat":      { term: "kedi boyama", slug: "cat-easy-6", also: ["kedi boyama zor"] },
  "tr|princess": { term: "prenses boyama", slug: "princess-easy-2", also: ["prenses boyama zor", "prenses şato boyama"] },
};

// Caption under the lead picture: what it is + what you can do, then the other
// phrases people search for this topic.
const TEXT = {
  en: { lead: "free to print or color online with one tap.", also: "Also searched as", print: "Print" },
  de: { lead: "kostenlos ausdrucken oder mit einem Tippen online ausmalen.", also: "Auch gesucht als", print: "Drucken" },
  fr: { lead: "gratuit à imprimer ou à colorier en ligne d'un geste.", also: "Aussi recherché", print: "Imprimer" },
  es: { lead: "gratis para imprimir o colorear online con un toque.", also: "También buscado como", print: "Imprimir" },
  pt: { lead: "grátis para imprimir ou colorir online com um toque.", also: "Também procurado como", print: "Imprimir" },
  ru: { lead: "бесплатно распечатать или раскрасить онлайн одним касанием.", also: "Также ищут", print: "Печать" },
  it: { lead: "gratis da stampare o da colorare online con un tocco.", also: "Cercato anche come", print: "Stampa" },
  nl: { lead: "gratis printen of met één tik online kleuren.", also: "Ook gezocht als", print: "Printen" },
  pl: { lead: "za darmo do druku albo do kolorowania online jednym kliknięciem.", also: "Szukane też jako", print: "Drukuj" },
  tr: { lead: "ücretsiz yazdır ya da tek dokunuşla online boya.", also: "Diğer aramalar", print: "Yazdır" },
  zh: { lead: "免费打印，或一键在线涂色。", also: "相关搜索", print: "打印" },
  hi: { lead: "मुफ़्त प्रिंट करें या एक टैप में ऑनलाइन रंग भरें।", also: "यह भी खोजा गया", print: "प्रिंट" },
};

const CYR = { а:"a",б:"b",в:"v",г:"g",д:"d",е:"e",ё:"e",ж:"zh",з:"z",и:"i",й:"y",к:"k",л:"l",м:"m",н:"n",о:"o",п:"p",р:"r",с:"s",т:"t",у:"u",ф:"f",х:"kh",ц:"ts",ч:"ch",ш:"sh",щ:"shch",ъ:"",ы:"y",ь:"",э:"e",ю:"yu",я:"ya" };

/** ASCII file name for a phrase ("yılbaşı ağacı boyama" → "yilbasi-agaci-boyama"), or null. */
function fileSlug(phrase) {
  const s = String(phrase || "").toLowerCase()
    .replace(/ı/g, "i").replace(/ł/g, "l").replace(/ß/g, "ss")
    .replace(/[а-яё]/g, (c) => CYR[c] ?? c)
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return s.length >= 3 ? s : null;            // zh/hi phrases → null (keep the default URL)
}

const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const lastSeg = (u) => u.split("/").filter(Boolean).pop();
const extOf = (url) => (/\.(jpe?g|png)$/i.exec(url || "") || [, "png"])[1].toLowerCase();

function findEntry(topicImages, slug) {
  for (const d of ["easy", "medium", "hard"]) {
    const e = (topicImages[d] || []).find((x) => x.slug === slug);
    if (e) return { entry: e, difficulty: d };
  }
  return null;
}
function firstEntry(topicImages) {
  for (const d of ["easy", "medium", "hard"]) {
    const e = (topicImages[d] || []).find((x) => x.slug && x.url);
    if (e) return { entry: e, difficulty: d };
  }
  return null;
}

/**
 * The lead picture of `topic` on its `lang` page:
 * { entry, difficulty, term, also, alt, src | null } or null (no page / no pictures).
 * src is the descriptive URL named after the phrase; null → keep the default URL.
 */
function lead(lang, topic, topicImages = gallery.getAllForTopic(topic)) {
  const page = nav().topicPageUrl(lang, topic);
  if (!page) return null;
  const cfg = LEAD[`${lang}|${topic}`];
  const pick = (cfg?.slug && findEntry(topicImages, cfg.slug)) || firstEntry(topicImages);
  if (!pick) return null;
  let term = cfg?.term;
  if (!term) {
    const one = titles().ONE[lang];
    const name = nav().topicDisplayName(lang, topic);
    term = one ? one(name) : name;
  }
  const t = lastSeg(page);
  let f = fileSlug(term);
  if (f === t) f = null;
  return {
    ...pick, term, also: cfg?.also || [], alt: cap(term),
    src: f ? `/img/p/${t}/${f}.${extOf(pick.entry.url)}` : null,
  };
}

/** Lead-picture URL for `entry` on the `lang` page of `topic`, or null when it is not the lead. */
function leadUrlFor(lang, topic, entry) {
  if (!entry?.slug) return null;
  const l = lead(lang, topic);
  return l && l.src && l.entry.slug === entry.slug ? l.src : null;
}

/** The library entry behind a lead-picture file name in topic slug `topicSlug`, or null. */
function resolveLead(topicSlug, file) {
  const { topicPageUrl, PAGE_LANGS } = nav();
  for (const topic of gallery.TOPICS) {
    for (const lang of PAGE_LANGS) {
      const u = topicPageUrl(lang, topic);
      if (!u || lastSeg(u) !== topicSlug) continue;
      const l = lead(lang, topic);
      if (l?.src && l.src === `/img/p/${topicSlug}/${file}`) return l.entry;
    }
  }
  return null;
}

/** The lead block that opens a topic page (above the grid). */
function sectionHtml(lang, topic, topicImages, { basePath, colorHref, esc, pictureSize }) {
  const l = lead(lang, topic, topicImages);
  if (!l) return { html: "", lead: null };
  const T = TEXT[lang] || TEXT.en;
  const src = l.src || l.entry.url;
  const z = pictureSize(l.entry.url) || { w: 1024, h: 1024 };
  const color = colorHref(l.entry, l.difficulty);
  const page = basePath && l.entry.slug ? `${basePath}${l.entry.slug}/` : null;
  const alt = esc(l.alt);
  const also = l.also.length ? ` <span class="lp-lead-also">${esc(T.also)}: ${l.also.map(esc).join(", ")}.</span>` : "";
  const colorLabel = require("./landing").strings(lang).colorThis;
  const html = `<section class="lp-section lp-lead">
    <style>.lp-lead{text-align:center}.lp-lead-img{display:block;max-width:640px;margin:0 auto}.lp-lead-img img{display:block;width:100%;height:auto;border-radius:16px;background:#fff;box-shadow:0 2px 12px rgba(0,0,0,.08)}.lp-lead h2{margin:.25rem 0 .75rem}.lp-lead-text{max-width:640px;margin:.75rem auto 0;line-height:1.5}.lp-lead-also{display:block;margin-top:.35rem;opacity:.8;font-size:.92em}.lp-lead-actions{display:flex;flex-wrap:wrap;gap:.75rem;justify-content:center;align-items:center;margin-top:.75rem}.lp-lead-print{font-weight:600}</style>
    <h2 class="section-heading">${alt}</h2>
    <a href="${esc(color)}" class="lp-lead-img" rel="nofollow" aria-label="${esc(colorLabel)} ${alt}"><img src="${src}" alt="${alt}" title="${alt}" width="${z.w}" height="${z.h}" loading="eager" fetchpriority="high"/></a>
    <p class="lp-lead-text">${page ? `<a href="${page}"><strong>${alt}</strong></a>` : `<strong>${alt}</strong>`} — ${esc(T.lead)}${also}</p>
    <div class="lp-lead-actions">
      <a href="${esc(color)}" class="lp-cta" rel="nofollow">✏️ ${esc(colorLabel)}</a>${page ? `
      <a href="${page}print" class="lp-lead-print" target="_blank" rel="nofollow noopener" data-track="print">🖨️ ${esc(T.print)}</a>` : ""}
    </div>
  </section>`;
  return { html, lead: l };
}

module.exports = { LEAD, lead, leadUrlFor, resolveLead, sectionHtml, fileSlug };
