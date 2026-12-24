// Functional QA for the web → app banner (growth plan G5, public/js/app-banner.js).
// Real Chrome: opens a library picture, colours one area, taps "I'm finished!" and checks
// the bar above the finish card, its store link, "once per session", ✕, and desktop (no bar).
// /api/t is answered here (never reaches the stats); no picture is generated.
//   $env:NODE_PATH = "C:\Users\Alexa\lalabuba\scripts\node_modules"
//   node scripts/qa-app-banner.js https://lalabuba.com [--shots=<dir>]
const { chromium } = require('playwright');
const path = require('path');
const TARGET = process.argv.find((a) => a.startsWith('http')) || 'https://lalabuba.com';
const SHOTS = (process.argv.find((a) => a.startsWith('--shots=')) || '').slice(8);
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
const ANDROID = 'Mozilla/5.0 (Linux; Android 14; SM-S928B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36';
const CASES = [
  { name: 'iphone-tr', w: 390, h: 664, ua: IPHONE, lang: 'tr', store: 'apps.apple.com' },
  { name: 'android-de', w: 360, h: 640, ua: ANDROID, lang: 'de', store: 'play.google.com', dark: true },
  { name: 'landscape-ru', w: 844, h: 390, ua: IPHONE, lang: 'ru', store: 'apps.apple.com' },
  { name: 'tablet-pl', w: 800, h: 1200, ua: ANDROID, lang: 'pl', store: 'play.google.com' },
  { name: 'desktop-en', w: 1440, h: 900, lang: 'en', store: null },
];
let failures = 0;

async function finish(page) {
  await page.waitForFunction(async () => (await import('/js/state.js')).state.regionMap && !document.getElementById('go-free-btn').disabled, null, { timeout: 45000 });
  await page.waitForTimeout(1200);
  await page.evaluate(() => document.getElementById('go-free-btn').click());
  await page.waitForTimeout(500);
  // Tap areas until one takes colour (an outline or the background may not).
  const box = await page.locator('#preview-canvas').boundingBox();
  for (const [x, y] of [[.5, .5], [.45, .4], [.55, .6], [.4, .55], [.6, .45]]) {
    await page.mouse.click(box.x + box.width * x, box.y + box.height * y);
    await page.waitForTimeout(250);
  }
  await page.evaluate(() => document.getElementById('finish-coloring-btn').click());
  await page.waitForFunction(() => !document.getElementById('celebration').classList.contains('hidden'), null, { timeout: 20000 });
  await page.waitForTimeout(1200); // card animation
}

