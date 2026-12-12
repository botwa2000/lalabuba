"use strict";
// Gallery manager — permanent pre-generated coloring page library.
// Images stored in data/images/g/ on server filesystem (Docker volume-mounted).
// Manifest stored in data/gallery.json on the server filesystem.

const fs   = require("fs");
const path = require("path");
const { buildPrompt, generateImage } = require("./image-providers");
const moderation = require("./moderation");
const { SUBJECT_LABELS } = require("./subject-labels");

// Overrides only for tests (scripts/test-gallery-*.js) — never point them at live data.
const DATA_DIR    = process.env.LALABUBA_DATA_DIR || path.join(__dirname, "../data");
const GALLERY_FILE = process.env.LALABUBA_GALLERY_FILE || path.join(DATA_DIR, "gallery.json");
const IMAGES_DIR  = path.join(DATA_DIR, "images", "g");
// Library pictures waiting for a person (owner rule 2026-12-12). Not served: the
// file moves to IMAGES_DIR only when approved in /admin/stats → Safety.
const PENDING_DIR = path.join(DATA_DIR, "library-pending");
const QUARANTINE_DIR = path.join(DATA_DIR, "reports", "quarantine");
const MAX_PER_SLOT = 9; // images per topic+difficulty in the gallery
const IMAGE_PROVIDER = process.env.IMAGE_PROVIDER || "novita";

// Mirror of data.js DAILY_WORDS — used server-side for today's page.
const DAILY_WORDS = [
  "butterfly","dragon","castle","rocket ship","cat","unicorn","dinosaur","elephant","robot","mermaid",
  "pirate","wizard","fairy","knight","princess","phoenix","tiger","panda","koala","giraffe",
  "penguin","dolphin","turtle","fox","bear","lion","owl","parrot","octopus","seahorse",
  "treehouse","submarine","spaceship","lighthouse","hot air balloon","train","fire truck","pirate ship","igloo","windmill",
  "rainbow","waterfall","volcano","iceberg","cave","garden","jungle","desert","snowflake","tornado",
  "birthday cake","ice cream sundae","pizza","cookie","cupcake","lollipop","donut","sandwich","popcorn","sushi",
  "teddy bear","kite","bicycle","skateboard","guitar","drum kit","telescope","microscope","camera","crown",
  "bunny","hamster","puppy","kitten","goldfish","frog","snail","ladybug","bee","firefly",
  "superhero","astronaut","chef","firefighter","explorer","inventor","time traveler","ninja","cowboy","detective",
  "magic wand","treasure chest","map","compass","lantern","hourglass","crystal ball","flying carpet","magic lamp","portal",
];

// English DAILY_WORDS → lowercase ASCII German slugs (used in /ausmalbilder/taeglich/ URLs).
const DE_DAILY_WORDS = {
  "butterfly":"schmetterling","dragon":"drache","castle":"burg","rocket ship":"rakete",
  "cat":"katze","unicorn":"einhorn","dinosaur":"dinosaurier","elephant":"elefant",
  "robot":"roboter","mermaid":"meerjungfrau","pirate":"pirat","wizard":"zauberer",
  "fairy":"fee","knight":"ritter","princess":"prinzessin","phoenix":"phoenix",
  "tiger":"tiger","panda":"panda","koala":"koala","giraffe":"giraffe",
  "penguin":"pinguin","dolphin":"delfin","turtle":"schildkroete","fox":"fuchs",
  "bear":"baer","lion":"loewe","owl":"eule","parrot":"papagei",
  "octopus":"oktopus","seahorse":"seepferdchen","treehouse":"baumhaus",
  "submarine":"uboot","spaceship":"raumschiff","lighthouse":"leuchtturm",
  "hot air balloon":"heissluftballon","train":"zug","fire truck":"feuerwehrauto",
  "pirate ship":"piratenschiff","igloo":"iglu","windmill":"windmuehle",
  "rainbow":"regenbogen","waterfall":"wasserfall","volcano":"vulkan","iceberg":"eisberg",
  "cave":"hoehle","garden":"garten","jungle":"dschungel","desert":"wueste",
  "snowflake":"schneeflocke","tornado":"tornado","birthday cake":"geburtstagskuchen",
  "ice cream sundae":"eisbecher","pizza":"pizza","cookie":"keks","cupcake":"muffin",
  "lollipop":"lutscher","donut":"donut","sandwich":"sandwich","popcorn":"popcorn",
  "sushi":"sushi","teddy bear":"teddybaer","kite":"lenkdrachen","bicycle":"fahrrad",
  "skateboard":"skateboard","guitar":"gitarre","drum kit":"schlagzeug",
  "telescope":"teleskop","microscope":"mikroskop","camera":"kamera","crown":"krone",
  "bunny":"hase","hamster":"hamster","puppy":"welpe","kitten":"kaetzchen",
  "goldfish":"goldfisch","frog":"frosch","snail":"schnecke","ladybug":"marienkaefer",
  "bee":"biene","firefly":"gluehwuermchen","superhero":"superheld","astronaut":"astronaut",
  "chef":"koch","firefighter":"feuerwehrmann","explorer":"entdecker","inventor":"erfinder",
  "time traveler":"zeitreisender","ninja":"ninja","cowboy":"cowboy","detective":"detektiv",
  "magic wand":"zauberstab","treasure chest":"schatztruhe","map":"karte",
  "compass":"kompass","lantern":"laterne","hourglass":"sanduhr",
  "crystal ball":"kristallkugel","flying carpet":"fliegenderteppich",
  "magic lamp":"wunderlampe","portal":"portal",
};

