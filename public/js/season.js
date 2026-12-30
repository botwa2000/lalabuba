// Seasonal theme of the home screen (server switch: lib/season.js, GET /api/season).
// "advent" shows the Advent calendar's entries (advent.js); "winter" shows links to
// the winter pictures in the same places: home banner, colouring-panel pill, finish
// card. No answer from the server = neither.
import { getCurrentLang } from './i18n.js';
import { setAdventOn, openFromLink } from './advent.js';

let info = null, infoLang = null;

async function load() {
  const lang = getCurrentLang();
  if (info && infoLang === lang) return info;
  const r = await fetch(`/api/season?lang=${encodeURIComponent(lang)}`);
  if (!r.ok) throw new Error(`season ${r.status}`);
  info = await r.json(); infoLang = lang;
  return info;
}

/** Show the current theme's entries (start, and after a language change). */
export async function refreshSeason() {
  let s;
  try { s = await load(); } catch { s = { theme: null, winter: null }; }
  setAdventOn(s.theme === 'advent');
  const w = s.theme === 'winter' && s.winter && /^\/[^/]/.test(s.winter.url || '') ? s.winter : null;
  for (const id of ['winter-banner', 'winter-pill', 'celebration-winter']) {
    const a = document.getElementById(id);
    if (!a) continue;
    a.hidden = !w;
    if (!w) continue;
    a.href = w.url;
    if (id === 'winter-banner') {
      document.getElementById('winter-banner-title').textContent = w.title;
      document.getElementById('winter-banner-line').textContent = w.line;
    } else {
      a.querySelector('span:last-child').textContent = id === 'winter-pill' ? w.name : w.title;
    }
  }
}

export async function initSeason() {
  await refreshSeason();
  openFromLink();
}
