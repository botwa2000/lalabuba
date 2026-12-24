// Web → app banner (public/js/app-banner.js): right store per device, attribution, honest text.
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { storeFor } from '../public/js/app-banner.js';

const UA = {
  android: 'Mozilla/5.0 (Linux; Android 14; SM-S928B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36',
  iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
  mac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15',
  windows: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
  fire: 'Mozilla/5.0 (Linux; Android 11; KFTRWI) AppleWebKit/537.36 (KHTML, like Gecko) Silk/120.1 like Chrome/120.0 Safari/537.36',
};
assert.equal(storeFor(UA.android)?.name, 'play');
assert.equal(storeFor(UA.iphone)?.name, 'apple');
assert.equal(storeFor(UA.mac, 5)?.name, 'apple', 'iPadOS');
assert.equal(storeFor(UA.mac, 0), null, 'Mac');
assert.equal(storeFor(UA.windows, 10), null, 'touch laptop');
assert.equal(storeFor(UA.fire, 5), null, 'Amazon tablet has no Play store');
// What the app reads back (UsageService.parseReferrer) after Play hands over the referrer.
const ref = new URLSearchParams(new URL(storeFor(UA.android).url).searchParams.get('referrer'));
assert.equal(ref.get('utm_source'), 'web-banner');
assert.equal(ref.get('utm_campaign'), 'finish_card');

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const link = read('public/index.html').match(/<a id="app-banner-link"[^>]*>/)[0];
// The site sends no referrer; Apple needs the bare origin to attribute a web visit.
assert.match(link, /referrerpolicy="origin"/);
assert.doesNotMatch(link, /noreferrer/, 'rel=noreferrer would override referrerpolicy');
assert.match(read('lib/stats-extra.js'), /s === "web-banner"/, 'dashboard names the origin');
const i18n = read('public/js/i18n.js');
for (const k of ['appBannerTitle', 'appBannerText', 'appBannerBtn', 'appBannerClose']) assert.equal(i18n.split(`    ${k}: `).length - 1, 12, k);
assert.match(read('public/js/main.js'), /^  initAppBanner\(\);/m, 'buttons are wired up');
console.log('app banner: all checks passed');