// Per-topic metadata: emoji, display name, and subject variants used for generation.
// Each variant is a slightly different take on the topic so the gallery has variety.
const TOPIC_META = {
  dragon: {
    emoji: "🐉", name: "Dragon",
    subjects: ["cute baby dragon","dragon flying over mountains","fire-breathing dragon","dragon curled up sleeping","dragon with spread wings","dragon guarding treasure","small friendly dragon"],
  },
  unicorn: {
    emoji: "🦄", name: "Unicorn",
    subjects: ["magical unicorn in meadow","unicorn with rainbow mane","baby unicorn playing","unicorn jumping over rainbow","unicorn in enchanted forest","unicorn with flowers","running unicorn"],
  },
  butterfly: {
    emoji: "🦋", name: "Butterfly",
    subjects: ["butterfly on a flower","colorful butterfly with big wings","butterfly in a garden","two butterflies flying","butterfly emerging from cocoon","monarch butterfly","butterfly with geometric wings"],
  },
  dinosaur: {
    emoji: "🦕", name: "Dinosaur",
    subjects: ["friendly triceratops","baby t-rex","long-neck brachiosaurus","stegosaurus with spiky back","pterodactyl flying","velociraptor running","cute dinosaur hatching from egg"],
  },
  cat: {
    emoji: "🐱", name: "Cat",
    subjects: ["fluffy cat sitting","kitten playing with yarn","cat curled up sleeping","cat jumping","playful kitten","cat on a windowsill","cat chasing a butterfly"],
  },
  princess: {
    emoji: "👸", name: "Princess",
    subjects: ["princess in a castle tower","princess with a crown","princess and a dragon","princess in a magical forest","princess dancing at a ball","princess with a magic wand","princess riding a horse"],
  },
  mermaid: {
    emoji: "🧜", name: "Mermaid",
    subjects: ["mermaid swimming underwater","mermaid sitting on a rock","mermaid with long flowing hair","mermaid with sea creatures","baby mermaid exploring coral reef","mermaid holding a pearl","mermaid with a dolphin"],
  },
  rocket: {
    emoji: "🚀", name: "Rocket",
    subjects: ["rocket launching into space","rocket flying past planets","cute rocket ship","rocket landing on the moon","rocket with astronaut window","rocket and shooting stars","small rocket with booster flames"],
  },
  // No police cars or numbered racers — they need lettering, which AI always mangles.
  car: {
    emoji: "🚗", name: "Car",
    subjects: ["cute cartoon car with big wheels and a happy face","classic vintage car with round headlights","sporty race car with stripes and a big spoiler","convertible car driving along the seaside","monster truck with giant tires","camper van parked at a campsite by a lake","family car with suitcases on the roof rack","off-road jeep driving through the jungle","tow truck pulling a little broken-down car"],
  },
  schultuete: {
    emoji: "🎒", name: "Schultüte", seasonal: true, season: "school",
    subjects: ["school cone bag with gifts and ribbons","colorful Schultüte with school supplies","large paper cone filled with sweets","decorated school starting cone bag","traditional German school cone with bow"],
  },
  einschulung: {
    emoji: "✏️", name: "Einschulung", seasonal: true, season: "school",
    subjects: ["excited child on first day of school with backpack","child holding a Schultüte at school entrance","happy students with teacher in classroom","first grader with pencils and school supplies","children at school gate with parents"],
  },
  // Christmas season (DE-only pages under /de/ausmalbilder/). No subject may need
  // rendered text or digits — AI lettering is always mangled, so the Advent set is
  // 24+ motifs (one per day), never numbered doors.
  weihnachten: {
    emoji: "🎄", name: "Weihnachten", seasonal: true, season: "christmas",
    subjects: ["decorated Christmas tree with presents underneath","Santa Claus with a sack of presents","reindeer pulling a sleigh with gifts","Christmas angel with wings holding a star","gingerbread house with candy decorations","Christmas stocking hanging on a fireplace","nativity scene in a stable under a star","Christmas bells with a ribbon bow","teddy bear unwrapping a Christmas present"],
  },
  nikolaus: {
    emoji: "🎅", name: "Nikolaus", seasonal: true, season: "christmas",
    subjects: ["Saint Nicholas with bishop's mitre, long beard and golden staff","boot filled with nuts, apples and sweets","Saint Nicholas carrying a sack of gifts through the snow","chocolate Saint Nicholas figure wrapped in foil","pair of children's boots by the door waiting for Saint Nicholas","Saint Nicholas with a donkey in a snowy village","Saint Nicholas holding a golden book"],
  },
  adventskalender: {
    emoji: "🕯️", name: "Adventskalender", seasonal: true, season: "christmas",
    subjects: ["advent wreath with four candles and pine branches","burning candle with holly leaves","Christmas cookies in star and heart shapes","Christmas star with sparkles","gingerbread man","Christmas tree bauble with stars","wrapped present with a big bow","cute penguin with a Christmas hat","squirrel with a lantern in the snow"],
  },
  schneemann: {
    emoji: "⛄", name: "Schneemann", seasonal: true, season: "christmas",
    subjects: ["happy snowman with scarf and top hat","snowman with carrot nose and a broom","children building a snowman","snowman family of three in the snow","snowman with little birds on his arms","snowman in a snowy village with houses","snowman ice skating on a frozen pond"],
  },
  // Christmas & winter topics with pages in all 12 languages (lib/seasonal-topics.js).
  ...require("./seasonal-topics").NEW_META,
};

