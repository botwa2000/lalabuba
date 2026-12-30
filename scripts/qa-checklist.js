// The CLAUDE.md functional checklist (§5), run with real clicks in Chrome against the live site.
// Parts run in parallel: hero, coloring, one real drawing, phone portrait, phone landscape, themes.
// Statistics, progress and community writes are answered here; only "real" makes one AI picture
// (App Check debug token from .env, as in functional-qa.js). Turnstile itself can't run headless.
//   $env:NODE_PATH = "C:\Users\Alexa\lalabuba\scripts\node_modules"
//   node scripts/qa-checklist.js https://lalabuba.com [--shots=<dir>] [--only=hero,themes]
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
const arg = (n) => (process.argv.find((a) => a.startsWith(`--${n}=`)) || '').slice(n.length + 3);
const TARGET = process.argv.find((a) => a.startsWith('http')) || 'https://lalabuba.com';
const SHOTS = arg('shots');
const ONLY = arg('only').split(',').filter(Boolean);
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
let failures = 0;
let browser;
let pic;

async function appCheckToken() {
  const root = path.join(__dirname, '..');
  const env = fs.existsSync(path.join(root, '.env')) ? fs.readFileSync(path.join(root, '.env'), 'utf8') : '';
  const debugToken = (process.env.APP_CHECK_DEBUG_TOKEN || (env.match(/^APP_CHECK_DEBUG_TOKEN=(.+)$/m) || [])[1] || '').trim();
  if (!debugToken) throw new Error('APP_CHECK_DEBUG_TOKEN missing');
  const key = JSON.parse(fs.readFileSync(path.join(root, 'flutter_app/android/app/google-services.json'), 'utf8')).client[0].api_key[0].current_key;
  const r = await fetch(`https://firebaseappcheck.googleapis.com/v1/projects/lalabuba-app/apps/1:909101543003:android:ba790ba5e3f72132cb197e:exchangeDebugToken?key=${key}`,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ debugToken }) });
  const j = await r.json();
  if (!j.token) throw new Error(`App Check exchange HTTP ${r.status}`);
  return j.token;
}

