// Web → app banner (growth plan G5, 2026-12-24).
// One slim bar above the finish card for phones and tablets, after the first
// finished picture. It shows once per browser
// session: the flag lb_app_banner lives in sessionStorage (gone when the tab
// closes) and is never sent. A plain link; nothing loads from a store until it
// is tapped. Lever metric: app_banner {act: shown | click | dismiss} → installs
// with source "web-banner" (Play) / web referrer lalabuba.com (App Store).
const KEY = 'lb_app_banner';
const PLAY = 'https://play.google.com/store/apps/details?id=com.lalabuba.lalabuba&referrer='
  + encodeURIComponent('utm_source=web-banner&utm_medium=web&utm_campaign=finish_card');
const APPLE = 'https://apps.apple.com/app/id6761691648';

/** Pure: the store for this browser, or null (desktop, Amazon tablets without Play). */
export function storeFor(ua, touchPoints = 0) {
  if (/\bSilk\/|\bKF[A-Z]{2,}\b/.test(ua)) return null;
  if (/Android/i.test(ua)) return { name: 'play', url: PLAY };
  // iPadOS Safari says "Macintosh"; only the touch screen tells it from a Mac.
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && touchPoints > 1)) return { name: 'apple', url: APPLE };
  return null;
}

let done = false; // also covers browsers where sessionStorage throws
function shownThisSession() {
  if (done) return true;
  try { return sessionStorage.getItem(KEY) === '1'; } catch { return false; }
}
function markShown() {
  done = true;
  try { sessionStorage.setItem(KEY, '1'); } catch { /* private mode: `done` is enough */ }
}

const count = (act) => window.lalaTrack?.('app_banner', { act });
const el = (id) => document.getElementById(id);
function show(on) {
  el('app-banner').hidden = !on;
  el('celebration').classList.toggle('has-app-banner', on); // the card makes room (modals.css)
}

/** Finish card opened. `eligible` = first finish of this picture. */
export function fillAppBanner(eligible) {
  if (!el('app-banner')) return;
  const store = storeFor(navigator.userAgent, navigator.maxTouchPoints || 0);
  const on = !!(eligible && store && !shownThisSession());
  show(on);
  if (!on) return;
  el('app-banner-link').href = store.url;
  markShown();
  count('shown');
}

export function initAppBanner() {
  el('app-banner-link')?.addEventListener('click', () => count('click'));
  el('app-banner-close')?.addEventListener('click', () => { count('dismiss'); show(false); });
}
