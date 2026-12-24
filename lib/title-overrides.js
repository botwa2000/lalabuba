"use strict";
// Search-snippet rewrites for the pages Google shows most (growth plan L1b, 2026-11-22).
// Source: the 30 pages with the most impressions over 30 days in Search Console, each
// rewritten in its own language to lead with the query people actually searched
// ("zor araba boyama", "laweta kolorowanka", "ausmalbild abschleppwagen"), then
// "free printable / print or colour online". Titles ≤ 60 chars, descriptions ≤ 155.
// Before/after + CTR are logged in docs/GROWTH-PLAN.md; re-measured at CP2.
// Applied centrally by serveHtml (server.js) to <title>, meta description and og:*.

const O = {
  // ── Türkçe ──
  "/boyama-sayfalari/roket/": ["Roket Boyama Sayfaları — Ücretsiz Yazdır veya Online Boya",
    "Ücretsiz roket boyama sayfaları: yazdır ya da hemen online boya. Kolay, orta ve zor seviye uzay temalı resimler. Kayıt gerekmez."],
  "/boyama-sayfalari/unicorn/": ["Tek Boynuzlu At Boyama — Ücretsiz Yazdır veya Online Boya",
    "Ücretsiz tek boynuzlu at (unicorn) boyama sayfaları: yazdır ya da online boya. Kolay, orta ve zor seviye. Kayıt gerekmez."],
  "/boyama-sayfalari/unicorn/unicorn-hard/": ["Zor Unicorn Boyama: Tek Boynuzlu At — Ücretsiz Yazdır",
    "Zor unicorn boyama sayfası: gökkuşağının üzerinden atlayan tek boynuzlu at, detaylı çizim. Ücretsiz yazdır ya da online boya."],
  "/boyama-sayfalari/kedi/": ["Kedi Boyama Sayfaları — Ücretsiz Yazdır veya Online Boya",
    "Ücretsiz kedi boyama: sevimli yavru kediler ve oyuncu kediler. Kolay, orta ve zor seviye; yazdır ya da online boya, kayıt gerekmez."],
  "/boyama-sayfalari/dinozor/t-rex-medium/": ["Yavru T-Rex (Orta) — Ücretsiz Yazdır, Online Boya",
    "Sevimli yavru T-Rex resmi, orta seviye. Hemen yazdır ya da tarayıcıda online boya — kayıt gerekmez."],
  "/boyama-sayfalari/ejderha/dragon-hard-7/": ["Zor Ejderha Boyama (Dragon) — Ücretsiz Yazdır, Online Boya",
    "Zor ejderha boyama sayfası: küçük, dost canlısı ejderha, detaylı çizim. Ücretsiz yazdır ya da online boya — kayıt gerekmez."],
  // 2026-12-03 competing "zor araba boyama": the topic page wins, hard pictures no longer lead with it.
  "/boyama-sayfalari/araba/": ["Zor Araba Boyama Sayfaları — Kolay da Var, Ücretsiz Yazdır",
    "Zor araba boyama ve kolay araba boyama sayfaları: yarış arabası, çekici, arazi aracı, canavar kamyon. Ücretsiz yazdır ya da online boya."],
  "/boyama-sayfalari/araba/sporty-hard/": ["Yarış Arabası Boyama (Zor) — Ücretsiz Yazdır, Online Boya",
    "Ücretsiz yarış arabası boyama sayfası: çizgili, rüzgârlıklı yarış arabası, ince detaylı. Yazdır ya da online boya. Büyük çocuklar için."],
  "/boyama-sayfalari/araba/off-road-hard/": ["Ormanda Arazi Aracı (Zor) — Ücretsiz Yazdır, Online Boya",
    "Ormanda arazi aracı, zor seviye ve ince detaylı çizim. Ücretsiz yazdır ya da online boya. Büyük çocuklar için."],
  "/boyama-sayfalari/araba/cartoon-hard/": ["Neşeli Araba (Zor) — Ücretsiz Yazdır, Online Boya",
    "Kocaman tekerlekli neşeli araba, zor seviye detaylı çizim. Ücretsiz yazdır ya da online boya — kayıt gerekmez."],
  "/boyama-sayfalari/araba/off-road-easy/": ["Arazi Arabası Boyama (Kolay) — Ücretsiz Yazdır, Online Boya",
    "Kolay arazi arabası boyama: ormanda off road araç, kalın çizgiler, küçük çocuklar için. Ücretsiz yazdır ya da online boya."],
  "/boyama-sayfalari/araba/tow-medium/": ["Çekici Boyama Sayfası (Orta) — Ücretsiz Yazdır, Online Boya",
    "Ücretsiz çekici boyama sayfası: küçük arabayı çeken çekici, orta seviye. Hemen yazdır ya da online boya — kayıt gerekmez."],
  "/boyama-sayfalari/araba/convertible-hard/": ["Üstü Açık Araba Boyama (Zor) — Ücretsiz Yazdır, Online Boya",
    "Ücretsiz üstü açık araba boyama: deniz kenarında cabrio araba, zor seviye detaylı çizim. Yazdır ya da online boya — kayıt gerekmez."],
  // 2026-12-03 competing "canavar kamyon boyama": monster-medium wins, easy links to it.
  "/boyama-sayfalari/araba/monster-easy/": ["Monster Truck Boyama (Kolay) — Dev Tekerlekli, Ücretsiz",
    "Kolay monster truck: dev tekerlekli araç, kalın çizgiler. Ücretsiz yazdır ya da online boya — küçük çocuklar için."],
  "/boyama-sayfalari/araba/monster-medium/": ["Canavar Kamyon Boyama (Orta) — Ücretsiz Yazdır, Online Boya",
    "Ücretsiz canavar kamyon boyama (canavar araba): dev tekerlekli monster truck, orta seviye. Yazdır ya da online boya — kayıt gerekmez."],
  // 2026-12-24 competing pages, one target per term (lib/seo-clusters.js):
  // targets lead with the term, the other pages say what the picture shows.
  "/boyama-sayfalari/ejderha/": ["Ejderha Boyama Sayfaları — Ücretsiz Yazdır veya Online Boya",
    "Ücretsiz ejderha boyama sayfaları: sevimli yavru ejderha, ateş püskürten ve uçan ejderhalar. Kolay, orta ve zor; yazdır ya da online boya."],
  "/boyama-sayfalari/sato/": ["Şato Boyama Sayfaları — Ücretsiz Yazdır veya Online Boya",
    "Ücretsiz şato boyama sayfaları: masal şatosu, şövalye kalesi, prenses şatosu ve kumdan kale. Kolay, orta ve zor; yazdır ya da online boya."],
  "/boyama-sayfalari/itfaiye/": ["İtfaiye Boyama: İtfaiye Arabası ve İtfaiyeci — Ücretsiz",
    "Ücretsiz itfaiye boyama sayfaları: merdivenli itfaiye aracı, hortumlu itfaiyeciler, itfaiye istasyonu. Yazdır ya da online boya, kayıt gerekmez."],
  "/boyama-sayfalari/dinozor/t-rex-easy/": ["T-Rex Boyama Sayfası (Kolay) — Ücretsiz Yazdır, Online Boya",
    "Ücretsiz t rex boyama sayfası: sevimli yavru T-Rex, kalın çizgiler, küçük çocuklar için. Hemen yazdır ya da online boya — kayıt gerekmez."],
  "/boyama-sayfalari/yilbasi/christmas-easy-3/": ["Yılbaşı Çorabı Boyama (Kolay) — Ücretsiz PDF ve Online",
    "Ücretsiz yılbaşı çorabı boyama sayfası: şömineye asılı çorap, kalın çizgiler. Yazdır ya da tek dokunuşla online boya, kayıt gerekmez."],
  "/boyama-sayfalari/yilbasi/christmas-hard-2/": ["Yılbaşı Boyama Zor: Ağaç ve Hediyeler — Ücretsiz Yazdır",
    "Zor yılbaşı boyama sayfası: altında hediyeler olan süslü ağaç, ince detaylı. Ücretsiz yazdır ya da online boya. Büyük çocuklar için."],
  "/boyama-sayfalari/sato/princess-hard/": ["Prenses Şato Boyama (Zor) — Ücretsiz Yazdır, Online Boya",
    "Ücretsiz prenses şato boyama sayfası: bayraklı ve bahçeli prenses şatosu, ince detaylı. Yazdır ya da online boya — kayıt gerekmez."],
  "/disegni-da-colorare/renna/reindeer-hard/": ["Renna Disegno Difficile da Colorare — Gratis da Stampare",
    "Renna disegno difficile da colorare: grandi corna e campanelli, tanti dettagli. Stampalo gratis o coloralo online, senza registrazione."],
  "/kleurplaten/draak/dragon-hard/": ["Kleurplaat Draak Moeilijk — Gratis Printen of Online",
    "Moeilijke kleurplaat draak: een opgerolde slapende draak met veel details. Gratis printen of online kleuren, zonder account."],
  // ── Deutsch ──
  "/de/ausmalbilder/": ["KI Ausmalbild Generator – Malvorlagen kostenlos erstellen",
    "Ausmalbild erstellen mit KI: Wort eingeben, kostenlose Malvorlage bekommen. Sofort ausdrucken oder online ausmalen – ohne Anmeldung."],
  "/de/ausmalbilder/katze/": ["Ausmalbilder Katzen kostenlos – drucken oder online malen",
    "Katzen Ausmalbilder kostenlos: süße Kätzchen und verspielte Katzen zum Ausdrucken oder online Ausmalen. Einfach, mittel, schwer."],
  "/de/ausmalbilder/rakete/": ["Rakete Ausmalbild kostenlos – drucken oder online malen",
    "Raketen Ausmalbilder kostenlos: Raketen, Planeten und Astronauten zum Ausdrucken oder online Ausmalen. Einfach, mittel und schwer."],
  "/de/ausmalbilder/drache/": ["Drachen Ausmalbilder kostenlos – drucken oder online malen",
    "Drachen Ausmalbilder kostenlos: von Baby-Drachen bis Feuerdrachen, zum Ausdrucken oder online Ausmalen. Einfach, mittel und schwer."],
  "/de/ausmalbilder/prinzessin/": ["Prinzessin Ausmalbild kostenlos – drucken oder online malen",
    "Prinzessin Ausmalbilder kostenlos: Schloss, Krone und Zauberstab. Als Arbeitsblatt ausdrucken oder online ausmalen – ohne Anmeldung."],
  "/de/ausmalbilder/auto/tow-easy/": ["Ausmalbild Abschleppwagen (einfach) – kostenlos ausdrucken",
    "Abschleppwagen Ausmalbild kostenlos: Abschleppwagen mit kleinem Auto, einfach für Kleine. Ausdrucken oder online ausmalen."],
  // ── 2026-12-03 "ranks but no clicks" rewrites (position 1–2, 0 clicks in 28 days) ──
  "/de/ausmalbilder/lebkuchen/": ["Lebkuchen Ausmalbilder: Lebkuchenmann & Lebkuchenhaus gratis",
    "Lebkuchen Ausmalbilder kostenlos: Lebkuchenmann, Lebkuchenhaus, Lebkuchenfamilie und ein Blech voll Plätzchen. Ausdrucken oder online ausmalen."],
  "/boyama-sayfalari/melek/": ["Melek Boyama: Yılbaşı Meleği, Arp ve Yıldız — Ücretsiz",
    "Melek boyama sayfaları: bulutta arp çalan melek, mum tutan melek, yıldız taşıyan melekler. Kolay ve zor; ücretsiz yazdır ya da online boya."],
  "/boyama-sayfalari/zencefilli-kurabiye/": ["Kurabiye Adam Boyama: Zencefilli Kurabiye ve Ev — Ücretsiz",
    "Kurabiye adam boyama sayfaları: zencefilli kurabiye adam, kurabiye ev ve tepsi dolusu kurabiye. Kolay ve zor; ücretsiz yazdır ya da online boya."],
  "/disegni-da-colorare/auto/tow-easy/": ["Macchinina Disegno Semplice da Colorare — Gratis da Stampare",
    "Disegno semplice di una macchinina trainata dal carro attrezzi, linee grandi per i più piccoli. Stampalo gratis o coloralo online."],
  "/disegni-da-colorare/auto/tow-hard/": ["Carro Attrezzi da Colorare (Difficile) — Gratis da Stampare",
    "Carro attrezzi che traina un'auto, livello difficile con tanti dettagli. Stampalo gratis o coloralo online, senza registrazione."],
  // ── Polski ──
  "/kolorowanki/samochod/": ["Kolorowanki Samochody — Darmowe do Druku i Online",
    "Darmowe kolorowanki samochody do druku: wyścigówka, laweta, kamper, terenówka. Wydrukuj albo koloruj online — bez rejestracji."],
  // 2026-12-03 rewrite: rank 1.0–1.3 for "laweta kolorowanka", 0 clicks in 28 days.
  "/kolorowanki/samochod/tow-easy/": ["Laweta Kolorowanka do Druku — Łatwa, za Darmo, A4",
    "Kolorowanka laweta za darmo: duża laweta z autkiem na holu, grube linie dla przedszkolaka. Wydrukuj w A4 albo koloruj online jednym kliknięciem."],
  "/kolorowanki/samochod/camper-hard/": ["Kamper Kolorowanka (Trudna) — Darmowa do Druku i Online",
    "Darmowa kolorowanka kamper: kamper nad jeziorem, trudny poziom z wieloma detalami. Wydrukuj albo koloruj online — bez rejestracji."],
  // ── Русский ──
  "/raskraski/rusalka/": ["Раскраска Русалка — распечатать бесплатно или онлайн",
    "Раскраски русалки для детей: бесплатно распечатать или раскрасить онлайн. Лёгкие, средние и сложные картинки, без регистрации."],
  // ── Italiano ──
  "/disegni-da-colorare/auto/cartoon-hard/": ["Macchinina da Colorare (Difficile) — Gratis da Stampare",
    "Disegno macchinina da colorare gratis: macchinina allegra con ruote grandi, livello difficile. Stampa o colora online."],
  // ── Nederlands ──
  "/kleurplaten/auto/": ["Kleurplaat Auto — Gratis Kleurplaten Printen of Online",
    "Gratis auto kleurplaten: raceauto, takelwagen, camper, jeep en monstertruck. Printen of online kleuren, zonder account."],
  "/kleurplaten/auto/off-road-easy/": ["Kleurplaat Jeep — Gratis Printen of Online Kleuren",
    "Gratis kleurplaat jeep: een jeep in de jungle, makkelijk voor kleuters. Print hem uit of kleur online — zonder account."],
  // ── English ──
  "/en/coloring-pages/dinosaur/": ["Dinosaur Coloring Pages — Free Printable or Color Online",
    "Free printable dinosaur coloring pages for kids: T-Rex, Triceratops, Brachiosaurus and more. Print or color online, no sign-up."],
  "/en/coloring-pages/cat/": ["Cat Coloring Pages — Free Printable or Color Online",
    "Free printable cat coloring pages for kids: fluffy kittens and playful cats. Print or color online — easy, medium and hard."],
};