// German labels for generation subjects, shown on /de/ausmalbilder/ cards and
// image pages instead of the English prompt text. Falls back to the English
// subject for anything missing (e.g. entries added by the daily topup).
const DE_SUBJECT_LABELS = {
  // einschulung / schultuete
  "excited child on first day of school with backpack": "Kind mit Schulranzen am ersten Schultag",
  "child holding a Schultüte at school entrance": "Kind mit Schultüte vor der Schule",
  "happy students with teacher in classroom": "Klasse mit Lehrerin im Klassenzimmer",
  "first grader with pencils and school supplies": "Erstklässler mit Stiften und Schulsachen",
  "children at school gate with parents": "Kinder mit Eltern am Schultor",
  "school cone bag with gifts and ribbons": "Schultüte mit Geschenken und Schleifen",
  "colorful Schultüte with school supplies": "Bunte Schultüte mit Schulsachen",
  "large paper cone filled with sweets": "Große Schultüte voller Süßigkeiten",
  "decorated school starting cone bag": "Verzierte Schultüte",
  "traditional German school cone with bow": "Klassische Schultüte mit Schleife",
  // weihnachten
  "decorated Christmas tree with presents underneath": "Geschmückter Weihnachtsbaum mit Geschenken",
  "Santa Claus with a sack of presents": "Weihnachtsmann mit Geschenkesack",
  "reindeer pulling a sleigh with gifts": "Rentier mit Schlitten voller Geschenke",
  "Christmas angel with wings holding a star": "Weihnachtsengel mit Stern",
  "gingerbread house with candy decorations": "Lebkuchenhaus",
  "Christmas stocking hanging on a fireplace": "Weihnachtsstrumpf am Kamin",
  "nativity scene in a stable under a star": "Krippe im Stall unter dem Stern",
  "Christmas bells with a ribbon bow": "Weihnachtsglocken mit Schleife",
  "teddy bear unwrapping a Christmas present": "Teddy packt ein Geschenk aus",
  // nikolaus
  "Saint Nicholas with bishop's mitre, long beard and golden staff": "Nikolaus mit Mitra und Bischofsstab",
  "boot filled with nuts, apples and sweets": "Nikolausstiefel mit Nüssen und Äpfeln",
  "Saint Nicholas carrying a sack of gifts through the snow": "Nikolaus mit Sack im Schnee",
  "chocolate Saint Nicholas figure wrapped in foil": "Schoko-Nikolaus",
  "pair of children's boots by the door waiting for Saint Nicholas": "Stiefel vor der Tür am Nikolausabend",
  "Saint Nicholas with a donkey in a snowy village": "Nikolaus mit Esel im Dorf",
  "Saint Nicholas holding a golden book": "Nikolaus mit dem goldenen Buch",
  // adventskalender
  "advent wreath with four candles and pine branches": "Adventskranz mit vier Kerzen",
  "burning candle with holly leaves": "Kerze mit Stechpalme",
  "Christmas cookies in star and heart shapes": "Plätzchen in Stern- und Herzform",
  "Christmas star with sparkles": "Weihnachtsstern",
  "gingerbread man": "Lebkuchenmann",
  "Christmas tree bauble with stars": "Christbaumkugel mit Sternen",
  "wrapped present with a big bow": "Geschenk mit großer Schleife",
  "cute penguin with a Christmas hat": "Pinguin mit Weihnachtsmütze",
  "squirrel with a lantern in the snow": "Eichhörnchen mit Laterne im Schnee",
  // schneemann
  "happy snowman with scarf and top hat": "Schneemann mit Schal und Zylinder",
  "snowman with carrot nose and a broom": "Schneemann mit Karottennase und Besen",
  "children building a snowman": "Kinder bauen einen Schneemann",
  "snowman family of three in the snow": "Schneemann-Familie",
  "snowman with little birds on his arms": "Schneemann mit Vögelchen",
  "snowman in a snowy village with houses": "Schneemann im verschneiten Dorf",
  "snowman ice skating on a frozen pond": "Schneemann beim Eislaufen",
  // car
  ...SUBJECT_LABELS.de,
};

