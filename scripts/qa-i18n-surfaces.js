// Screenshots of the web surfaces whose texts are easy to miss in translation:
// settings menu (plan + legal links), journal, account sign-in (OTP step + child
// profile), canvas options (background / shape / frame) and the footer.
//
// Usage: node scripts/qa-i18n-surfaces.js [url] [--langs=tr,pl,it] [--vp=390x844]
// Account API calls are answered locally (no email is sent, no account created).
// Screenshots: public/mockups/i18n-<lang>-<vp>--<surface>.png — read them, then delete them.
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');

const URL_ = process.argv.find(a => a.startsWith('http')) || 'https://lalabuba.com';
const arg = (k, d) => (process.argv.find(a => a.startsWith(`--${k}=`)) || '').split('=')[1] || d;
const LANGS = arg('langs', 'tr,pl,it').split(',');
const VPS = arg('vp', '390x844').split(',').map(v => { const [w, h] = v.split('x').map(Number); return { v, w, h, mobile: Math.min(w, h) < 768 }; });
const OUT = path.join(__dirname, '..', 'public', 'mockups');
fs.mkdirSync(OUT, { recursive: true });
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

async function setup(ctx, lang) {
  await ctx.addInitScript((l) => {
    localStorage.setItem('lala_cookie_consent', JSON.stringify({ analytics: false, ts: Date.now() }));
    localStorage.setItem('lalabuba-lang', l);
  }, lang);
  // Keep QA out of the usage stats.
  await ctx.route('**/api/t', r => r.fulfill({ status: 204, body: '' }));
  const json = (body) => (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  await ctx.route('**/api/auth/send-otp', json({ ok: true }));
  await ctx.route('**/api/auth/resend-otp', json({ ok: true }));
  await ctx.route('**/api/auth/verify-email', json({ accessToken: 'qa', refreshToken: 'qa', email: 'parent@example.com', accountId: 'qa' }));
  await ctx.route('**/api/auth/me', json({ email: 'parent@example.com', children: [] }));
  await ctx.route('**/api/auth/children', json({ children: [] }));
}

(async () => {
  const browser = await chromium.launch({ executablePath: CHROME, headless: true });
  const origin = new URL(URL_).origin;
  const req = await (await browser.newContext()).request;
  const list = await (await req.get(`${origin}/api/gallery?topic=cat`)).json();
  const pic = (list.easy || list.medium)[0].url;
  const problems = [];

  for (const lang of LANGS) for (const vp of VPS) {
    const ctx = await browser.newContext({ viewport: { width: vp.w, height: vp.h }, isMobile: vp.mobile, hasTouch: vp.mobile, deviceScaleFactor: vp.mobile ? 2 : 1 });
    await setup(ctx, lang);
    const page = await ctx.newPage();
    const shot = async (name) => { const f = path.join(OUT, `i18n-${lang}-${vp.v}--${name}.png`); await page.screenshot({ path: f }); console.log('  ✓', path.basename(f)); };
    // Any element wider than the viewport, or text cut by its own box, is a problem.
    const overflow = async (name) => {
      const bad = await page.evaluate(() => [...document.querySelectorAll('button, a, span, label, div, h2, h3, p')]
        .filter(el => el.offsetParent && !el.closest('.sr-only') && el.children.length === 0 && el.textContent.trim() &&
          (el.getBoundingClientRect().right > innerWidth + 1 || (getComputedStyle(el).overflow === 'hidden' && el.scrollWidth > el.clientWidth + 2)))
        .slice(0, 5).map(el => `${el.tagName.toLowerCase()}.${el.className || ''} "${el.textContent.trim().slice(0, 40)}"`));
      if (bad.length) problems.push(`${lang} ${vp.v} ${name}: ${bad.join(' | ')}`);
    };
    console.log(`── ${lang} ${vp.v}`);

    await page.goto(origin + '/', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1500);
    // Settings menu: Free plan + legal links.
    await page.click('#settings-toggle');
    await page.waitForTimeout(400);
    await shot('settings'); await overflow('settings');
    await page.keyboard.press('Escape'); await page.mouse.click(5, vp.h - 5);
    // Footer.
    await page.evaluate(() => document.querySelector('footer, .site-footer, .footer-legal')?.scrollIntoView({ block: 'end' }));
    await page.waitForTimeout(400);
    await shot('footer'); await overflow('footer');
    await page.evaluate(() => scrollTo(0, 0));
    // Journal.
    await page.click('#journal-btn', { force: true });
    await page.waitForTimeout(800);
    await shot('journal'); await overflow('journal');

    // Account: email step → OTP step → add-child step.
    await page.goto(origin + '/?openAccount=1', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#account-email', { timeout: 10000 });
    await shot('account-email');
    await page.fill('#account-email', 'parent@example.com');
    await page.click('#account-submit');
    await page.waitForSelector('#otp-inputs', { timeout: 10000 });
    await page.waitForTimeout(300);
    await shot('account-otp'); await overflow('account-otp');
    const digits = await page.$$('.otp-digit');
    for (let i = 0; i < digits.length; i++) await digits[i].fill(String(i + 1));
    if (await page.$('#otp-submit')) await page.click('#otp-submit').catch(() => {});
    await page.waitForTimeout(1200);
    await shot('account-child'); await overflow('account-child');

    // Canvas options (coloring state): open a library picture.
    const c2 = await browser.newContext({ viewport: { width: vp.w, height: vp.h }, isMobile: vp.mobile, hasTouch: vp.mobile, deviceScaleFactor: vp.mobile ? 2 : 1 });
    await setup(c2, lang);
    const p2 = await c2.newPage();
    await p2.goto(`${origin}/?s=1&q=cat&d=easy&img=${encodeURIComponent(pic)}`, { waitUntil: 'domcontentloaded' });
    await p2.waitForFunction(() => !document.querySelector('.app')?.classList.contains('app-hero'), null, { timeout: 30000 }).catch(() => {});
    await p2.waitForTimeout(2500);
    if (vp.mobile) { await p2.click('#mobile-menu-btn').catch(() => {}); await p2.waitForTimeout(600); }
    await p2.evaluate(() => document.querySelector('.canvas-options-section')?.scrollIntoView({ block: 'center' }));
    await p2.waitForTimeout(500);
    const f = path.join(OUT, `i18n-${lang}-${vp.v}--canvas-options.png`);
    await p2.screenshot({ path: f }); console.log('  ✓', path.basename(f));
    await c2.close();
    await ctx.close();
  }
  await browser.close();
  if (problems.length) { console.log('\nOverflow:\n  ' + problems.join('\n  ')); process.exitCode = 1; }
  else console.log('\nNo element wider than the viewport or clipped.');
})();