async function run(browser, c) {
  const out = [];
  const check = (n, ok, extra = '') => { if (!ok) failures++; out.push(`  ${ok ? 'ok  ' : 'FAIL'} ${n}${extra ? ' — ' + extra : ''}`); };
  const ctx = await browser.newContext({ viewport: { width: c.w, height: c.h }, userAgent: c.ua, hasTouch: !!c.ua, isMobile: !!c.ua, colorScheme: c.dark ? 'dark' : 'light' });
  await ctx.addInitScript((l) => { localStorage.setItem('lalabuba-lang', l); localStorage.setItem('lala_cookie_consent', '{"analytics":false,"ts":1}'); }, c.lang);
  const page = await ctx.newPage();
  await ctx.route('**/turnstile/v0/api.js*', (r) => r.fulfill({ contentType: 'application/javascript', body: 'window.turnstile={render(){},reset(){},getResponse(){return ""}}' }));
  const acts = [];
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await ctx.route('**/api/t', (r) => { for (const e of JSON.parse(r.request().postData() || '{}').events || []) if (e.e === 'app_banner') acts.push(e.p.act); r.fulfill({ status: 204, body: '' }); });
  // Finishing syncs progress: answered here, so test finishes never reach the server.
  await ctx.route('**/api/community/progress', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{}' }));
  // The store itself is never contacted; keep what the browser would send.
  const visits = [];
  await ctx.route(/apps\.apple\.com|play\.google\.com/, (r) => { visits.push({ url: r.request().url(), ref: r.request().headers().referer || '' }); r.fulfill({ status: 200, contentType: 'text/html', body: 'store' }); });
  // Library picture files only exist on prod: any other target gets them from there.
  const LIVE = 'https://lalabuba.com';
  const gallery = await (await ctx.request.get(`${LIVE}/api/gallery?topic=cat`)).json();
  if (new URL(TARGET).origin !== LIVE) {
    await ctx.route('**/img/g/*', async (r) => {
      const img = await ctx.request.get(LIVE + new URL(r.request().url()).pathname);
      await r.fulfill({ status: img.status(), contentType: img.headers()['content-type'], body: await img.body() });
    });
  }
  const open = async (i) => { await page.goto(`${TARGET}/?s=1&img=${encodeURIComponent(gallery.easy[i].url)}&q=cat&d=easy&lang=${c.lang}`, { waitUntil: 'domcontentloaded' }); await finish(page); };
  // The toast keeps its text after fading out; the flag says it was offered.
  const signIn = () => page.evaluate(() => ({ flag: localStorage.getItem('lalabuba-sync-suggested'), text: document.getElementById('community-toast').textContent }));
  try {
    await open(0);
    const s1 = await signIn();
    check('first finish: no sign-in prompt', !s1.flag && !s1.text.includes('🔄'), JSON.stringify(s1));
    const row = page.locator('#app-banner');
    if (!c.store) check('no bar on desktop', !(await row.isVisible()));
    else {
      check('bar above the finish card', await row.isVisible());
      const m = await page.evaluate(() => {
        const r = (id) => document.getElementById(id).getBoundingClientRect();
        const k = document.querySelector('.celebration-card').getBoundingClientRect(), b = r('app-banner'), l = r('app-banner-link'), x = r('app-banner-close');
        const hit = document.elementFromPoint(l.left + l.width / 2, l.top + l.height / 2);
        return { ok: b.top >= 0 && b.left >= 0 && b.right <= innerWidth && l.right <= x.left + 1 && x.right <= b.right + 1, gap: Math.round(k.top - b.bottom), cardIn: k.bottom <= innerHeight,
          h: Math.round(b.height), hit: hit?.id, tap: Math.min(l.height, x.height, x.width), text: document.querySelector('.app-banner-text').innerText };
      });
      check('on screen at once, above the card, nothing covered', m.ok && m.gap >= 0 && m.cardIn && m.hit === 'app-banner-link', JSON.stringify(m));
      check('sticker text stays in its box', await page.evaluate(() => { const s = document.getElementById('celebration-sticker'); return s.hidden || s.scrollWidth <= s.clientWidth; }));
      check('tap targets ≥ 44 px', m.tap >= 44, String(m.tap));
      check('translated', c.lang === 'en' || !/The Lalabuba app/.test(m.text), m.text.replace(/\n/g, ' | '));
      if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `ab-${c.name}.png`) });
      if (c.name.startsWith('landscape')) {
        await page.locator('#app-banner-close').click();
        check('✕ hides the bar', !(await row.isVisible()));
      } else {
        const [tab] = await Promise.all([ctx.waitForEvent('page'), page.locator('#app-banner-link').click()]);
        await tab.waitForLoadState().catch(() => {});
        check('opens the right store', visits[0]?.url.includes(c.store), visits[0]?.url);
        check('store sees only our origin', visits[0]?.ref === new URL(TARGET).origin + '/', visits[0]?.ref);
        await tab.close();
      }
      await page.waitForTimeout(2400);
      const want = c.name.startsWith('landscape') ? 'shown,dismiss' : 'shown,click';
      check('events', acts.join() === want, acts.join());
    }
    await open(1); // new page load, same browser session
    if (c.store) check('second picture this session: no bar', !(await row.isVisible()));
    const s2 = await signIn();
    check('second finish: sign-in prompt', s2.flag === '1' && s2.text.includes('🔄'), JSON.stringify(s2));
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `ab-${c.name}-2nd.png`) });
    check('no page errors', !errors.length, errors.join(' | '));
  } catch (e) { check('run', false, e.message.split('\n')[0]); }
  console.log(`── ${c.name} (${c.w}×${c.h})\n${out.join('\n')}`);
  await ctx.close();
}

(async () => {
  const browser = await chromium.launch({ executablePath: CHROME, headless: true });
  await Promise.all(CASES.map((c) => run(browser, c)));
  await browser.close();
  console.log(failures ? `\n${failures} FAILED` : '\nall passed');
  process.exit(failures ? 1 : 0);
})();