// ── Christmas & winter pages (CP1+, 2026-11-28) ──
// Search Console 11-01→11-28: these pages rank at position 1–2.5 with 0 clicks
// (lebkuchen 1.9, pan-di-zenzero 2.4, angelo-di-natale 1.9) and get 10× more
// Google Images impressions than web ones. Titles now lead with the searched
// "<topic> coloring pages", then "free printable PDF + color online" (the
// 17-page Christmas pack PDF is linked from every one of these pages).
// Generated per language from lib/seasonal-topics.js; hand-written L1b
// entries above win.
const PACK_PAGES = 17;
const SEP = { de: " – " };
// Plural "coloring pages" lead per language = the form people search.
const MANY = {
  en: (n, h1) => h1 || `${n} Coloring Pages`,
  de: (n) => `Ausmalbilder ${n}`,
  it: (n) => `${n} da colorare`,
};
// Singular "coloring page" form, for picture pages.
const ONE = {
  en: (n) => `${n} Coloring Page`, de: (n) => `${n} Ausmalbild`, fr: (n) => `Coloriage ${n}`,
  es: (n) => `${n} para colorear`, pt: (n) => `${n} para colorir`, ru: (n) => `Раскраска ${n}`,
  it: (n) => `${n} da colorare`, nl: (n) => `Kleurplaat ${n}`, pl: (n) => `Kolorowanka ${n}`,
  tr: (n) => `${n} Boyama`, zh: (n) => `${n}涂色页`, hi: (n) => `${n} रंग भरने का चित्र`,
};
// Longest first; the first that keeps the title ≤ 60 chars is used.
const SUFFIX = {
  en: ["Free Printable PDF & Color Online", "Free PDF & Color Online", "Free PDF"],
  de: ["kostenlos als PDF & online ausmalen", "gratis PDF & online malen", "gratis PDF"],
  fr: ["PDF gratuit à imprimer ou en ligne", "PDF gratuit et en ligne", "PDF gratuit"],
  es: ["PDF gratis para imprimir y online", "PDF gratis y online", "PDF gratis"],
  pt: ["PDF grátis para imprimir e online", "PDF grátis e online", "PDF grátis"],
  ru: ["распечатать PDF бесплатно или онлайн", "PDF бесплатно и онлайн", "PDF бесплатно"],
  it: ["PDF gratis da stampare e online", "PDF gratis e online", "PDF gratis"],
  nl: ["gratis PDF printen of online kleuren", "gratis PDF en online", "gratis PDF"],
  pl: ["darmowy PDF do druku i online", "PDF do druku i online", "PDF do druku"],
  tr: ["Ücretsiz PDF Yazdır veya Online Boya", "Ücretsiz PDF ve Online", "Ücretsiz PDF"],
  zh: ["免费PDF打印或在线涂色", "免费PDF"],
  hi: ["मुफ़्त PDF प्रिंट करें या ऑनलाइन रंग भरें", "मुफ़्त PDF और ऑनलाइन", "मुफ़्त PDF"],
};
const DESC = {
  en: (l) => `${l}: download the free ${PACK_PAGES}-page Christmas PDF, print single pictures or color online with one tap. Easy to hard, no sign-up.`,
  de: (l) => `${l} kostenlos: ${PACK_PAGES} Weihnachtsbilder als PDF ausdrucken oder online ausmalen. Einfach bis schwer, ohne Anmeldung.`,
  fr: (l) => `${l} gratuit : PDF de Noël de ${PACK_PAGES} pages à imprimer, ou colorie en ligne d'un geste. Facile à difficile, sans inscription.`,
  es: (l) => `${l}: PDF de Navidad gratis de ${PACK_PAGES} páginas para imprimir, o colorea online con un toque. Sin registro.`,
  pt: (l) => `${l}: PDF de Natal grátis com ${PACK_PAGES} páginas para imprimir, ou pinte online com um toque. Sem cadastro.`,
  ru: (l) => `${l}: бесплатный новогодний PDF на ${PACK_PAGES} страниц для печати или раскраска онлайн. Без регистрации.`,
  it: (l) => `${l}: PDF di Natale gratis di ${PACK_PAGES} pagine da stampare, o colora online con un tocco. Senza registrazione.`,
  nl: (l) => `${l}: gratis kerst-PDF met ${PACK_PAGES} pagina's om te printen, of kleur online met één tik. Zonder account.`,
  pl: (l) => `${l}: darmowy świąteczny PDF z ${PACK_PAGES} stronami do druku albo kolorowanie online. Bez rejestracji.`,
  tr: (l) => `${l}: ${PACK_PAGES} sayfalık ücretsiz yılbaşı PDF'ini indir, tek resim yazdır ya da tek dokunuşla online boya. Kolaydan zora, kayıt gerekmez.`,
  zh: (l) => `${l}：免费下载${PACK_PAGES}页圣诞PDF，单张打印，或一键在线涂色。从简单到困难，无需注册。`,
  hi: (l) => `${l}: ${PACK_PAGES} पेज की मुफ़्त क्रिसमस PDF डाउनलोड करें, प्रिंट करें या एक टैप में ऑनलाइन रंग भरें। बिना साइन-अप।`,
};
const MAX_TITLE = 60, MAX_DESC = 155;
const len = (s) => [...s].length;