function deSubjectLabel(subject) {
  return DE_SUBJECT_LABELS[subject] || subject;
}

// Card/image-page label for any language; falls back to the English subject.
function subjectLabel(lang, subject) {
  if (lang === "de") return deSubjectLabel(subject);
  return SUBJECT_LABELS[lang]?.[subject] || subject;
}

const TOPICS = Object.keys(TOPIC_META);
const DIFFICULTIES = ["easy", "medium", "hard"];

// ── Slug generation ─────────────────────────────────────────────────────────

const MODIFIER_WORDS = new Set([
  'a','an','the',
  'cute','baby','friendly','small','large','big','tiny','magical','colorful','happy',
  'fluffy','sparkling','glowing','majestic','excited','traditional','decorated','funny','playful',
  'long-neck','fire-breathing','monarch','two','three','four','five','six','seven','eight','nine','ten',
  'running','flying','swimming','jumping','sitting','sleeping','playing','hatching',
  'guarding','emerging','dancing','riding','launching','landing','holding','chasing',
]);

function subjectToNoun(subject) {
  const words = subject.toLowerCase().replace(/[^a-z0-9\s-]/g, '').split(/\s+/);
  const noun = words.find(w => w.length > 1 && !MODIFIER_WORDS.has(w));
  return noun || words[0] || 'image';
}

function generateSlug(subject, difficulty, existingSlugs = []) {
  const noun = subjectToNoun(subject);
  const base = `${noun}-${difficulty}`;
  if (!existingSlugs.includes(base)) return base;
  for (let i = 2; i < 200; i++) {
    const candidate = `${base}-${i}`;
    if (!existingSlugs.includes(candidate)) return candidate;
  }
  return `${base}-${Date.now()}`;
}

function backfillSlugs() {
  const gallery = getGalleryForWrite();
  let changed = false;
  for (const topic of Object.keys(gallery)) {
    if (topic === '_daily') continue;
    for (const diff of DIFFICULTIES) {
      const entries = gallery[topic]?.[diff];
      if (!Array.isArray(entries)) continue;
      const seen = [];
      for (const entry of entries) {
        if (!entry.slug) {
          entry.slug = generateSlug(entry.subject || topic, diff, seen);
          changed = true;
        }
        seen.push(entry.slug);
      }
    }
  }
  if (changed) saveGallery(gallery);
}

// ── Manifest read/write ──────────────────────────────────────────────────────

