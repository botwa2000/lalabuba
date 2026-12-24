// Topic names, slugs and the shared topic navigation for every coloring page.
const gallery = require("./gallery");
const i18n = require("./coloring-i18n");
const seasonal = require("./seasonal-topics");

// German slug → English topic (for gallery image injection on DE pages)
const DE_TOPIC_MAP = {
  drache: "dragon", einhorn: "unicorn", schmetterling: "butterfly",
  dinosaurier: "dinosaur", katze: "cat", prinzessin: "princess",
  meerjungfrau: "mermaid", rakete: "rocket", auto: "car",
  schultuete: "schultuete", einschulung: "einschulung",
  weihnachten: "weihnachten", nikolaus: "nikolaus",
  adventskalender: "adventskalender", schneemann: "schneemann",
};
// Christmas & winter topics added 2026-11 (German slug → topic id).
for (const [id, s] of Object.entries(seasonal.TOPICS)) DE_TOPIC_MAP[s.slug.de] = id;
// English topic → German slug (inverse)
const EN_TO_DE_SLUG = Object.fromEntries(Object.entries(DE_TOPIC_MAP).map(([de, en]) => [en, de]));

// German display names for topics (used in gallery section titles on static DE pages)
const DE_TOPIC_NAMES = {
  dragon: 'Drachen', unicorn: 'Einhorn', butterfly: 'Schmetterling',
  dinosaur: 'Dinosaurier', cat: 'Katze', princess: 'Prinzessin',
  mermaid: 'Meerjungfrau', rocket: 'Rakete', car: 'Auto',
  schultuete: 'Schultüte', einschulung: 'Einschulung',
  weihnachten: 'Weihnachten', nikolaus: 'Nikolaus',
  adventskalender: 'Adventskalender', schneemann: 'Schneemann',
};
for (const [id, s] of Object.entries(seasonal.TOPICS)) DE_TOPIC_NAMES[id] ||= s.name.de;

// Topic name in any supported language (EN/DE/the 10 i18n languages).
function topicDisplayName(lang, enTopic) {
  if (lang === "de") return DE_TOPIC_NAMES[enTopic] || gallery.TOPIC_META[enTopic]?.name || enTopic;
  if (lang === "en") return seasonal.TOPICS[enTopic]?.name.en || gallery.TOPIC_META[enTopic]?.name || enTopic;
  return i18n.LANGS[lang]?.t.topicNames[enTopic] || gallery.TOPIC_META[enTopic]?.name || enTopic;
}

// ── Topic navigation ─────────────────────────────────────────────────────────
// Every coloring page (hubs, topic, picture and daily pages, all languages) links
// to the same topic list, built here from TOPIC_META + the live gallery: a topic
// is listed once it has pictures, in the page's language, and only where its page
// exists (Nikolaus and the school topics are German-only; the Christmas & winter
// topics in lib/seasonal-topics.js have a page in every language).

const PAGE_LANGS = ["en", "de", ...Object.keys(i18n.LANGS)];

function topicPageUrl(lang, enTopic) {
  const meta = gallery.TOPIC_META[enTopic];
  if (!meta) return null;
  if (lang === "de") return EN_TO_DE_SLUG[enTopic] ? `/de/ausmalbilder/${EN_TO_DE_SLUG[enTopic]}/` : null;
  const s = seasonal.TOPICS[enTopic];
  if (meta.seasonal && !s) return null;
  if (lang === "en") return `/en/coloring-pages/${s ? s.slug.en : enTopic}/`;
  const cfg = i18n.LANGS[lang];
  const slug = cfg?.topicSlugs[enTopic];
  return slug ? `/${cfg.root}/${slug}/` : null;
}

// Topic id for an English or German topic-page slug (null if there is no such page).
function topicFromSlug(lang, slug) {
  const want = lang === "de" ? `/de/ausmalbilder/${slug}/` : `/en/coloring-pages/${slug}/`;
  return gallery.TOPICS.find(id => topicPageUrl(lang, id) === want) || null;
}