/** Title "<lead> — <suffix>" with the longest suffix that fits in 60 chars. */
function fitTitle(lang, leads) {
  const sep = SEP[lang] || " — ";
  for (const lead of leads) for (const suf of SUFFIX[lang]) {
    const t = `${lead}${sep}${suf}`;
    if (len(t) <= MAX_TITLE) return t;
  }
  return leads[leads.length - 1];
}
function fitDesc(lang, leads) {
  for (const lead of leads) { const d = DESC[lang](lead); if (len(d) <= MAX_DESC) return d; }
  return DESC[lang](leads[leads.length - 1]);
}

/** Title + description for a Christmas/winter topic page. */
function seasonalTopic(lang, name, h1) {
  if (!SUFFIX[lang]) return null;
  const lead = (MANY[lang] || ((n, h) => h || n))(name, h1);
  return { title: fitTitle(lang, [lead]), desc: fitDesc(lang, [lead]) };
}

/** Title + description for one picture of a Christmas/winter topic. */
function seasonalPicture(lang, { subject, diff, topicName }) {
  if (!SUFFIX[lang]) return null;
  const d = String(diff || "").replace(/[\u{1F31F}\u2B50]/gu, "").trim();
  const one = ONE[lang];
  const leads = [`${one(subject)} (${d})`, `${one(topicName)} (${d})`];
  return { title: fitTitle(lang, leads), desc: fitDesc(lang, leads) };
}

