"use strict";
// Weekly coloring pack for parents (growth plan R4): subscribers (double opt-in),
// the weekly choice of 5 pictures, the Friday mail, retention. Pages and HTML are
// in lib/parent-pack-pages.js, texts in lib/parent-pack-text.js.
//
// OFF by default (config parent_pack_enabled). While off: no form, no sign-up, no
// mail; confirm / unsubscribe links and already released packs keep working.
// Our promise is "no tracking pixel", so these mails go through Amazon SES (lib/ses.js),
// not Brevo. Switching on is refused until the SES keys are there and somebody has read
// the source of a real test mail (config parent_pack_mail_checked = the provider's name,
// so a check does not count for another provider).
const crypto = require("crypto");
const db = require("./db");
const gallery = require("./gallery");
const email = require("./email");
const rateLimit = require("./rate-limit");
const seasonal = require("./seasonal-topics");
const { topicPageUrl } = require("./topic-nav");
const { LANGS, text } = require("./parent-pack-text");

const SITE = "https://lalabuba.com";
const PACK_SIZE = 5;
const NO_REPEAT_WEEKS = 26;
const PLAN_AHEAD_DAYS = 8;      // the pack is fixed and visible a full week before
const SEND_HOUR = 7;            // Berlin
const CONFIRM_HOURS = 72;
const RENEW_MONTHS = 12, RENEW_ANSWER_DAYS = 30;
const MAIL_PROVIDER = "ses";
// Brakes against abuse and mistakes, far below what SES allows (sandbox: 200 a day).
const MAX_PACK_MAILS_PER_DAY = 200, MAX_CONFIRM_MAILS_PER_DAY = 50;
const DAY = 86_400_000, HOUR = 3_600_000;
const HUB = require("./printables").HUB;

// ── Flag ─────────────────────────────────────────────────────────────────────
// Page rendering is synchronous, so the flag is a cached value (refresh()).
let on = false;
const enabled = () => on;
async function refresh() { on = await db.getConfigBool("parent_pack_enabled", false); return on; }
const mailChecked = async () => (await db.getConfig("parent_pack_mail_checked")) === MAIL_PROVIDER;
async function setMailChecked(ok) {
  if (ok && !email.plainReady()) return { ok: false, error: "mail_not_set_up" };
  await db.setConfig("parent_pack_mail_checked", ok ? MAIL_PROVIDER : "false");
  return { ok: true };
}
async function setEnabled(v) {
  if (v && !email.plainReady()) return { ok: false, error: "mail_not_set_up" };
  if (v && !(await mailChecked())) return { ok: false, error: "mail_not_checked" };
  await db.setConfig("parent_pack_enabled", v ? "true" : "false");
  if (v && !(await db.getConfig("parent_pack_launched"))) await db.setConfig("parent_pack_launched", new Date().toISOString().slice(0, 10));
  await refresh();
  if (v) await planAhead();
  return { ok: true };
}

// ── Dates (Europe/Berlin) ────────────────────────────────────────────────────
const berlinFmt = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" });
function berlin(now = new Date()) {
  const p = Object.fromEntries(berlinFmt.formatToParts(now).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) };
}
const utc = (iso) => new Date(`${iso}T00:00:00Z`);
const plus = (iso, n) => new Date(utc(iso).getTime() + n * DAY).toISOString().slice(0, 10);
/** ISO week of a date: "2027-w02". */
function weekOf(iso) {
  const d = utc(iso);
  d.setUTCDate(d.getUTCDate() + 4 - (d.getUTCDay() || 7));
  const n = Math.ceil(((d - Date.UTC(d.getUTCFullYear(), 0, 1)) / DAY + 1) / 7);
  return `${d.getUTCFullYear()}-w${String(n).padStart(2, "0")}`;
}
const fridayFrom = (iso) => plus(iso, (5 - utc(iso).getUTCDay() + 7) % 7);

function easter(y) { // Gregorian (Meeus)
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = b >> 2, e = b % 4, g = Math.floor((8 * b + 13) / 25);
  const h = (19 * a + b - d - g + 15) % 30, i = c >> 2, k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451), n = h + l - 7 * m + 114;
  return new Date(Date.UTC(y, Math.floor(n / 31) - 1, (n % 31) + 1)).toISOString().slice(0, 10);
}
/** The season of a send date. All languages get the same pictures, so holidays of
 *  one country or religion (Ramadan, 23 April) are left to their own topic pages. */