// [lang, absolute URL] for every language that has this topic's page (+ suffix,
// e.g. a picture slug), and the x-default (English when it exists, as everywhere).
function topicAlternates(enTopic, suffix = "") {
  const out = PAGE_LANGS.map(l => [l, topicPageUrl(l, enTopic)]).filter(([, u]) => u)
    .map(([l, u]) => [l === "en" || l === "de" ? l : i18n.LANGS[l].htmlLang, `https://lalabuba.com${u}${suffix}`]);
  const en = out.find(([l]) => l === "en");
  return { list: out, xDefault: en ? en[1] : null };
}

// season: undefined = all topics, null = evergreen only, "christmas"/"school" = that season.
function topicsForLang(lang, { season } = {}) {
  return gallery.TOPICS
    .filter(id => season === undefined || (gallery.TOPIC_META[id].season || null) === season)
    .map(id => ({ id, emoji: gallery.TOPIC_META[id].emoji, name: topicDisplayName(lang, id), url: topicPageUrl(lang, id) }))
    .filter(t => t.url && gallery.hasImages(t.id));
}

function topicNavCards(topics, current, extraClass = "") {
  const cls = `lp-related-card${extraClass ? " " + extraClass : ""}`;
  return topics.map(t => t.id === current
    ? `<span class="${cls}" aria-current="page"><span class="lp-rel-emoji">${t.emoji}</span> ${t.name}</span>`
    : `<a href="${t.url}" class="${cls}"><span class="lp-rel-emoji">${t.emoji}</span> ${t.name}</a>`
  ).join("\n      ");
}

const TOPIC_NAV_HEADING = { en: "All Coloring Page Topics", de: "Alle Ausmalbilder-Themen" };

// L15 (2026-12-06): topic and picture pages show 4–6 related topics + a link to the
// hub (which lists every topic); hubs and daily pages keep the full list.
const RELATED_HEADING = {
  en: "Related coloring pages", de: "Ähnliche Ausmalbilder", fr: "Coloriages similaires",
  es: "Dibujos para colorear parecidos", pt: "Desenhos para colorir parecidos", ru: "Похожие раскраски",
  it: "Disegni da colorare simili", nl: "Vergelijkbare kleurplaten", pl: "Podobne kolorowanki",
  tr: "Benzer boyama sayfaları", zh: "相关涂色页", hi: "मिलते-जुलते रंग भरने के चित्र",
};
const ALL_TOPICS_LINK = {
  en: "All topics", de: "Alle Themen", fr: "Tous les sujets", es: "Todos los temas", pt: "Todos os temas",
  ru: "Все темы", it: "Tutti gli argomenti", nl: "Alle onderwerpen", pl: "Wszystkie tematy",
  tr: "Tüm konular", zh: "所有主题", hi: "सभी विषय",
};

function hubUrl(lang) {
  if (lang === "en") return "/en/coloring-pages/";
  if (lang === "de") return "/de/ausmalbilder/";
  const cfg = i18n.LANGS[lang];
  return cfg ? `/${cfg.root}/` : null;
}

function relatedSection(lang, current, topics) {
  const { relatedTopics } = require("./related-topics");
  const byId = new Map(topics.map((t) => [t.id, t]));
  const rel = relatedTopics(current, topics.map((t) => t.id)).map((id) => byId.get(id));
  if (!rel.length) return "";
  const heading = RELATED_HEADING[lang] || RELATED_HEADING.en;
  const hub = hubUrl(lang);
  return `<section class="lp-section lp-topic-nav lp-related-topics">
    <h2 class="section-heading">${heading}</h2>
    <nav class="lp-related-grid" aria-label="${heading}">
      ${topicNavCards(rel, null)}${hub ? `
      <a href="${hub}" class="lp-related-card lp-related-all">${ALL_TOPICS_LINK[lang] || ALL_TOPICS_LINK.en} →</a>` : ""}
    </nav>
  </section>`;
}