/** One browser visitor. `real` = the drawing goes to the live generator. */
async function visitor(name, { w, h, phone = false, real = false, consent = true, theme } = {}) {
  const out = [];
  const errors = [];
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, screen: { width: w, height: h }, isMobile: phone, hasTouch: phone, userAgent: phone ? IPHONE : undefined, acceptDownloads: true });
  await ctx.addInitScript(({ consent, theme }) => {
    if (consent) localStorage.setItem('lala_cookie_consent', '{"analytics":false,"ts":1}');
    if (theme && !localStorage.getItem('lalabuba-theme')) localStorage.setItem('lalabuba-theme', theme);
    window.__prints = 0; window.print = () => { window.__prints++; };
    window.__shares = []; if (navigator.share || matchMedia('(pointer:coarse)').matches) {
      navigator.canShare = () => true; navigator.share = async (d) => { window.__shares.push(Object.keys(d)); };
    }
  }, { consent, theme });
  await ctx.route('**/turnstile/v0/api.js*', (r) => r.fulfill({ contentType: 'application/javascript',
    body: "window.turnstile={getResponse:()=>'qa',reset(){},render(){}};setTimeout(()=>window.onTurnstileSuccess&&window.onTurnstileSuccess('qa'),50)" }));
  await ctx.route('**/api/t', (r) => r.fulfill({ status: 204, body: '' }));
  await ctx.route('**/api/community/**', (r) => (r.request().method() === 'GET' ? r.continue() : r.fulfill({ status: 200, contentType: 'application/json', body: '{}' })));
  await ctx.route('**/api/generate-image', async (r) => {
    if (!real) {
      await new Promise((ok) => setTimeout(ok, 900)); // long enough to see the overlay
      return r.fulfill({ status: 200, contentType: pic.type, body: pic.body, headers: { 'X-Image-Seed': '1', 'X-Image-Url': pic.url } });
    }
    const x = await fetch(r.request().url(), { method: 'POST', headers: { 'content-type': 'application/json', 'x-firebase-appcheck': await appCheckToken() }, body: r.request().postData() });
    const headers = {};
    x.headers.forEach((v, k) => { if (!/transfer-encoding|connection|content-encoding|content-length/.test(k)) headers[k] = v; });
    return r.fulfill({ status: x.status, headers, body: Buffer.from(await x.arrayBuffer()) });
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(5000);
  page.on('pageerror', (e) => errors.push(e.message));
  const v = {
    page, ctx,
    check: (n, ok, extra = '') => { if (!ok) failures++; out.push(`  ${ok ? 'ok  ' : 'FAIL'} ${n}${extra !== '' ? ' — ' + extra : ''}`); },
    note: (n) => out.push(`  note ${n}`),
    // A step that throws (hidden, covered or missing control) is a failure of that item only.
    step: async (n, fn) => { try { const r = await fn(); v.check(n, r === undefined || r === true || (r && r.ok), r && r.info ? r.info : ''); } catch (e) { v.check(n, false, e.message.split('\n').slice(0, 2).join(' ')); } },
    tap: (sel) => (phone ? page.locator(sel).first().tap() : page.locator(sel).first().click()),
    shot: (n) => (SHOTS ? page.screenshot({ path: path.join(SHOTS, `cl-${name}-${n}.png`) }) : null),
    wait: (ms) => page.waitForTimeout(ms),
    visible: (sel) => page.locator(sel).first().isVisible(),
    val: () => page.locator('#subject').inputValue(),
    open: async () => { await page.goto(TARGET, { waitUntil: 'load', timeout: 30000 }); await page.waitForTimeout(1200); },
    st: () => page.evaluate(async () => { const { state: s } = await import('/js/state.js'); return { mode: s.colorMode, sel: s.selectedPaletteIndex, done: s.completedRegions.size, undo: s.undoStack.length, src: s.lastImageUrl, regions: s.regionColorMap?.size || 0, freehand: s.hasFreehand }; }),
    draw: async (subject, press = '#generate-button') => {
      if (subject) await page.fill('#subject', subject);
      await page.evaluate(async () => { window.__old = (await import('/js/state.js')).state.regionMap; });
      const t = Date.now();
      await v.tap(press);
      let overlay = false;
      for (let i = 0; i < 200; i++) {
        const s = await page.evaluate(async () => {
          const { state } = await import('/js/state.js');
          const o = document.getElementById('loading-overlay');
          return { overlay: getComputedStyle(o).display !== 'none' && o.offsetHeight > 0, ready: !!state.regionMap && state.regionMap !== window.__old && !state.isSegmenting && !!state.regionColorMap?.size };
        });
        overlay = overlay || s.overlay;
        if (s.ready) { await v.wait(700); return { overlay, ms: Date.now() - t }; }
        await v.wait(100);
      }
      throw new Error('no picture after 20 s: ' + await page.locator('#status').innerText());
    },
    // Tap an unfinished area with the colour its number asks for.
    fill: async () => {
      const n = await page.evaluate(async () => {
        const { state } = await import('/js/state.js');
        const r = state.numberRegions?.find((x) => !state.completedRegions.has(x._mapId ?? x.id));
        if (!r) return null;
        const c = document.getElementById('preview-canvas'); const b = c.getBoundingClientRect();
        const x = b.left + r.x / c.width * b.width; const y = b.top + r.y / c.height * b.height;
        return { x, y, color: state.regionColorMap.get(r._mapId ?? r.id) };
      });
      if (!n) throw new Error('no free area');
      await page.locator('#legend-list .color-swatch').nth(n.color).dispatchEvent('click');
      if (phone) await page.touchscreen.tap(n.x, n.y); else await page.mouse.click(n.x, n.y);
      await v.wait(300);
    },
    end: async () => { v.check('no page errors', !errors.length, errors.join(' | ')); await ctx.close(); return `── ${name} (${w}×${h})\n${out.join('\n')}`; },
  };
  return v;
}

// The server's seasonal theme (lib/season.js): advent | winter | null.
let season = { theme: null };

const PARTS = {
  async season() {
    const v = await visitor('season', { w: 390, h: 844, phone: true });
    const { page } = v;
    await page.goto(`${TARGET}/tr/`, { timeout: 30000 }); await v.wait(1200);
    const w = season.theme === 'winter', a = season.theme === 'advent';
    await v.step(`theme "${season.theme}": only its banner shows, in the visitor's language`, async () => {
      if (season.theme) await page.locator(w ? '#winter-banner' : '#advent-banner').waitFor({ timeout: 10000 });
      const r = { advent: await v.visible('#advent-banner'), winter: await v.visible('#winter-banner') };
      const text = r.winter ? await page.locator('#winter-banner').innerText() : '';
      return { ok: r.advent === a && r.winter === w && (!w || /Kış/.test(text)), info: JSON.stringify(r) + ' ' + text.replace(/\s+/g, ' ') };
    });
    await v.shot('home');
    await v.step('/?advent=1 opens the calendar only in Advent', async () => {
      await page.goto(`${TARGET}/?advent=1`, { timeout: 30000 }); await v.wait(2500); return { ok: (await v.visible('#advent-modal')) === a };
    });
    if (w) await v.step('winter banner opens the winter page', async () => {
      await page.goto(`${TARGET}/tr/`, { timeout: 30000 }); await page.locator('#winter-banner').waitFor({ timeout: 10000 }); await page.locator('#winter-banner').click(); await page.waitForURL(/\/kis\/$/, { timeout: 15000 });
      return { ok: /Kış/.test(await page.locator('h1').innerText()), info: page.url() };
    });
    return v.end();
  },

  async hero() {
    const v = await visitor('hero', { w: 1440, h: 900, consent: false });
    const { page } = v;
    await v.open();
    await v.step('cookie banner on first visit, stays dismissed', async () => {
      const shown = await v.visible('#cookie-banner'); await v.tap('#cookie-decline'); await v.open();
      return { ok: shown && !(await v.visible('#cookie-banner')) };
    });
    const cards = () => page.locator('.example-card').evaluateAll((a) => a.map((e) => ({ s: e.dataset.subject, y: Math.round(e.getBoundingClientRect().top), h: e.offsetHeight })));
    await v.step('4 suggestion cards, one row', async () => { const c = await cards(); return { ok: c.length === 4 && new Set(c.map((x) => x.y)).size === 1 && c[0].h > 0, info: c.map((x) => x.s).join(' | ') }; });
    await v.step('shuffle deals a new set, animated', async () => {
      const a = (await cards()).map((x) => x.s).join(); await v.tap('#shuffle-cards-btn');
      const anim = await page.locator('.example-card.deal-in').count(); await v.wait(900);
      const b = (await cards()).map((x) => x.s).join(); return { ok: a !== b && anim > 0, info: `${anim} cards animated` };
    });
    await v.step('a card fills the input', async () => { const l = await page.locator('.example-card').first().getAttribute('data-label'); await v.tap('.example-card'); return { ok: await v.val() === l, info: l }; });
    // Since the hero redesign Draw! is never greyed out: with no word it asks for one.
    await v.step('Draw! without a word asks for one and draws nothing; with a word it is enabled', async () => {
      let sent = 0; page.on('request', (r) => { if (r.url().includes('generate-image')) sent++; });
      await page.fill('#subject', ''); await v.tap('#generate-button'); await v.wait(500);
      const msg = await page.locator('#status').innerText(); const hero = await page.evaluate(() => document.querySelector('.app').classList.contains('app-hero'));
      await page.locator('#subject').pressSequentially('cat'); return { ok: !sent && hero && !!msg && await page.locator('#generate-button').isEnabled(), info: msg };
    });
    await v.step('daily word fills the input', async () => {
      await page.fill('#subject', ''); const sel = (await v.visible('#hero-daily-proxy')) ? '#hero-daily-proxy' : '#daily-word-btn';
      if (!(await v.visible(sel))) { v.note('no daily word pill on the page (allowed: "if available")'); return true; }
      await v.tap(sel); await v.wait(200); return { ok: !!(await v.val()), info: `${sel}: ${await v.val()}` };
    });
    await v.step('💡 surprise fills a subject', async () => { await page.fill('#subject', ''); await v.tap('#surprise-button'); await v.wait(300); return { ok: !!(await v.val()), info: await v.val() }; });
    await v.step('difficulty Easy / Medium / Hard select, Extreme locked for a new visitor', async () => {
      const got = [];
      for (const d of ['easy', 'hard', 'medium']) { await v.tap(`.level-card[data-diff=${d}]`); got.push(await page.evaluate(() => [...document.querySelectorAll('.level-card.selected')].map((e) => e.dataset.diff).join() + '=' + document.getElementById('difficulty-select').value)); }
      const lock = await page.locator('.level-card[data-diff=extreme]').isDisabled();
      return { ok: got.join() === 'easy=easy,hard=hard,medium=medium' && lock, info: got.join() + ` extreme locked=${lock}` };
    });
    await v.step('Extreme selects once unlocked', async () => {
      await page.evaluate(() => { const k = 'lalabuba-progress-v1'; localStorage.setItem(k, JSON.stringify({ ...JSON.parse(localStorage.getItem(k) || '{}'), easyCompleted: 1, mediumCompleted: 1, hardCompleted: 1 })); });
      await v.open(); await v.tap('.level-card[data-diff=extreme]'); return { ok: await page.evaluate(() => document.getElementById('difficulty-select').value) === 'extreme' };
    });
    for (const [id, n] of [['chip-palette', 3], ['chip-mode', 3], ['chip-sound', 2], ['chip-narrate', 2]]) {
      await v.step(`chip ${id} cycles and comes back`, async () => {
        if (!(await v.visible('#' + id))) { v.note(`${id} hidden`); return { ok: id === 'chip-narrate' }; }
        const seen = [await page.locator('#' + id).innerText()];
        for (let i = 0; i < n; i++) { await v.tap('#' + id); await v.wait(80); seen.push(await page.locator('#' + id).innerText()); }
        return { ok: new Set(seen).size === n && seen[0] === seen[n], info: seen.join(' → ') };
      });
    }
    await v.step('help opens and closes', async () => {
      await v.tap('#settings-toggle'); await v.tap('#help-btn'); await v.wait(300); const a = await v.visible('#help-panel'); await v.shot('help');
      await v.tap('#settings-toggle'); await v.tap('#help-btn'); await v.wait(400); return { ok: a && !(await v.visible('#help-panel')) };
    });
    await v.step('🖼️ Journal/gallery opens and closes', async () => { await page.evaluate(() => scrollTo(0, 0)); await v.wait(300); const b = await page.locator('#journal-btn').boundingBox(); await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2); /* pulses for ever, so Playwright's own click never finds it still */ await v.wait(500); const a = await v.visible('#gallery-modal'); await v.tap('#close-gallery-modal'); await v.wait(400); return { ok: a && !(await v.visible('#gallery-modal')) }; });
    await v.step('theme: dark → kept after reload → light', async () => {
      const th = () => page.evaluate(() => document.documentElement.getAttribute('data-theme') + ' ' + document.getElementById('theme-toggle-icon').textContent + ' ' + getComputedStyle(document.body).backgroundColor);
      const flip = async () => { await v.tap('#settings-toggle'); await v.tap('#theme-toggle'); await v.wait(400); return th(); };
      const a = await th(); const b = await flip(); await v.open(); const c = await th(); const d = await flip(); await v.open(); const e = await th();
      return { ok: b.startsWith('dark ☀️') && c.startsWith('dark') && d.startsWith('light 🌙') && e.startsWith('light'), info: [a, b, c, d, e].join(' → ') };
    });
    await v.step('language: 12 options, all switch the texts, kept after reload', async () => {
      const langs = await page.locator('.lang-option').evaluateAll((a) => a.map((e) => e.dataset.lang));
      const heads = new Set(); const bad = [];
      for (const l of langs) {
        await v.tap('#settings-toggle'); await v.tap('#lang-toggle'); await v.tap(`.lang-option[data-lang=${l}]`); await v.wait(250);
        const s = await page.evaluate(() => ({ l: document.documentElement.lang, h: document.getElementById('generate-button').innerText + document.getElementById('chip-mode').innerText + document.getElementById('subject').placeholder }));
        heads.add(s.h); if (!s.l.startsWith(l)) bad.push(l + '=' + s.l);
        if (await v.visible('#settings-menu')) await page.keyboard.press('Escape');
        if (await v.visible('#settings-menu')) await v.tap('#settings-toggle');
      }
      await v.open(); const kept = await page.evaluate(() => document.documentElement.lang);
      return { ok: langs.length === 12 && heads.size === 12 && !bad.length && kept.startsWith(langs[11]), info: `${langs.length} options, ${heads.size} different texts, reload=${kept} ${bad}` };
    });
    return v.end();
  },

  async coloring() {
    const v = await visitor('coloring', { w: 1440, h: 900 });
    const { page } = v;
    await v.open();
    await v.step('empty canvas in hero state', async () => ({ ok: !(await v.visible('#preview-canvas')) && await page.evaluate(() => document.querySelector('.app').classList.contains('app-hero')) }));
    await v.step('Draw!: loading overlay, picture', async () => { const r = await v.draw('cat'); return { ok: r.overlay && await v.visible('#preview-canvas'), info: `overlay=${r.overlay}` }; });
    await v.shot('drawn');
    // On desktop Draw! folds the panel away for the picture; ▶ brings the form (and the cards) back.
    await v.step('hero heading and cards hidden; ▶ on screen opens the form without scrolling', async () => { const seen = ['#generator-heading', '#examples-grid', '.hero-tagline', '.hero-browse-section', '#level-grid']; const hidden = await page.evaluate((a) => a.filter((q) => document.querySelector(q)?.checkVisibility({ opacityProperty: true, visibilityProperty: true })), seen); await v.tap('#panel-toggle'); await v.wait(500); return page.evaluate((on) => {
      const b = document.getElementById('subject').getBoundingClientRect();
      return { ok: !on.length && scrollY === 0 && b.top >= 0 && b.bottom <= innerHeight && b.height > 0, info: `still visible: ${on.join() || 'none'}; input at ${Math.round(b.left)},${Math.round(b.top)}` };
    }, hidden); });
    await v.step('coloring hint shown, ✕ hides it', async () => { const a = await v.visible('#coloring-hint'); await v.tap('#dismiss-hint'); return { ok: a && !(await v.visible('#coloring-hint')) }; });
    await v.step('palette swatches normal size', async () => { const s = await page.locator('#legend-list .color-swatch').evaluateAll((a) => a.map((e) => Math.round(Math.max(e.offsetWidth, e.offsetHeight)))); return { ok: s.length >= 6 && Math.max(...s) <= 80 && Math.min(...s) >= 20, info: `${s.length} × ${Math.min(...s)}–${Math.max(...s)} px` }; });
    await v.step('tapping a swatch selects it', async () => { await page.locator('#legend-list .color-swatch').nth(2).click(); await v.wait(150); const a = await page.locator('#legend-list .color-swatch').evaluateAll((e) => e.map((x, i) => (x.classList.contains('active') ? i : -1)).filter((i) => i >= 0)); return { ok: a.join() === '2', info: `active: ${a}` }; });
    await v.step('tapping a numbered area fills it, Undo takes it back', async () => {
      const a = await v.st(); await v.fill(); const b = await v.st(); await v.tap('#undo-button'); await v.wait(300); const c = await v.st();
      return { ok: b.done === a.done + 1 && c.done === a.done, info: `${a.done} → ${b.done} → ${c.done} of ${a.regions}` };
    });
    await v.step('Pencil: active, a stroke leaves marks; back to Tap', async () => {
      await v.tap('#mode-pencil-btn'); const m = (await v.st()).mode;
      const b = await page.locator('#preview-canvas').boundingBox();
      await page.mouse.move(b.x + b.width * .4, b.y + b.height * .5); await page.mouse.down(); await page.mouse.move(b.x + b.width * .6, b.y + b.height * .55, { steps: 12 }); await page.mouse.up(); await v.wait(200);
      const ink = await page.evaluate(() => { const c = document.getElementById('draw-canvas'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i]) n++; return n; });
      await v.shot('pencil'); await v.tap('#mode-tap-btn'); const t = (await v.st()).mode;
      return { ok: m === 'pencil' && ink > 50 && t === 'tap', info: `${m}, ${ink} px drawn, back to ${t}` };
    });
    await v.step('Brush locked before 3 finished pictures', async () => { await page.locator('#mode-brush-btn').click({ force: true }); await v.wait(150); return { ok: (await v.st()).mode !== 'brush', info: await page.locator('#mode-brush-btn').innerText() }; });
    await v.step('Numbers off and on', async () => { const n = () => page.evaluate(() => document.getElementById('show-numbers').checked); const a = await n(); await v.tap('#canvas-numbers-btn'); await v.wait(300); const b = await n(); await v.tap('#canvas-numbers-btn'); await v.wait(300); return { ok: a !== b && a === await n() }; });
    await v.step('🖨️ Print opens the print dialog', async () => { await v.tap('#print-button'); return { ok: await page.evaluate(() => window.__prints) === 1 }; });
    await v.step('💾 Save downloads a picture', async () => { const [d] = await Promise.all([page.waitForEvent('download'), v.tap('#download-button')]); const s = fs.statSync(await d.path()).size; return { ok: d.suggestedFilename().endsWith('.png') && s > 5000, info: `${d.suggestedFilename()} ${s} B` }; });
    await v.step('🖼️ Share art (desktop: file)', async () => { const dl = page.waitForEvent('download', { timeout: 6000 }).then((d) => d.suggestedFilename(), () => null); await v.tap('#share-artwork-btn'); const f = await dl; const s = await page.evaluate(() => window.__shares.length); return { ok: !!f || s > 0, info: f || `share sheet ×${s}` }; });
    await v.step('🏆 Challenge: QR and link', async () => {
      await v.tap('#share-button'); await v.wait(900);
      const s = await page.evaluate(() => { const q = document.getElementById('qr-image'); return { q: q.src.slice(0, 26), w: q.naturalWidth || q.offsetWidth, l: document.getElementById('share-link-input').value }; });
      await v.shot('challenge'); await v.tap('#close-share-modal'); await v.wait(300);
      return { ok: s.q.startsWith('data:image') && s.w > 0 && s.l.includes('s=1'), info: s.l.slice(0, 80) };
    });
    await v.step('settings chips still work', async () => {
      const seen = [];
      for (const c of ['#chip-palette', '#chip-mode', '#chip-sound']) { const a = await page.locator(c).innerText(); await v.tap(c); await v.wait(200); const b = await page.locator(c).innerText(); seen.push(`${a}→${b}`); if (a === b) return { ok: false, info: seen.join(', ') }; for (let i = 0; i < 4 && await page.locator(c).innerText() !== a; i++) { await v.tap(c); await v.wait(150); } }
      return { ok: true, info: seen.join(', ') };
    });
    await v.step('◀ collapses the panel to its button, ▶ expands it', async () => {
      const m = () => page.evaluate(() => ({ t: document.getElementById('panel-toggle').textContent, w: document.getElementById('config-panel').offsetWidth, f: document.getElementById('generator-form').checkVisibility({ opacityProperty: true, visibilityProperty: true }) && document.getElementById('subject').getBoundingClientRect().width }));
      const first = await m(); if (first.t === '▶') { await v.tap('#panel-toggle'); await v.wait(500); }
      const a = await m(); await v.tap('#panel-toggle'); await v.wait(500); const b = await m(); await v.shot('collapsed'); const on = await v.visible('#panel-toggle'); await v.tap('#panel-toggle'); await v.wait(500); const c = await m();
      return { ok: b.w < a.w && b.t === '▶' && on && !b.f && c.w === a.w && c.t === '◀', info: JSON.stringify([a, b, c]) };
    });
    await v.step('🎲 Again! draws the same subject again', async () => {
      const s = await v.val(); const [req] = await Promise.all([page.waitForRequest('**/api/generate-image', { timeout: 8000 }), v.draw(null, '#regen-button')]);
      return { ok: JSON.stringify(req.postDataJSON()).toLowerCase().includes(s.toLowerCase()), info: s };
    });
    await v.step('Classic (no numbers): a tap still colours', async () => {
      if (await page.locator('#panel-toggle').innerText() === '▶') { await v.tap('#panel-toggle'); await v.wait(500); }
      for (let i = 0; i < 3 && !(await page.locator('#chip-mode').innerText()).includes('Classic'); i++) { await v.tap('#chip-mode'); await v.wait(150); }
      const [r] = await Promise.all([page.waitForResponse('**/api/generate-image', { timeout: 8000 }), v.tap('#regen-button')]); await r.finished(); await v.wait(4000);
      const a = (await v.st()).undo; const b = await page.locator('#preview-canvas').boundingBox();
      for (const [x, y] of [[.5, .5], [.45, .4], [.55, .6]]) { await page.mouse.click(b.x + b.width * x, b.y + b.height * y); await v.wait(200); }
      return { ok: (await v.st()).undo > a, info: `${(await v.st()).undo - a} fills` };
    });
    return v.end();
  },

  async real() {
    const v = await visitor('real', { w: 1440, h: 900, real: true });
    await v.open();
    await v.step('real drawing: picture within 15 s, areas found', async () => { const r = await v.draw('a happy turtle'); const s = await v.st(); return { ok: r.overlay && r.ms < 15000 && s.regions >= 3, info: `${(r.ms / 1000).toFixed(1)} s incl. area detection, ${s.regions} areas` }; });
    await v.step('real drawing: first tap fills', async () => { await v.fill(); return { ok: (await v.st()).done >= 1 }; });
    await v.shot('drawn');
    return v.end();
  },

  async portrait() {
    const v = await visitor('portrait', { w: 390, h: 844, phone: true });
    const { page } = v;
    await v.open(); await v.shot('hero');
    await v.step('suggestion cards 2 × 2', async () => { const c = await page.locator('.example-card').evaluateAll((a) => a.map((e) => { const r = e.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top)]; })); return { ok: c.length === 4 && new Set(c.map((x) => x[0])).size === 2 && new Set(c.map((x) => x[1])).size === 2, info: JSON.stringify(c) }; });
    await v.step('no sideways scroll', async () => page.evaluate(() => ({ ok: document.documentElement.scrollWidth <= innerWidth, info: `${document.documentElement.scrollWidth}/${innerWidth}` })));
    await v.step('Draw! by tap', async () => { const r = await v.draw('cat'); return { ok: r.overlay }; });
    await v.shot('drawn');
    const open = () => page.evaluate(() => document.getElementById('config-panel').classList.contains('mobile-open'));
    await v.step('☰ opens the panel on one tap, a tap outside closes it', async () => {
      const a = await open(); await v.tap('#mobile-menu-btn'); await v.wait(500); const b = await open(); await v.shot('panel');
      const p = await page.locator('#config-panel').boundingBox(); await page.touchscreen.tap(195, Math.min(835, Math.max(p.y + p.height + 15, 800))); await v.wait(500);
      return { ok: !a && b && !(await open()), info: `panel ${Math.round(p.y)}–${Math.round(p.y + p.height)}` };
    });
    await v.step('tap fills an area', async () => { const a = await v.st(); await v.fill(); const b = await v.st(); return { ok: b.done === a.done + 1 }; });
    await v.step('pencil stroke by finger', async () => {
      if (!(await v.visible('#mode-pencil-btn'))) { await v.tap('#more-actions-btn'); await v.wait(400); }
      await v.tap('#mode-pencil-btn'); await v.wait(300);
      const b = await page.locator('#preview-canvas').boundingBox(); const cdp = await v.ctx.newCDPSession(page);
      const at = (f) => [{ x: b.x + b.width * (.35 + .3 * f), y: b.y + b.height * .5 }];
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(0) });
      for (let i = 1; i <= 10; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(i / 10) });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await v.wait(200);
      const s = await v.st(); await v.shot('pencil'); return { ok: s.mode === 'pencil' && s.freehand, info: JSON.stringify(s) };
    });
    await v.step('⋯ More: Print, Save, Share art, Challenge reachable', async () => {
      if (!(await v.visible('#print-button'))) { await v.tap('#more-actions-btn'); await v.wait(400); }
      await v.shot('more');
      await v.tap('#print-button'); await v.tap('#share-artwork-btn'); await v.wait(800); await v.tap('#share-button'); await v.wait(700);
      const s = await page.evaluate(() => ({ p: window.__prints, s: window.__shares.length, q: document.getElementById('qr-image').src.startsWith('data:') })); return { ok: s.p === 1 && s.s === 1 && s.q && await v.visible('#share-modal'), info: JSON.stringify(s) };
    });
    return v.end();
  },

  async landscape() {
    const v = await visitor('landscape', { w: 844, h: 390, phone: true });
    const { page } = v;
    await v.open(); await v.draw('cat'); await v.shot('drawn');
    await v.step('panel is a left sidebar, picture beside it, nothing overlaps', async () => page.evaluate(() => {
      const r = (s) => document.querySelector(s).getBoundingClientRect(); const p = r('#config-panel'), c = r('#preview-canvas'), b = r('.canvas-actions');
      return { ok: p.width > 100 && p.width <= 300 && p.left <= 1 + 20 && c.left >= p.right - 1 && b.left >= p.right - 1 && c.top >= b.bottom - 1 && document.documentElement.scrollWidth <= innerWidth, info: `panel ${Math.round(p.left)}–${Math.round(p.right)}, toolbar from ${Math.round(b.left)}, picture ${Math.round(c.left)}–${Math.round(c.right)} × ${Math.round(c.top)}–${Math.round(c.bottom)}` };
    }));
    await v.step('tap fills an area', async () => { await v.fill(); return { ok: (await v.st()).done >= 1 }; });
    return v.end();
  },
};

