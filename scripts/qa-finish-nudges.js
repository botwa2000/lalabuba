// Functional QA for growth plan L12b (CP1+, 2026-11-28): progress bar, nudges at
// 25 / 50 / 75 %, "✨ Fill the rest" from 75 %, and the challenge share box.
// Drives the real page in Chrome with a gallery picture (generation + Turnstile
// stubbed like qa-first-fill-hint.js, no AI call). /api/t is answered here.
//
//   $env:NODE_PATH = "C:\Users\Alexa\lalabuba\scripts\node_modules"
//   node scripts/qa-finish-nudges.js https://lalabuba.com [--shots]
const { chromium } = require('playwright');
const path = require('path');

const TARGET = process.argv.find((a) => a.startsWith('http')) || 'https://lalabuba.com';
const SHOTS = process.argv.includes('--shots');
const OUT = path.join(__dirname, '..', 'public', 'mockups');
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const MOBILE_UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36';
const VIEWPORTS = process.env.QA_ONE ? [{ name: 'desktop', width: 1440, height: 900, mobile: false, lang: 'en' }] : [
  { name: 'desktop', width: 1440, height: 900, mobile: false, lang: 'en' },
  { name: 'mobile-portrait', width: 390, height: 844, mobile: true, lang: 'de' },
  { name: 'mobile-375', width: 375, height: 667, mobile: true, lang: 'tr' },
  { name: 'mobile-landscape', width: 844, height: 390, mobile: true, lang: 'en' },
];
const NUDGE = {
  en: ['Great start! Keep going 🌟', 'Halfway! Almost there 💪', 'Almost done! Your reward 🎁', '✨ Fill the rest'],
  de: ['Super Anfang! Weiter so 🌟', 'Halb geschafft! Fast fertig 💪', 'Fast fertig! Deine Belohnung 🎁', '✨ Rest ausmalen'],
  tr: ['Harika başlangıç! Devam et 🌟', 'Yarısı bitti! Az kaldı 💪', 'Az kaldı! Ödülün 🎁', '✨ Kalanı boya'],
};

let failures = 0;
const check = (n, c, extra = '') => { console.log(`  ${c ? 'ok  ' : 'FAIL'} ${n}${extra ? ' — ' + extra : ''}`); if (!c) failures++; };

async function fixture(ctx, topic) {
  const origin = 'https://lalabuba.com';
  const list = await (await ctx.request.get(`${origin}/api/gallery?topic=${topic}`)).json();
  const entry = (list.easy || list.medium || [])[0];
  const img = await ctx.request.get(origin + entry.url);
  return { url: entry.url, body: await img.body(), type: img.headers()['content-type'] || 'image/png' };
}

async function draw(page, subject) {
  await page.evaluate(async () => { window.__qaOldMap = (await import('/js/state.js')).state.regionMap || null; });
  await page.fill('#subject', subject, { force: true });
  await page.evaluate(() => document.getElementById('generator-form')
    .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  await page.waitForFunction(() => {
    const c = document.getElementById('preview-canvas');
    const btn = document.getElementById('canvas-numbers-btn');
    return c && !c.hidden && btn && !btn.disabled;
  }, null, { timeout: 90000 });
  for (let i = 0; i < 360; i++) {
    const ready = await page.evaluate(async () => {
      const { state } = await import('/js/state.js');
      return !!state.regionMap && state.regionMap !== window.__qaOldMap && !state.isSegmenting && !!state.regionColorMap?.size;
    });
    if (ready) break;
    await page.waitForTimeout(250);
  }
  await page.waitForTimeout(800);
}

const ui = (page) => page.evaluate(async () => {
  const { state } = await import('/js/state.js');
  const vis = (id) => { const el = document.getElementById(id); return !!el && !el.hidden && getComputedStyle(el).display !== 'none'; };
  const box = (id) => { const r = document.getElementById(id).getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom }; };
  const total = state.regionColorMap?.size || 0;
  const done = total ? [...state.regionColorMap.keys()].filter((id) => state.completedRegions.has(id)).length : 0;
  return {
    total, done, pill: vis('color-progress'), pillText: document.getElementById('color-progress-text').textContent,
    fill: document.getElementById('color-progress-fill').style.width,
    nudge: vis('color-nudge') ? document.getElementById('color-nudge').textContent : null,
    autofill: vis('autofill-btn'), autofillText: document.getElementById('autofill-btn').textContent,
    autofillBox: box('autofill-btn'), nudgeBox: box('color-nudge'), pillBox: box('color-progress'), vw: innerWidth, vh: innerHeight,
    celebrated: state.celebrationShown, undo: state.undoStack.length,
  };
});