function seasonFor(iso) {
  const md = iso.slice(5), e = easter(Number(iso.slice(0, 4)));
  if (md >= "11-20" && md <= "12-24") return "christmas";
  if (iso >= plus(e, -21) && iso <= e) return "easter";
  if (md >= "12-25" || md <= "01-28") return "winter";
  if (md <= "02-14") return "february";
  if (md <= "02-29") return "winter";
  if (md <= "05-31") return "spring";
  return null;
}
const seasonTopics = (s) => gallery.TOPICS.filter((t) => gallery.TOPIC_META[t].season === s)
  .concat(s === "winter" ? ["schneemann", "winteranimals"] : []);

// ── The 5 pictures ───────────────────────────────────────────────────────────
const hash = (s) => crypto.createHash("sha256").update(s).digest("hex");

/** Every published picture whose topic page and label exist in all 12 languages. */
function candidates() {
  const out = [];
  for (const topic of gallery.TOPICS) {
    if (!LANGS.every((l) => topicPageUrl(l, topic))) continue;
    const all = gallery.getAllForTopic(topic);
    for (const difficulty of gallery.DIFFICULTIES) for (const e of all[difficulty] || []) {
      if (!e.url || !e.subject || !e.slug) continue;
      if (!LANGS.every((l) => l === "en" || gallery.subjectLabel(l, e.subject) !== e.subject)) continue;
      out.push({ topic, difficulty, url: e.url, slug: e.slug, subject: e.subject });
    }
  }
  return out;
}

/**
 * Choose (or repair) a pack: 1 easy one for small children, 2 of the season (else the
 * most printed topic), 2 evergreen. Same input, same pack. `keep` = pictures that stay.
 */
function choose({ week, date, pool, used = new Set(), keep = [], topTopic = null }) {
  const ranked = pool.slice().sort((a, b) => (hash(week + a.url) < hash(week + b.url) ? -1 : 1));
  const evergreen = (p) => !gallery.TOPIC_META[p.topic].seasonal;
  const season = seasonFor(date), st = season ? seasonTopics(season) : [];
  const out = keep.slice();
  const taken = (p) => used.has(p.url) || out.some((o) => o.url === p.url || o.subject === p.subject);
  const add = (role, n, ...tests) => {
    for (const test of tests) for (const p of ranked) {
      if (out.filter((o) => o.role === role).length >= n) return;
      if (!taken(p) && test(p)) out.push({ ...p, role });
    }
  };
  const newTopic = (p) => !out.some((o) => o.topic === p.topic);
  add("easy", 1, (p) => evergreen(p) && p.difficulty === "easy" && newTopic(p), (p) => p.difficulty === "easy");
  add("season", 2, (p) => st.includes(p.topic) && newTopic(p), (p) => st.includes(p.topic),
    (p) => p.topic === topTopic, (p) => evergreen(p) && newTopic(p));
  add("evergreen", 2, (p) => evergreen(p) && p.difficulty !== "easy" && newTopic(p), (p) => evergreen(p));
  const order = ["easy", "season", "evergreen"];
  return out.sort((a, b) => order.indexOf(a.role) - order.indexOf(b.role)).slice(0, PACK_SIZE);
}

/** Topic of the pages people printed most in the last 28 days (Real visitors). */
async function mostPrintedTopic() {
  const byPath = new Map();
  for (const t of gallery.TOPICS) if (!gallery.TOPIC_META[t].seasonal) for (const l of LANGS) { const u = topicPageUrl(l, t); if (u) byPath.set(u, t); }
  const { rows } = await db.query(
    `SELECT screen, COUNT(*)::int AS n FROM usage_events
      WHERE event = 'print' AND platform = 'web' AND traffic = 'human' AND ts > NOW() - interval '28 days' GROUP BY 1`);
  const sum = {};
  for (const r of rows) {
    const parts = String(r.screen || "").split("/").filter(Boolean);
    for (const k of [2, 3]) { const t = byPath.get(`/${parts.slice(0, k).join("/")}/`); if (t) { sum[t] = (sum[t] || 0) + r.n; break; } }
  }
  return Object.keys(sum).sort((a, b) => sum[b] - sum[a] || (a < b ? -1 : 1))[0] || null;
}