// The manifest is read on almost every page: one picture page asks for it ~70
// times (nav, related cards, hreflang, descriptive URLs), a hub page ~260 times.
// Until 2026-12-02 each ask re-read and JSON.parsed the whole 200 KB file
// synchronously, so a crawler burst of ~10 pages/s held the event loop for 60-230
// ms per page, /api/health stopped answering within 5 s and Swarm killed the only
// replica, taking live drawings down with it (502s on 11-28, 11-29, 11-30).
// Now it is parsed once into a frozen snapshot; the file is re-checked (stat
// only) at most every RECHECK_MS, so a deploy or another process writing it is
// still picked up. Readers get the shared frozen snapshot; writers get a copy.
// scripts/test-gallery-cache.js guards this.
const RECHECK_MS = 2000;
let snap = null; // { data, mtimeMs, size, checkedAt, topics: Map }
let reads = 0;   // full parses since start (exposed for the regression test)

function deepFreeze(o) {
  if (o && typeof o === "object" && !Object.isFrozen(o)) {
    Object.freeze(o);
    for (const v of Object.values(o)) deepFreeze(v);
  }
  return o;
}

function snapshot() {
  const now = Date.now();
  if (snap && now - snap.checkedAt < RECHECK_MS) return snap;
  let st = null;
  try { st = fs.statSync(GALLERY_FILE); } catch { /* missing → empty */ }
  if (snap && (st ? st.mtimeMs === snap.mtimeMs && st.size === snap.size : snap.size === -1)) {
    snap.checkedAt = now;
    return snap;
  }
  let raw = {};
  if (st) {
    try { raw = JSON.parse(fs.readFileSync(GALLERY_FILE, "utf8")); reads++; }
    catch { raw = {}; }
  }
  snap = { data: deepFreeze(publicView(raw)), raw: deepFreeze(raw), mtimeMs: st ? st.mtimeMs : -1, size: st ? st.size : -1, checkedAt: now, topics: new Map() };
  return snap;
}

// What children and crawlers may see: everything except pictures still waiting
// for a person (`review: "pending"`). Every public reader goes through this, so a
// pending picture cannot leak via a page, the sitemap, Advent, lead pictures or
// the daily word.
function publicView(raw) {
  const out = {};
  for (const [key, val] of Object.entries(raw)) {
    if (key === "_daily") {
      const daily = {};
      for (const [day, entry] of Object.entries(val || {})) {
        const images = (entry && entry.images || []).filter((i) => i && !i.review);
        if (images.length) daily[day] = { ...entry, images };
      }
      out._daily = daily;
    } else if (val && typeof val === "object" && !Array.isArray(val)) {
      const topic = {};
      for (const [diff, list] of Object.entries(val)) {
        topic[diff] = Array.isArray(list) ? list.filter((e) => e && !e.review) : list;
      }
      out[key] = topic;
    } else {
      out[key] = val;
    }
  }
  return out;
}

/** The PUBLIC manifest, READ-ONLY (frozen, shared): pending pictures left out. */
function getGallery() {
  return snapshot().data;
}

/** A private, mutable copy of the FULL manifest (pending included) for read-modify-saveGallery(). */
function getGalleryForWrite() {
  return structuredClone(snapshot().raw);
}

function saveGallery(data) {
  const dir = path.dirname(GALLERY_FILE);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(GALLERY_FILE, JSON.stringify(data, null, 2), "utf8");
  snap = null; // next read sees what was just written
}

function getImages(topic, difficulty) {
  const gallery = getGallery();
  return (gallery[topic]?.[difficulty] || []).slice(0, MAX_PER_SLOT);
}

// Pictures of one topic+difficulty that share a subject get `variant` 2, 3, …
// (by slug number: "cat-easy-6" before "cat-easy-7"; an unnumbered slug is 1)
// so each picture page has its own title ("Fluffy cat sitting · 2") instead
// of several identical ones. The first of a subject, and unique ones, get none.
function slugNumber(slug) {
  const m = /-(\d+)$/.exec(slug || "");
  return m ? Number(m[1]) : 1;
}
function withVariants(list) {
  const bySubject = {};
  for (const e of list) (bySubject[e.subject] ||= []).push(e);
  const variant = new Map();
  for (const group of Object.values(bySubject)) {
    if (group.length < 2) continue;
    group.slice().sort((a, b) => slugNumber(a.slug) - slugNumber(b.slug))
      .forEach((e, i) => { if (i > 0) variant.set(e, i + 1); });
  }
  return list.map(e => (variant.has(e) ? { ...e, variant: variant.get(e) } : e));
}