// Built once on first use (topic-nav requires gallery, which is heavier to load).
let seasonal = null;
function seasonalOverrides() {
  if (seasonal) return seasonal;
  seasonal = {};
  try {
    const { TOPICS } = require("./seasonal-topics");
    const { TOPIC_META } = require("./gallery");
    const { topicPageUrl } = require("./topic-nav");
    for (const [id, tp] of Object.entries(TOPICS)) {
      if (TOPIC_META[id]?.season !== "christmas") continue;
      for (const lang of Object.keys(SUFFIX)) {
        const url = topicPageUrl(lang, id);
        const o = url && seasonalTopic(lang, tp.name[lang], tp.h1[lang]);
        if (o) seasonal[url] = [o.title, o.desc];
      }
    }
    // German-only Christmas page (no seasonal-topics row).
    const nik = topicPageUrl("de", "nikolaus");
    if (nik) { const o = seasonalTopic("de", "Nikolaus"); seasonal[nik] = [o.title, o.desc]; }
  } catch (e) {
    console.error("[title-overrides] seasonal:", e.message);
  }
  return seasonal;
}

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

function normPath(url) {
  let p = String(url || "").split(/[?#]/)[0];
  try { p = decodeURIComponent(p); } catch { /* keep raw */ }
  return p.endsWith("/") ? p : p + "/";
}

function forPath(url) {
  const p = normPath(url);
  const o = O[p] || seasonalOverrides()[p];
  return o ? { title: o[0], desc: o[1] } : null;
}

// Rewrites title, meta description and og:title/og:description when the path has an override.
function apply(html, url) {
  if (typeof html !== "string") return html;
  const o = forPath(url);
  if (!o) return html;
  const t = esc(o.title), d = esc(o.desc);
  return html
    .replace(/<title>[^<]*<\/title>/, `<title>${t}</title>`)
    .replace(/<meta name="description" content="[^"]*"\s*\/?>/, `<meta name="description" content="${d}"/>`)
    .replace(/<meta property="og:title" content="[^"]*"\s*\/?>/, `<meta property="og:title" content="${t}"/>`)
    .replace(/<meta property="og:description" content="[^"]*"\s*\/?>/, `<meta property="og:description" content="${d}"/>`);
}

module.exports = { apply, forPath, seasonalTopic, seasonalPicture, seasonalOverrides, OVERRIDES: O, ONE };