const publicUrls = (pool) => new Set(pool.map((p) => p.url));

/** Compute the pack of a Friday from the stored row (or nothing). Not saved. */
async function draft(date, row = null) {
  const week = weekOf(date), pool = candidates(), pub = publicUrls(pool);
  const excluded = new Set((row && row.excluded) || []);
  const { rows } = await db.query(`SELECT pictures FROM parent_pack_issues WHERE week <> $1 AND send_date > $2::date - ($3::int * 7) AND send_date < $2::date + ($3::int * 7)`, [week, date, NO_REPEAT_WEEKS]);
  const used = new Set(rows.flatMap((r) => r.pictures.map((p) => p.url)));
  for (const u of excluded) used.add(u);
  const keep = ((row && row.pictures) || []).filter((p) => pub.has(p.url) && !excluded.has(p.url));
  if (keep.length === PACK_SIZE) return keep;
  return choose({ week, date, pool, used, keep, topTopic: await mostPrintedTopic() });
}

const ISSUE = "week, to_char(send_date, 'YYYY-MM-DD') AS send_date, pictures, excluded, released_at, sent_at, recipients, alerted_at";
async function issue(week) {
  return (await db.query(`SELECT ${ISSUE} FROM parent_pack_issues WHERE week = $1`, [week])).rows[0] || null;
}

/** Create or repair the pack of a Friday. A released pack is never changed. */
async function ensureIssue(date) {
  const week = weekOf(date);
  const row = await issue(week);
  if (row && row.released_at) return row;
  const pictures = await draft(date, row);
  await db.query(
    `INSERT INTO parent_pack_issues (week, send_date, pictures) VALUES ($1, $2, $3)
     ON CONFLICT (week) DO UPDATE SET pictures = EXCLUDED.pictures WHERE parent_pack_issues.released_at IS NULL`,
    [week, date, JSON.stringify(pictures)]);
  return issue(week);
}

const upcomingFridays = (now) => {
  const b = berlin(now), today = b.date, out = [];
  // Friday after 07:00: today's pack is out (or was never planned), so start with the next.
  const from = utc(today).getUTCDay() === 5 && b.hour >= SEND_HOUR ? plus(today, 1) : today;
  for (let f = fridayFrom(from); f <= plus(today, PLAN_AHEAD_DAYS); f = plus(f, 7)) out.push(f);
  return out;
};
async function planAhead(now = new Date()) {
  const out = [];
  for (const f of upcomingFridays(now)) out.push(await ensureIssue(f));
  return out;
}

/** /admin/stats: take a picture out of a pack that is not out yet; the next choice moves up. */
async function takeOut(week, url) {
  const r = await db.query(
    `UPDATE parent_pack_issues SET excluded = excluded || to_jsonb($2::text)
      WHERE week = $1 AND released_at IS NULL AND NOT excluded ? $2 RETURNING to_char(send_date, 'YYYY-MM-DD') AS d`, [week, url]);
  return r.rowCount ? ensureIssue(r.rows[0].d) : null;
}

/** A pack as its page shows it: pictures withdrawn from the library since then are left out. */
async function visibleIssue(week, { admin = false } = {}) {
  if (!/^\d{4}-w\d{2}$/.test(week)) return null;
  const row = await issue(week);
  if (!row || (!row.released_at && !admin)) return null;
  const pub = publicUrls(candidates());
  const pictures = row.pictures.filter((p) => pub.has(p.url));
  return pictures.length ? { ...row, pictures } : null;
}
async function latestReleased() {
  return (await db.query(`SELECT ${ISSUE} FROM parent_pack_issues WHERE released_at IS NOT NULL ORDER BY send_date DESC LIMIT 1`)).rows[0] || null;
}

const packPath = (lang, week) => `${HUB[lang] || HUB.en}pack/${week}/`;
const mailUrl = (lang, week) => `${SITE}${packPath(lang, week)}?utm_source=parent-pack&utm_medium=email&utm_campaign=${week}`;