function getAllForTopic(topic) {
  const s = snapshot();
  if (s.topics.has(topic)) return s.topics.get(topic);
  const topicData = s.data[topic] || {};
  const out = deepFreeze({
    easy:   withVariants((topicData.easy   || []).slice(0, MAX_PER_SLOT)),
    medium: withVariants((topicData.medium || []).slice(0, MAX_PER_SLOT)),
    hard:   withVariants((topicData.hard   || []).slice(0, MAX_PER_SLOT)),
  });
  s.topics.set(topic, out);
  return out;
}

// A topic only shows up in page navigation once it has at least one picture.
function hasImages(topic) {
  const t = getGallery()[topic] || {};
  return DIFFICULTIES.some(d => (t[d] || []).length > 0);
}

// A day's daily-word pictures, approved ones only. If none is approved (still
// waiting for review, refused, or never generated), published library pictures
// stand in, so a daily page is never empty: the word's own library pictures
// first (one per difficulty), else that day's library pick (lib/daily-picture.js).
// Stand-ins carry `fallback: true` and their own `subject`.
function getDailyEntry(dateKey) {
  const own = (getGallery()._daily || {})[dateKey];
  if (own && own.images && own.images.length) return own;
  const word = (own && own.word) || getDailyWordForDate(dateKey);
  const images = libraryStandIns(word, dateKey);
  return images.length ? { word, images, fallback: true } : null;
}

function getTodayEntry() {
  return getDailyEntry(todayKey());
}

function libraryStandIns(word, dateKey) {
  const w = String(word).toLowerCase();
  const escaped = w.replace(/[.*+?^$()|[\]\\{}]/g, "\\$&");
  const re = new RegExp("\\b" + escaped);
  const pub = getGallery(), out = [];
  for (const diff of DIFFICULTIES) {
    let hit = null;
    for (const topic of TOPICS) {
      if (TOPIC_META[topic].seasonal) continue;
      hit = (pub[topic] && pub[topic][diff] || []).find((e) => e && e.url && re.test(String(e.subject).toLowerCase()));
      if (hit) break;
    }
    if (hit) out.push({ difficulty: diff, url: hit.url, date: dateKey, subject: hit.subject, fallback: true });
  }
  if (out.length) return out;
  try {
    const pick = require("./daily-picture").pictureFor(new Date(`${dateKey}T00:00:00Z`));
    if (pick && pick.url) return [{ difficulty: "easy", url: pick.url, date: dateKey, subject: pick.subject, fallback: true }];
  } catch { /* no library at all */ }
  return [];
}

// ── Daily-word buffer: pictures are made BUFFER_DAYS ahead so there is time to
// review them (owner rule 2026-12-12). ──
const BUFFER_DAYS = 7;

function dayKeyPlus(n, from = new Date()) {
  return new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate() + n)).toISOString().slice(0, 10);
}

/** What the nightly job still has to make: [{ date, word, difficulty }], soonest first. */
function dailyGaps(days = BUFFER_DAYS, from = new Date()) {
  const raw = snapshot().raw._daily || {}, out = [];
  for (let i = 0; i < days; i++) {
    const date = dayKeyPlus(i, from);
    const word = (raw[date] && raw[date].word) || getDailyWordForDate(date);
    const have = new Set(((raw[date] && raw[date].images) || []).map((x) => x.difficulty));
    for (const difficulty of ["easy", "medium", "hard"]) if (!have.has(difficulty)) out.push({ date, word, difficulty });
  }
  return out;
}

/** Per day: approved / pending / missing, and the last day approved without a gap. */
function dailyBuffer(days = BUFFER_DAYS, from = new Date()) {
  const raw = snapshot().raw._daily || {}, list = [];
  let approvedThrough = null, unbroken = true;
  for (let i = 0; i < days; i++) {
    const date = dayKeyPlus(i, from);
    const imgs = (raw[date] && raw[date].images) || [];
    const approved = imgs.filter((x) => !x.review).length, pending = imgs.length - approved;
    list.push({ date, word: (raw[date] && raw[date].word) || getDailyWordForDate(date), approved, pending, missing: Math.max(0, 3 - imgs.length) });
    if (unbroken && approved) approvedThrough = date; else unbroken = false;
  }
  return { days: list, approvedThrough };
}