function topicNavSection(lang, current = null) {
  const topics = topicsForLang(lang);
  if (!topics.length) return "";
  if (current && topics.some((t) => t.id === current)) return relatedSection(lang, current, topics);
  const heading = TOPIC_NAV_HEADING[lang] || i18n.LANGS[lang]?.t.topicsHeading || TOPIC_NAV_HEADING.en;
  return `<section class="lp-section lp-topic-nav">
    <h2 class="section-heading">${heading}</h2>
    <nav class="lp-related-grid" aria-label="${heading}">
      ${topicNavCards(topics, current)}
    </nav>
  </section>`;
}

function hubCards(topics, cta) {
  return topics.map(t => `<a href="${t.url}" class="lp-hub-card">
        <span class="lp-hub-emoji">${t.emoji}</span>
        <span class="lp-hub-name">${t.name}</span>
        <span class="lp-hub-cta">${cta}</span>
      </a>`).join("\n      ");
}

function seasonSection(lang, season, date = new Date()) {
  const own = topicsForLang(lang, { season });
  if (!own.length) return "";
  const extra = seasonal.sectionExtras(season, date);
  const list = extra.length ? [...own, ...topicsForLang(lang).filter((t) => extra.includes(t.id))] : own;
  const heading = seasonal.seasonHeading(season, lang);
  const sub = seasonal.UI.seasonSub[season]?.[lang];
  return `<section class="lp-section">
    <h2 class="section-heading">${heading}</h2>${sub ? `\n    <p class="section-sub">${sub}</p>` : ""}
    <nav class="lp-related-grid" aria-label="${heading}">
      ${topicNavCards(list, null, "lp-related-card--featured")}
    </nav>
  </section>`;
}

// Every season with pictures in this language, the current season first
// (seasonal.seasonsInOrder); Christmas keeps its printable-pack banner.
function seasonSections(lang, date = new Date()) {
  return seasonal.seasonsInOrder(date).map((season) => {
    const sec = seasonSection(lang, season, date);
    if (!sec) return "";
    return season === "christmas" ? `${sec}\n  ${require("./printables").packBanner(lang)}` : sec;
  }).filter(Boolean).join("\n  ");
}

// Static EN/DE pages carry <!--topic-nav[:variant]--> markers where these lists go.
function fillTopicMarkers(html, lang, current = null) {
  const abs = t => `https://lalabuba.com${t.url}`;
  const deHub = [...seasonal.SEASONS, "school", null].flatMap(season => topicsForLang("de", { season }));
  return html
    .replace('"__TOPIC_PARTS__"', () => JSON.stringify(topicsForLang(lang, { season: null })
      .map(t => ({ "@type": "WebPage", name: `${t.name} Coloring Pages`, url: abs(t) }))))
    .replace('"__TOPIC_ITEMS__"', () => JSON.stringify(deHub
      .map((t, i) => ({ "@type": "ListItem", position: i + 1, name: `${t.name} Ausmalbilder`, url: abs(t) }))))
    .replace("<!--topic-nav-->", () => topicNavSection(lang, current))
    .replace("<!--topic-hub-cards-->", () => hubCards(topicsForLang(lang, { season: null }), lang === "de" ? "Ausmalen →" : "Generate →"))
    .replace("<!--pack-banner:christmas-->", () => require("./printables").packBanner(lang))
    // All seasonal sections, current season first; each empty until its topics have pictures.
    .replace("<!--topic-seasons-->", () => seasonSections(lang))
    .replace(/<!--topic-season:(\w+)-->/g, (_, s) => seasonSection(lang, s))
    .replace(/<!--topic-cards:(evergreen|christmas|school)-->/g, (_, s) =>
      topicNavCards(topicsForLang(lang, { season: s === "evergreen" ? null : s }), null, s === "evergreen" ? "" : "lp-related-card--featured"));
}

module.exports = {
  DE_TOPIC_MAP, EN_TO_DE_SLUG, DE_TOPIC_NAMES, PAGE_LANGS,
  topicDisplayName, topicPageUrl, topicFromSlug, topicAlternates, topicsForLang, topicNavSection, topicNavCards, hubCards, fillTopicMarkers, seasonSection, seasonSections, hubUrl, RELATED_HEADING,
};