// ── Links in mails ───────────────────────────────────────────────────────────
const KEY = crypto.createHash("sha256").update("lalabuba-parent-pack-v1:" + (process.env.JWT_SECRET || "local-dev-only")).digest();
const mac = (kind, id, addr) => crypto.createHmac("sha256", KEY).update(`${kind}|${id}|${addr}`).digest("base64url").slice(0, 32);
const token = (kind, row) => `${row.id}.${mac(kind, row.id, row.email)}`;
const linkUrl = (kind, row) => `${SITE}/parent-pack/${kind}?t=${token(kind, row)}`;
/** The subscriber a link belongs to, or null (wrong, changed or already deleted). */
async function subscriberFor(kind, t) {
  const m = /^(\d{1,15})\.([\w-]{32})$/.exec(String(t || ""));
  if (!m) return null;
  const row = (await db.query("SELECT * FROM parent_pack_subscribers WHERE id = $1", [m[1]])).rows[0];
  if (!row || !crypto.timingSafeEqual(Buffer.from(mac(kind, row.id, row.email)), Buffer.from(m[2]))) return null;
  if (kind === "confirm" && !row.confirmed_at && Date.now() - row.requested_at.getTime() > CONFIRM_HOURS * HOUR) return null;
  return row;
}

function count(kind, lang, page, n = 1) {
  return db.query(
    `INSERT INTO parent_pack_counts (day, kind, lang, page, n) VALUES ((NOW() AT TIME ZONE 'UTC')::date, $1, $2, $3, $4)
     ON CONFLICT (day, kind, lang, page) DO UPDATE SET n = parent_pack_counts.n + EXCLUDED.n`, [kind, lang, page || "", n]);
}