function getDailyWord() {
  const dayIndex = Math.floor(Date.now() / 86400000);
  return {
    word: DAILY_WORDS[dayIndex % DAILY_WORDS.length],
    seed: (dayIndex * 1000003) % 2147483647,
    date: todayKey(),
  };
}

function getDailyWordForDate(dateKey) {
  // Compute the daily word for an arbitrary YYYY-MM-DD date.
  // Uses T12:00:00Z to avoid UTC-boundary off-by-one across timezones.
  const dayIndex = Math.floor(new Date(dateKey + "T12:00:00Z").getTime() / 86400000);
  return DAILY_WORDS[dayIndex % DAILY_WORDS.length];
}

function getDailyWordDE() {
  const { word, date } = getDailyWord();
  return { word: DE_DAILY_WORDS[word] || word, date };
}

function todayKey() {
  return new Date().toISOString().split("T")[0];
}

// ── Image generation ─────────────────────────────────────────────────────────

async function generateAndUpload(subject, difficulty, slugPrefix) {
  const prompt    = buildPrompt(subject, difficulty, "medium", "structured");
  const seed      = Math.floor(Math.random() * 2_000_000_000);
  const generated = await generateImage(prompt, 1024, 1024, seed, {
    provider: IMAGE_PROVIDER,
    hfToken:  process.env.HF_TOKEN,
    hfModel:  process.env.HF_MODEL,
    difficulty,
    strict:   true, // library images are permanent + public — never store a rejected candidate
    budgetMs: 290_000, // no client waiting; server.js admin route has no timeout below this
  });
  // Library images are permanent and shown to every child: both moderation layers
  // must pass on every one of moderation.LIBRARY_RUNS runs. A refusal or a layer
  // without a verdict stores nothing. A pass still only reaches the private
  // pending folder: a person publishes it (approvePending).
  const verdict = await moderation.checkLibraryPicture(generated.buffer);
  if (!verdict.allow) throw new Error(`gallery picture refused by moderation (${verdict.category}, run ${verdict.run}): ${subject}`);
  if (!fs.existsSync(PENDING_DIR)) fs.mkdirSync(PENDING_DIR, { recursive: true });
  const ext      = generated.contentType === "image/jpeg" ? "jpg" : "png";
  const filename = `${slugPrefix}-${seed}.${ext}`;
  fs.writeFileSync(path.join(PENDING_DIR, filename), generated.buffer);
  return { url: `/img/g/${filename}`, seed };
}

// Pending entries never count against MAX_PER_SLOT, so an unreviewed picture can
// never push a published one out.
function trimSlot(list) {
  let published = 0;
  return list.filter((e) => e.review || ++published <= MAX_PER_SLOT);
}

async function addToGallery(topic, difficulty, subject, url) {
  const gallery = getGalleryForWrite();
  if (!gallery[topic])             gallery[topic] = {};
  if (!gallery[topic][difficulty]) gallery[topic][difficulty] = [];
  const existingSlugs = gallery[topic][difficulty].map(e => e.slug).filter(Boolean);
  const slug  = generateSlug(subject, difficulty, existingSlugs);
  const entry = { id: `${topic}-${difficulty}-${Date.now()}`, subject, url, slug, date: todayKey(), review: "pending" };
  gallery[topic][difficulty].unshift(entry); // newest first
  gallery[topic][difficulty] = trimSlot(gallery[topic][difficulty]);
  saveGallery(gallery);
  return entry;
}

async function addDailyImage(word, difficulty, url, dateKey = todayKey()) {
  const gallery = getGalleryForWrite();
  if (!gallery._daily) gallery._daily = {};
  const key = dateKey;
  if (!gallery._daily[key]) gallery._daily[key] = { word, images: [] };
  gallery._daily[key].images.push({ difficulty, url, date: key, review: "pending" });
  // Prune old daily entries (keep the last 30 days plus the buffer ahead)
  const keys = Object.keys(gallery._daily).sort().slice(-(30 + BUFFER_DAYS));
  gallery._daily = Object.fromEntries(keys.map(k => [k, gallery._daily[k]]));
  saveGallery(gallery);
}

// ── Review queue (/admin/stats → Safety) ────────────────────────────────────

// How many pictures a slot holds, pending included: topup must not refill a slot
// whose pictures are only waiting for review.
function slotCount(topic, difficulty) {
  return (snapshot().raw[topic]?.[difficulty] || []).length;
}

