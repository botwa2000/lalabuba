// Today's picture + tomorrow's teaser (growth plan R2, 2026-12-04).
// GET /api/daily-picture?lang=&date= (the device's local date). 1–24 Dec today's
// picture is the Advent door of the day. Home shows today's picture as a card
// (tap = open it on the canvas, no generation) with "Tomorrow: …" under it; the
// finish card repeats the teaser. Gentle by design: no countdown, no streak.
import { t, getCurrentLang } from './i18n.js';
import { markDoorOpened } from './advent.js';

const localIso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

let cache = null, cacheKey = '';
async function load() {
  const key = `${getCurrentLang()}|${localIso(new Date())}`;
  if (cache && cacheKey === key) return cache;
  const r = await fetch(`/api/daily-picture?lang=${encodeURIComponent(getCurrentLang())}&date=${localIso(new Date())}`);
  if (!r.ok) throw new Error(`daily ${r.status}`);
  cache = await r.json(); cacheKey = key;
  return cache;
}

/** "Tomorrow: …" in the current language, or '' when unknown. */
export function tomorrowText(d = cache) {
  const tm = d && d.tomorrow;
  if (!tm || !tm.label) return '';
  return tm.advent ? t('tomorrowTeaserAdvent', tm.advent, tm.label) : t('tomorrowTeaser', tm.label);
}

export async function refreshDailyPicture() { return render(); }

async function render() {
  const box = document.getElementById('daily-pic');
  if (!box) return;
  let d;
  try { d = await load(); } catch { box.hidden = true; return; }
  if (!d.today || !/^\/img\/g\//.test(d.today.url || '')) { box.hidden = true; return; }
  document.getElementById('daily-pic-img').src = d.today.url;
  document.getElementById('daily-pic-name').textContent = d.today.label;
  document.getElementById('daily-pic-tomorrow').textContent = tomorrowText(d);
  box.hidden = false;
}

/** Fill the finish card's teaser line (main.js, on completion). */
export function fillCelebrationTeaser() {
  const el = document.getElementById('celebration-tomorrow');
  if (!el) return;
  const text = tomorrowText();
  el.textContent = text;
  el.hidden = !text;
}

export function initDailyPicture() {
  document.getElementById('daily-pic-open')?.addEventListener('click', async () => {
    let d;
    try { d = await load(); } catch { return; }
    if (!d.today) return;
    window.lalaTrack?.('daily_open', d.today.advent ? { day: d.today.advent } : undefined);
    // In Advent today's picture is today's door: the calendar shows it as opened.
    if (d.today.advent) markDoorOpened(d.today.advent);
    const pic = { url: d.today.url, label: d.today.label, subject: d.today.subject, difficulty: 'easy' };
    window.dispatchEvent(new CustomEvent('lalabuba:open-picture', { detail: { pic, source: 'daily' } }));
  });
  render();
}