// ── Sign-up ──────────────────────────────────────────────────────────────────
const cleanEmail = (v) => {
  const s = String(v || "").trim().toLowerCase();
  return s.length <= 254 && /^[^\s@<>"(),;:\\]+@[a-z0-9.-]+\.[a-z0-9-]{2,}$/.test(s) && !s.includes("..") ? s : null;
};
const cleanLang = (v) => (LANGS.includes(v) ? v : "en");
const cleanPage = (v) => (/^\/[\w/.-]{0,119}$/.test(String(v || "")) ? String(v) : null);

const FOOT = `Lalabuba · ${SITE}/impressum`;
function confirmMail(row) {
  const t = text(row.lang);
  return { subject: t.cSubject, text: `${t.cBody}\n\n${linkUrl("confirm", row)}\n\n${t.cIgnore}\n\n${t.privacy}: ${SITE}/parent-pack/privacy?l=${row.lang}\n${FOOT}` };
}
function packMail(row, week) {
  const t = text(row.lang), unsub = linkUrl("unsubscribe", row);
  return { subject: t.mSubject, text: `${t.mBody}\n\n${mailUrl(row.lang, week)}\n\n${t.mUnsub}\n${unsub}\n\n${FOOT}`, unsubscribeUrl: unsub };
}
function renewMail(row) {
  const t = text(row.lang), unsub = linkUrl("unsubscribe", row);
  return { subject: t.rSubject, text: `${t.rBody}\n\n${linkUrl("renew", row)}\n\n${t.mUnsub}\n${unsub}\n\n${FOOT}`, unsubscribeUrl: unsub };
}

/** Sign-up request. The caller answers "sent" for every ok, so the form never tells
 *  whether an address is already subscribed. Returns ok | bad_email | limited | off. */
async function subscribe({ address, lang, page, ip }) {
  if (!on) return "off";
  const addr = cleanEmail(address);
  if (!addr) return "bad_email";
  if ((await rateLimit.consume("parentpack:ip", ip, 5, HOUR)).limited) return "limited";
  if ((await rateLimit.consume("parentpack:email", addr, 2, DAY)).limited) return "ok"; // nobody can flood a mailbox
  lang = cleanLang(lang); page = cleanPage(page);
  const { rows } = await db.query(
    `INSERT INTO parent_pack_subscribers (email, lang, page) VALUES ($1, $2, $3)
     ON CONFLICT (email) DO UPDATE SET requested_at = NOW(), lang = EXCLUDED.lang, page = EXCLUDED.page
       WHERE parent_pack_subscribers.confirmed_at IS NULL
     RETURNING *`, [addr, lang, page]);
  if (!rows.length) return "ok"; // already confirmed
  if ((await rateLimit.consume("parentpack:confirm-mails", "all", MAX_CONFIRM_MAILS_PER_DAY, DAY, { fixed: true })).limited) {
    console.warn("[parent-pack] daily limit of confirmation mails reached");
    return "limited";
  }
  await email.sendPlain({ to: addr, ...confirmMail(rows[0]) });
  await count("requested", lang, page);
  return "ok";
}

async function confirm(t) {
  const row = await subscriberFor("confirm", t);
  if (!row) return null;
  const r = await db.query("UPDATE parent_pack_subscribers SET confirmed_at = NOW() WHERE id = $1 AND confirmed_at IS NULL", [row.id]);
  if (r.rowCount) await count("confirmed", row.lang, row.page);
  return row;
}
async function renew(t) {
  const row = await subscriberFor("renew", t);
  if (!row || !row.confirmed_at) return null;
  const r = await db.query("UPDATE parent_pack_subscribers SET confirmed_at = NOW(), renew_asked_at = NULL WHERE id = $1 AND renew_asked_at IS NOT NULL", [row.id]);
  if (r.rowCount) await count("renewed", row.lang, row.page);
  return row;
}
async function unsubscribe(t) {
  const row = await subscriberFor("unsubscribe", t);
  if (!row) return null;
  const r = await db.query("DELETE FROM parent_pack_subscribers WHERE id = $1", [row.id]);
  if (r.rowCount) await count("unsubscribed", row.lang, row.page);
  return row;
}

// ── Friday mail ──────────────────────────────────────────────────────────────
/** Friday from 07:00 Berlin; the rest goes out until Sunday evening (restart, daily limit). */
function dueFriday(now = new Date()) {
  const b = berlin(now), dow = utc(b.date).getUTCDay();
  if (dow === 5) return b.hour >= SEND_HOUR ? b.date : null;
  if (dow === 6 || dow === 0) return b.hour >= SEND_HOUR && b.hour < 20 ? plus(b.date, dow === 6 ? -1 : -2) : null;
  return null;
}

/** One alert per pack to the team inbox. */
async function alertOnce(week, subject, body) {
  const a = await db.query("UPDATE parent_pack_issues SET alerted_at = NOW() WHERE week = $1 AND alerted_at IS NULL", [week]);
  if (a.rowCount) email.sendAdminAlert(subject, body);
}

let sending = false;
async function sendDue(now = new Date()) {
  const date = dueFriday(now);
  if (!on || !date || sending) return null;
  sending = true;
  try {
    const week = weekOf(date);
    let row = await issue(week);
    // Switched on after this Friday's 07:00 with no pack planned: wait for the next one.
    if (!row || row.sent_at) return null;
    if (!row.released_at) {
      row = await ensureIssue(date);
      if (row.pictures.length < PACK_SIZE) {
        await alertOnce(week, `Parent pack ${week} NOT sent: only ${row.pictures.length} of ${PACK_SIZE} pictures`,
          `The weekly parent pack is incomplete, so no mail went out.\nIt is retried until Sunday evening: ${SITE}/admin/stats (Parent pack).`);
        return { week, sent: 0, incomplete: true };
      }
      await db.query("UPDATE parent_pack_issues SET released_at = NOW() WHERE week = $1", [week]);
    }
    let sent = 0, failed = 0;
    for (;;) {
      // Claim first, send second: a crash or a second run can skip one mail, never double it.
      const { rows } = await db.query(
        `UPDATE parent_pack_subscribers SET last_issue = $1 WHERE id = (
           SELECT id FROM parent_pack_subscribers
            WHERE confirmed_at IS NOT NULL AND confirmed_at < (SELECT released_at FROM parent_pack_issues WHERE week = $1)
              AND last_issue IS DISTINCT FROM $1 ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED)
         RETURNING *, (SELECT last_issue FROM parent_pack_subscribers o WHERE o.id = parent_pack_subscribers.id) AS before`, [week]);
      if (!rows.length) { await db.query("UPDATE parent_pack_issues SET sent_at = NOW() WHERE week = $1", [week]); break; }
      const sub = rows[0];
      const giveBack = () => db.query("UPDATE parent_pack_subscribers SET last_issue = $2 WHERE id = $1", [sub.id, sub.before]);
      if ((await rateLimit.consume("parentpack:mails", "all", MAX_PACK_MAILS_PER_DAY, DAY, { fixed: true, refundDenied: true })).limited) {
        await giveBack(); break; // the rest tomorrow
      }
      try {
        await email.sendPlain({ to: sub.email, ...packMail(sub, week) });
        await db.query("UPDATE parent_pack_issues SET recipients = recipients + 1 WHERE week = $1", [week]);
        sent++;
      } catch (err) {
        failed++;
        // Bad address: skip it, or it would block everyone after it. Any other refusal
        // was not sent: give the claim back, the next tick continues. No answer = it may
        // have gone out, so that parent waits a week.
        if (err.badAddress) { console.error("[parent-pack] one address refused, skipped"); continue; }
        if (err.status) await giveBack();
        console.error("[parent-pack] sending stopped:", err.message);
        // Keys, sandbox, paused account: waiting does not help, so say it once.
        if (err.status && err.status !== 429 && err.status < 500) await alertOnce(week, `Parent pack ${week}: Amazon SES refuses our mails`,
          `${err.message}\nNo further mail goes out until this is fixed; it is retried until Sunday evening.\nAWS console → SES (Frankfurt) → Account dashboard.`);
        break;
      }
      await new Promise((r) => setTimeout(r, 150));
    }
    if (sent || failed) console.log(`[parent-pack] ${week}: ${sent} sent, ${failed} failed`);
    return { week, sent, failed };
  } finally { sending = false; }
}

// ── Retention (hourly) ───────────────────────────────────────────────────────
async function retention() {
  const gone = async (kind, where, params = []) => {
    const { rows } = await db.query(`DELETE FROM parent_pack_subscribers WHERE ${where} RETURNING lang, page`, params);
    for (const r of rows) await count(kind, r.lang, r.page);
    return rows.length;
  };
  await gone("expired", `confirmed_at IS NULL AND requested_at < NOW() - interval '${CONFIRM_HOURS} hours'`);
  await gone("expired", `renew_asked_at < NOW() - interval '${RENEW_ANSWER_DAYS} days'`);
  const { rows } = await db.query(
    `UPDATE parent_pack_subscribers SET renew_asked_at = NOW() WHERE id IN (
       SELECT id FROM parent_pack_subscribers WHERE renew_asked_at IS NULL AND confirmed_at < NOW() - interval '${RENEW_MONTHS} months' LIMIT 20)
     RETURNING *`);
  for (const r of rows) {
    try { await email.sendPlain({ to: r.email, ...renewMail(r) }); }
    catch { await db.query("UPDATE parent_pack_subscribers SET renew_asked_at = NULL WHERE id = $1", [r.id]); }
  }
  // Addresses that no longer work. Asked once an hour only while there are subscribers.
  if ((await db.query("SELECT 1 FROM parent_pack_subscribers LIMIT 1")).rowCount) {
    const dead = await email.deadAddresses();
    if (dead.length) await gone("bounced", "email = ANY($1::text[])", [dead]);
  }
}

// ── Numbers for /admin/stats (never an address) ──────────────────────────────
async function stats(now = new Date()) {
  const q = async (s, p) => (await db.query(s, p)).rows;
  const launched = await db.getConfig("parent_pack_launched");
  const since = launched || "2027-01-01";
  const [subs, counts, seen, visitors, sends, planned] = await Promise.all([
    q(`SELECT COUNT(*) FILTER (WHERE confirmed_at IS NOT NULL)::int AS confirmed, COUNT(*) FILTER (WHERE confirmed_at IS NULL)::int AS waiting FROM parent_pack_subscribers`),
    q(`SELECT kind, lang, page, SUM(n)::int AS n FROM parent_pack_counts WHERE day >= $1::date GROUP BY 1, 2, 3 ORDER BY n DESC`, [since]),
    q(`SELECT COUNT(DISTINCT (COALESCE(install_id::text, visitor_hash), ts::date))::int AS n FROM usage_events
        WHERE event = 'pack_form' AND traffic = 'human' AND ts >= $1::date`, [since]),
    q(`SELECT COUNT(DISTINCT (COALESCE(install_id::text, visitor_hash), ts::date))::int AS n FROM usage_events
        WHERE platform = 'web' AND event = 'page_view' AND traffic = 'human' AND ts >= $1::date`, [since]),
    q(`SELECT i.week, to_char(i.send_date, 'YYYY-MM-DD') AS send_date, i.recipients, i.sent_at,
              COUNT(DISTINCT COALESCE(e.install_id::text, e.visitor_hash)) FILTER (WHERE e.event = 'page_view')::int AS visitors,
              COUNT(e.*) FILTER (WHERE e.event = 'pack_download')::int AS downloads
         FROM parent_pack_issues i
         LEFT JOIN usage_events e ON e.ts >= i.released_at AND e.ts < i.released_at + interval '7 days' AND e.traffic = 'human'
              AND e.event IN ('page_view', 'pack_download') AND e.screen LIKE '%/pack/' || i.week || '%'
        WHERE i.released_at IS NOT NULL GROUP BY i.week, i.send_date, i.recipients, i.sent_at ORDER BY i.send_date DESC LIMIT 12`),
    // While off nothing is stored: show what the next pack would be.
    (async () => {
      const out = [];
      for (const f of upcomingFridays(now)) {
        const row = await issue(weekOf(f));
        if (!row || !row.released_at) out.push({ week: weekOf(f), date: f, stored: !!row, pictures: row ? await draft(f, row) : await draft(f) });
      }
      return out;
    })(),
  ]);
  const sum = (k) => counts.filter((c) => c.kind === k).reduce((a, c) => a + c.n, 0);
  const by = (key) => {
    const m = {};
    for (const c of counts) { const r = (m[c[key] || "(unknown)"] ||= { [key]: c[key] || "(unknown)", requested: 0, confirmed: 0, unsubscribed: 0 }); if (c.kind in r) r[c.kind] += c.n; }
    return Object.values(m).sort((a, b) => b.confirmed - a.confirmed || b.requested - a.requested).slice(0, 15);
  };
  return {
    enabled: await db.getConfigBool("parent_pack_enabled", false), mailReady: email.plainReady(), mailChecked: await mailChecked(), launched,
    subscribers: subs[0], formSeen: seen[0].n, visitors: visitors[0].n,
    totals: Object.fromEntries(["requested", "confirmed", "unsubscribed", "expired", "bounced", "renewed"].map((k) => [k, sum(k)])),
    byLang: by("lang"), byPage: by("page"), sends, planned, size: PACK_SIZE,
  };
}

/** The three mails as parents get them, to the team inbox (tracking-pixel check). */
async function sendTestMails(lang = "en") {
  const row = { id: 0, email: "test", lang: cleanLang(lang) }, week = weekOf(fridayFrom(berlin().date));
  for (const m of [confirmMail(row), packMail(row, week), renewMail(row)]) await email.sendPlain({ to: email.TEAM_INBOX, ...m, subject: `[Test] ${m.subject}` });
}

function start() {
  let lastHour = 0;
  const tick = async () => {
    try {
      await refresh();
      if (on) await planAhead();
      await sendDue();
      if (Date.now() - lastHour > HOUR) { lastHour = Date.now(); await retention(); }
    } catch (err) { console.error("[parent-pack]", err.message); }
  };
  tick();
  return setInterval(tick, 5 * 60_000).unref();
}

module.exports = {
  PACK_SIZE, enabled, refresh, setEnabled, setMailChecked, mailReady: email.plainReady, start, subscribe, confirm, renew, unsubscribe, subscriberFor, visibleIssue, latestReleased,
  takeOut, stats, packPath, sendTestMails, cleanLang, HUB,
  // tests
  _on: (v) => { on = v; }, berlin, weekOf, fridayFrom, seasonFor, easter, choose, candidates, dueFriday, planAhead, sendDue, retention, token, confirmMail, packMail, renewMail, cleanEmail, cleanPage, issue, ensureIssue,
};