function listPending() {
  const raw = snapshot().raw, out = [];
  for (const [key, val] of Object.entries(raw)) {
    if (key === "_daily") {
      for (const [day, entry] of Object.entries(val || {})) {
        for (const i of (entry && entry.images) || []) {
          if (i && i.review) out.push({ url: i.url, kind: "daily", topic: "daily", difficulty: i.difficulty, subject: entry.word, date: day });
        }
      }
    } else if (val && typeof val === "object") {
      for (const [diff, list] of Object.entries(val)) {
        for (const e of Array.isArray(list) ? list : []) {
          if (e && e.review) out.push({ url: e.url, kind: "library", topic: key, difficulty: diff, subject: e.subject, date: e.date });
        }
      }
    }
  }
  return out.sort((a, b) => String(a.date).localeCompare(String(b.date)));
}

function fileOf(url) {
  const m = /^\/img\/g\/([A-Za-z0-9_.-]+)$/.exec(String(url || ""));
  return m ? m[1] : null;
}

/** The private file of a pending picture (for the admin preview), or null. */
function pendingPath(url) {
  const f = fileOf(url);
  if (!f || !listPending().some((p) => p.url === url)) return null;
  const abs = path.join(PENDING_DIR, f);
  return fs.existsSync(abs) ? abs : null;
}

// Applies fn(entry, holder) to every manifest entry with this url.
function forEachEntry(gallery, url, fn) {
  for (const [key, val] of Object.entries(gallery)) {
    if (key === "_daily") {
      for (const entry of Object.values(val || {})) {
        if (entry && Array.isArray(entry.images)) entry.images = entry.images.filter((i) => fn(i) !== false);
      }
    } else if (val && typeof val === "object") {
      for (const [diff, list] of Object.entries(val)) {
        if (Array.isArray(list)) val[diff] = list.filter((e) => fn(e) !== false);
      }
    }
  }
}

/** A person looked at it: publish. Returns false if it is not pending. */
function approvePending(url, reviewer) {
  const f = fileOf(url);
  if (!f || !listPending().some((p) => p.url === url)) return false;
  const src = path.join(PENDING_DIR, f);
  if (!fs.existsSync(src)) return false;
  if (!fs.existsSync(IMAGES_DIR)) fs.mkdirSync(IMAGES_DIR, { recursive: true });
  fs.renameSync(src, path.join(IMAGES_DIR, f));
  const gallery = getGalleryForWrite();
  forEachEntry(gallery, url, (e) => {
    if (e.url === url && e.review) { delete e.review; e.reviewed = todayKey(); if (reviewer) e.reviewer = String(reviewer).slice(0, 80); }
  });
  for (const [key, val] of Object.entries(gallery)) {
    if (key !== "_daily" && val && typeof val === "object") {
      for (const [diff, list] of Object.entries(val)) if (Array.isArray(list)) val[diff] = trimSlot(list);
    }
  }
  saveGallery(gallery);
  return true;
}

/** Not for children: out of the manifest, file kept privately in quarantine. */
function rejectPending(url) {
  const f = fileOf(url);
  if (!f || !listPending().some((p) => p.url === url)) return false;
  const src = path.join(PENDING_DIR, f);
  if (fs.existsSync(src)) {
    fs.mkdirSync(QUARANTINE_DIR, { recursive: true });
    fs.renameSync(src, path.join(QUARANTINE_DIR, `pending-${f}`));
  }
  const gallery = getGalleryForWrite();
  forEachEntry(gallery, url, (e) => !(e.url === url && e.review));
  saveGallery(gallery);
  return true;
}

module.exports = {
  TOPIC_META, TOPICS, DIFFICULTIES, DAILY_WORDS, DE_DAILY_WORDS, MAX_PER_SLOT,
  DE_SUBJECT_LABELS, deSubjectLabel, subjectLabel, _withVariants: withVariants,
  getGallery, getGalleryForWrite, saveGallery, getImages,
  _galleryReads: () => reads, getAllForTopic, hasImages,
  getDailyWord, getDailyWordForDate, getDailyWordDE, getTodayEntry, getDailyEntry,
  generateAndUpload, addToGallery, addDailyImage,
  BUFFER_DAYS, dailyGaps, dailyBuffer,
  slotCount, listPending, pendingPath, approvePending, rejectPending,
  generateSlug, subjectToNoun, backfillSlugs,
};