// Every card and dialog in both themes: text contrast against its nearest solid background.
const DIALOGS = [
  ['home'], ['settings', '#settings-toggle'], ['account', '#account-open-btn', '#account-close'], ['journal', '#journal-btn', '#close-gallery-modal'], ['community', '#community-nav-btn', '#close-community-modal'],
  ['feedback', '#feedback-btn', '#feedback-close'], ['advent', '#advent-banner', '#close-advent-modal'],
  ['challenge', '#share-button', '#close-share-modal', true], ['report', '#report-picture-btn', '#close-report-modal', true], ['finish', null, null, true],
];
for (const theme of ['light', 'dark']) {
  PARTS['themes-' + theme] = async () => {
    const v = await visitor('themes-' + theme, { w: 390, h: 844, phone: true, theme });
    const { page } = v;
    await v.open();
    await v.step('logo has no background box', () => page.evaluate(async () => {
      const i = document.querySelector('.logo-mascot'); await i.decode();
      const c = Object.assign(document.createElement('canvas'), { width: i.naturalWidth, height: i.naturalHeight }); const x = c.getContext('2d'); x.drawImage(i, 0, 0);
      const a = [[0, 0], [c.width - 1, 0], [0, c.height - 1], [c.width - 1, c.height - 1]].map(([l, t]) => x.getImageData(l, t, 1, 1).data[3]);
      return { ok: a.every((n) => n === 0) && x.getImageData(c.width * .36, c.height * .4, 1, 1).data[3] === 255, info: `corner opacity ${a}` };
    }));
    let drawn = false;
    for (const [name, open, close, needsPicture] of DIALOGS.filter(([n]) => n !== 'advent' || season.theme === 'advent')) {
      await v.step(`${name}: opens, text readable`, async () => {
        if (needsPicture && !drawn) {
          await v.draw('cat'); drawn = true;
          // What the eye sees, not the canvas data: a layer on top can hide the picture (dark mode, until v443).
          const png = (await page.screenshot({ clip: await page.locator('#preview-canvas').boundingBox() })).toString('base64');
          const ink = await page.evaluate(async (d) => {
            const i = new Image(); i.src = 'data:image/png;base64,' + d; await i.decode();
            const c = Object.assign(document.createElement('canvas'), { width: i.width, height: i.height }); const x = c.getContext('2d'); x.drawImage(i, 0, 0);
            const a = x.getImageData(0, 0, c.width, c.height).data; let n = 0; for (let k = 0; k < a.length; k += 4) if (a[k] < 90) n++; return 400 * n / a.length;
          }, png);
          v.check('the picture is visible on screen', ink > 2, `${ink.toFixed(1)} % black outline`);
        }
        if (name === 'finish') {
          await page.evaluate(() => document.getElementById('go-free-btn').click()); await v.wait(500);
          const b = await page.locator('#preview-canvas').boundingBox();
          for (const [x, y] of [[.5, .5], [.45, .4], [.55, .6], [.4, .55]]) { await page.touchscreen.tap(b.x + b.width * x, b.y + b.height * y); await v.wait(200); }
          await page.evaluate(() => document.getElementById('finish-coloring-btn').click());
          await page.waitForFunction(() => !document.getElementById('celebration').classList.contains('hidden'), null, { timeout: 15000 });
          await v.wait(1500);
        } else if (open) { await page.locator(open).first().evaluate((e) => e.click()); await v.wait(900); }
        await v.shot(name);
        const r = await page.evaluate((sel) => {
          const rgb = (s) => { const m = s.match(/[\d.]+/g).map(Number); return m.length < 4 ? [...m, 1] : m; };
          const lum = (c) => { const f = c.slice(0, 3).map((x) => { x /= 255; return x <= .03928 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4; }); return .2126 * f[0] + .7152 * f[1] + .0722 * f[2]; };
          const root = sel ? document.querySelector(sel) : document.body;
          const bad = []; let n = 0;
          const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
          while (w.nextNode()) {
            const txt = w.currentNode.textContent.trim(); const e = w.currentNode.parentElement;
            if (!/[\p{L}\d]/u.test(txt) || !e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) || e.closest('script,style,:disabled') || !e.getBoundingClientRect().height) continue;
            const cs = getComputedStyle(e); let bg = null;
            if (cs.webkitTextFillColor === 'rgba(0, 0, 0, 0)' || e.closest('.logo') /* rainbow letters */ || e.closest('.sr-only')) continue;
            for (let p = e; p; p = p.parentElement) { const s = getComputedStyle(p); if (s.backgroundImage !== 'none') break; const c = rgb(s.backgroundColor); if (c[3] > .9) { bg = c; break; } if (c[3] > .05) break; }
            if (!bg) continue; // gradient or see-through: judged on the screenshot
            n++; const a = lum(rgb(cs.color)), b = lum(bg); const k = (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
            if (k < 3) bad.push(`"${txt.slice(0, 28)}" ${k.toFixed(1)} (.${[...e.classList][0] || e.id || e.tagName})`);
          }
          return { n, bad: [...new Set(bad)] };
        }, { settings: '#settings-menu', account: '#account-modal', journal: '#gallery-modal', community: '#community-modal', feedback: '#feedback-modal', advent: '#advent-modal', challenge: '#share-modal', report: '#report-modal', finish: '#celebration' }[name] || null);
        if (name === 'finish') { // the share prompt waits until the card is closed
          await v.wait(2500); const over = await page.locator('.post-completion-prompt').count();
          await page.evaluate(() => document.getElementById('celebration-keep').click()); await v.wait(900);
          const after = await page.locator('.post-completion-prompt').count(); await v.shot('prompt');
          v.check('share prompt: not over the finish card, shown after closing it', !over && after === 1, `over the card ${over}, after closing ${after}`);
        }
        const shown = name === 'home' || r.n > 0;
        if (close) { await page.locator(close).first().evaluate((e) => e.click()); await v.wait(400); } else if (name === 'settings') await page.locator(open).evaluate((e) => e.click());
        return { ok: shown && !r.bad.length, info: `${r.n} texts measured${r.bad.length ? '; under 3:1: ' + r.bad.join(', ') : ''}` };
      });
    }
    return v.end();
  };
}

(async () => {
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const live = 'https://lalabuba.com';
  const entry = (await (await fetch(`${live}/api/gallery?topic=cat`)).json()).easy[0];
  const img = await fetch(live + entry.url);
  pic = { url: entry.url, type: img.headers.get('content-type'), body: Buffer.from(await img.arrayBuffer()) };
  season = await (await fetch(`${TARGET}/api/season?lang=en`)).json();
  const names = Object.keys(PARTS).filter((n) => !ONLY.length || ONLY.some((o) => n.startsWith(o)));
  await Promise.all(names.map(async (n) => {
    try { console.log(await PARTS[n]()); } catch (e) { failures++; console.log(`── ${n}\n  FAIL part stopped — ${e.message.split('\n')[0]}`); }
  }));
  await browser.close();
  console.log(failures ? `\n${failures} FAILED` : '\nall passed');
  process.exit(failures ? 1 : 0);
})();