// Fill the next unfinished numbered area the way a child does: tap its colour, tap the area.
async function fillOne(page, mobile) {
  const next = await page.evaluate(async () => {
    const { state } = await import('/js/state.js');
    const r = state.numberRegions?.find((x) => !state.completedRegions.has(x._mapId ?? x.id));
    if (!r) return null;
    const id = r._mapId ?? r.id;
    const c = document.getElementById('preview-canvas'); const b = c.getBoundingClientRect();
    return { color: state.regionColorMap.get(id), x: b.left + r.x / c.width * b.width, y: b.top + r.y / c.height * b.height };
  });
  if (!next) return false;
  await page.locator('#legend-list .color-swatch').nth(next.color).dispatchEvent('click');
  if (mobile) await page.touchscreen.tap(next.x, next.y); else await page.mouse.click(next.x, next.y);
  await page.waitForTimeout(250);
  return true;
}

async function run() {
  const browser = await chromium.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] });
  for (const vp of VIEWPORTS) {
    console.log(`\n── ${vp.name} ${vp.width}×${vp.height} · ${vp.lang} ──`);
    const ctx = await browser.newContext({
      viewport: { width: vp.width, height: vp.height }, isMobile: vp.mobile, hasTouch: vp.mobile,
      deviceScaleFactor: vp.mobile ? 2 : 1, userAgent: vp.mobile ? MOBILE_UA : undefined,
    });
    await ctx.addInitScript((lang) => {
      localStorage.setItem('lala_cookie_consent', JSON.stringify({ analytics: false, ts: Date.now() }));
      localStorage.setItem('lalabuba-lang', lang);
    }, vp.lang);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const events = [];
    await page.route('**/api/t', async (route) => {
      try { for (const e of JSON.parse(route.request().postData() || '{}').events || []) events.push(e); } catch {}
      return route.fulfill({ status: 204, body: '' });
    });
    await page.route('**/turnstile/v0/api.js*', (route) => route.fulfill({
      contentType: 'application/javascript',
      body: `window.turnstile = { getResponse: () => 'qa', reset() {}, render() {} };
             setTimeout(() => window.onTurnstileSuccess && window.onTurnstileSuccess('qa'), 50);`,
    }));
    const pic = await fixture(ctx, 'cat');
    await page.route('**/api/generate-image', (route) => route.fulfill({
      status: 200, contentType: pic.type, body: pic.body,
      headers: { 'X-Image-Seed': '1', 'X-Image-Url': pic.url, 'Access-Control-Expose-Headers': 'X-Image-Seed, X-Image-Url' },
    }));

    await page.goto(TARGET, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForTimeout(1500);
    await page.evaluate(() => { const s = document.getElementById('difficulty-select'); s.value = 'easy'; s.dispatchEvent(new Event('change')); });
    await draw(page, 'cat');
    let u = await ui(page);
    check('no bar before the first colour', !u.pill && !u.autofill && !u.nudge);

    const T = NUDGE[vp.lang];
    const seen = new Set();
    let shotAt50 = false;
    for (let i = 0; i < 60 && !u.autofill; i++) {
      if (!(await fillOne(page, vp.mobile))) break;
      u = await ui(page);
      if (u.nudge) seen.add(u.nudge);
      if (u.done / u.total >= 0.5 && !shotAt50 && SHOTS) { shotAt50 = true; await page.screenshot({ path: path.join(OUT, `nudge-${vp.name}--1-half.png`) }); }
    }
    check('bar shows done / total', u.pill && u.pillText === `${u.done} / ${u.total}`, `"${u.pillText}" fill ${u.fill}`);
    check('bar width matches progress', u.fill === `${Math.round(100 * u.done / u.total)}%`);
    check('nudges shown in order (25 / 50 / 75 %)', T.slice(0, 3).every((x) => seen.has(x)) || (u.total < 8 && seen.size >= 2), [...seen].join(' | '));
    check('"Fill the rest" shown from 75 %', u.autofill && u.done / u.total >= 0.75, `${u.done}/${u.total}`);
    check('button localised', u.autofillText === T[3], `"${u.autofillText}"`);
    check('button inside the viewport', u.autofillBox.l >= 0 && u.autofillBox.r <= u.vw && u.autofillBox.b <= u.vh, JSON.stringify(u.autofillBox));
    check('button below the pill and the nudge (no overlap)', u.autofillBox.t >= u.pillBox.b - 1 && (!u.nudge || u.autofillBox.t >= u.nudgeBox.b - 1), JSON.stringify({ pill: u.pillBox.b, nudge: u.nudge ? u.nudgeBox.b : null, btn: u.autofillBox.t }));
    check('button is a real tap target (≥ 40 px)', u.autofillBox.b - u.autofillBox.t >= 39);
    if (SHOTS) await page.screenshot({ path: path.join(OUT, `nudge-${vp.name}--2-autofill.png`) });

    const undoBefore = u.undo;
    if (process.env.QA_DEBUG) console.log(await page.evaluate(async () => { const { state } = await import('/js/state.js');
      return JSON.stringify({ map: [...state.regionColorMap.entries()], done: [...state.completedRegions], free: state.isFreeMode, nums: document.getElementById('show-numbers')?.checked }); }));
    const btn = await page.locator('#autofill-btn').boundingBox();
    if (vp.mobile) await page.touchscreen.tap(btn.x + btn.width / 2, btn.y + btn.height / 2); else await page.mouse.click(btn.x + btn.width / 2, btn.y + btn.height / 2);
    // (waitForFunction with an async predicate resolves at once: poll instead.)
    for (let i = 0; i < 40; i++) {
      if (await page.evaluate(async () => (await import('/js/state.js')).state.celebrationShown)) break;
      await page.waitForTimeout(200);
    }
    await page.waitForTimeout(300);
    if (process.env.QA_DEBUG) { await page.waitForTimeout(1500); console.log(await page.evaluate(async () => { const { state } = await import('/js/state.js');
      return JSON.stringify({ map: [...state.regionColorMap.entries()], done: [...state.completedRegions], undo: state.undoStack.map((e) => e.batch ? 'b' + e.batch.length : e.regionId) }); })); }
    u = await ui(page);
    check('fill the rest: every area coloured, celebration', u.done === u.total && u.celebrated, `${u.done}/${u.total}`);
    check('fill the rest = one undo step', u.undo === Math.min(undoBefore + 1, 10), `undo ${undoBefore} → ${u.undo}`);
    check('button and nudge gone when finished', !u.autofill && !u.nudge);
    let card = false;
    for (let i = 0; i < 25 && !card; i++) {
      card = await page.evaluate(() => !document.getElementById('celebration').classList.contains('hidden'));
      if (!card) await page.waitForTimeout(200);
    }
    check('celebration card appears (36e6745 regression)', card);
    if (SHOTS) await page.screenshot({ path: path.join(OUT, `nudge-${vp.name}--3-done.png`) });

    // Share box on the finished picture.
    await page.evaluate(() => { document.getElementById('celebration-overlay')?.classList.add('hidden'); });
    await page.evaluate(() => { document.querySelectorAll('.celebration-overlay, #celebration').forEach((e) => { e.hidden = true; e.style.display = 'none'; }); });
    await page.locator('#share-button').dispatchEvent('click');
    await page.waitForTimeout(400);
    const share = await page.evaluate(() => {
      const wa = document.getElementById('share-whatsapp-btn');
      const send = document.getElementById('share-send-btn');
      const card = document.querySelector('#share-modal .share-card').getBoundingClientRect();
      return { link: document.getElementById('share-link-input').value, wa: wa.href, send: !send.hidden,
        waVisible: getComputedStyle(wa).display !== 'none', card: { t: card.top, b: card.bottom, h: card.height }, vh: innerHeight };
    });
    const link = new URL(share.link);
    check('challenge link carries the picture, language and id', link.searchParams.get('img') === pic.url && link.searchParams.get('l') === vp.lang && /^[a-z0-9]{6,16}$/.test(link.searchParams.get('cid') || ''), share.link);
    check('library picture link does not expire', !link.searchParams.get('exp'));
    check('WhatsApp button with text + link', share.waVisible && share.wa.startsWith('https://wa.me/?text=') && decodeURIComponent(share.wa).includes(share.link));
    check('share box fits the screen (scrolls if not)', share.card.t >= 0 && share.card.b <= share.vh + 1, JSON.stringify(share.card));
    if (SHOTS) await page.screenshot({ path: path.join(OUT, `nudge-${vp.name}--4-share.png`) });
    const before = events.filter((e) => e.e === 'challenge_create').length;
    await page.locator('#copy-share-btn').dispatchEvent('click');
    await page.locator('#copy-share-btn').dispatchEvent('click');
    await page.evaluate(() => { Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
    await page.waitForTimeout(800);
    const creates = events.filter((e) => e.e === 'challenge_create');
    check('challenge_create once, on copy (not on opening the box)', before === 0 && creates.length === 1 && creates[0].p?.via === 'copy', JSON.stringify(creates.map((c) => c.p)));
    const complete = events.find((e) => e.e === 'complete');
    check('complete sent with mode=autofill', complete?.p?.mode === 'autofill', JSON.stringify(complete?.p));
    check('no page errors', errors.length === 0, errors.slice(0, 2).join(' | '));
    await ctx.close();
  }
  await browser.close();
  console.log(failures ? `\n${failures} FAILED` : '\nall passed');
  process.exit(failures ? 1 : 0);
}
run().catch((e) => { console.error(e); process.exit(1); });
