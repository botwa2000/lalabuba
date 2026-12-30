// Interactive Advent calendar (growth plan R1, 2026-12-04).
// 24 doors, each a reviewed library picture (GET /api/advent). Doors up to today
// (the device's local date) open; later doors stay shut. Opened doors are kept on
// this device (localStorage lb_advent) — that is the calendar itself, nothing is
// sent with it. Shown only while Advent is the server's theme (season.js → setAdventOn). A door opens its picture on the canvas via
// the 'lalabuba:open-picture' event (main.js), never a generation.
import { t, getCurrentLang } from './i18n.js';

const KEY = 'lb_advent';

// Where the calendar was opened from (home banner, colouring-panel pill, finish
// card, a topic/Christmas page link) — sent as advent_door's `source`, so each
// placement's door opens can be compared (December placement, 2026-12-06).
let entry = null;

// Set by season.js from the server's switch; off until the server says otherwise.
let on = false;
export function setAdventOn(v) { on = !!v; refreshAdventEntry(); }

/** Pure: which day of Advent `d` (a Date, local time) is — 0 outside the season,
 *  1–24 in December, 24 from Christmas until 6 January. */
export function adventDay(d) {
  const m = d.getMonth(), day = d.getDate();
  if (m === 11) return Math.min(day, 24);
  if (m === 0 && day <= 6) return 24;
  return 0;
}

const today = () => new Date();
const localIso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

function loadState() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (s && Array.isArray(s.opened)) return { opened: s.opened.filter((n) => Number.isInteger(n) && n >= 1 && n <= 24), last: s.last || null, year: s.year || null };
  } catch { /* fresh */ }
  return { opened: [], last: null, year: null };
}
function saveState(s) { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* private mode */ } }

function consented() {
  try { const p = JSON.parse(localStorage.getItem('lala_cookie_consent') || 'null'); return !!(p && p.analytics); } catch { return false; }
}

let data = null, dataLang = null;
async function loadDoors() {
  const lang = getCurrentLang();
  if (data && dataLang === lang) return data;
  const r = await fetch(`/api/advent?lang=${encodeURIComponent(lang)}`);
  if (!r.ok) throw new Error(`advent ${r.status}`);
  data = await r.json(); dataLang = lang;
  return data;
}

function seasonYear(d) { return d.getMonth() === 0 ? d.getFullYear() - 1 : d.getFullYear(); }

// Remember the door on this device and count it (lever metric, M3).
function recordDoor(door) {
  const now = today();
  const s = loadState();
  // A new season starts with every door shut again.
  if (s.year !== seasonYear(now)) { s.opened = []; s.last = null; s.year = seasonYear(now); }
  // "Came back": this device opened a door on an earlier day. Read from the
  // calendar's own storage, so sent only with analytics consent (M2 rule).
  const again = !!(s.last && s.last < localIso(now));
  if (!s.opened.includes(door.day)) s.opened.push(door.day);
  s.last = localIso(now);
  saveState(s);
  const props = { day: door.day };
  if (entry) props.source = entry;
  if (consented()) props.again = again;
  window.lalaTrack?.('advent_door', props);
  refreshAdventEntry();
}

/** Mark a door opened without counting it (opened via "today's picture", R2). */
export function markDoorOpened(day) {
  const now = today();
  const s = loadState();
  if (s.year !== seasonYear(now)) { s.opened = []; s.last = null; s.year = seasonYear(now); }
  if (!s.opened.includes(day)) s.opened.push(day);
  s.last = localIso(now);
  saveState(s);
  refreshAdventEntry();
}

/** Today's door: { day, opened } while the calendar is on, else null. Between the
 *  first Advent Sunday and 1 December: { day: 1, soon: true } (every door shut). */
export function todayDoor() {
  if (!on) return null;
  const now = today();
  const day = adventDay(now);
  if (!day) return { day: 1, opened: false, soon: true };
  const s = loadState();
  return { day, opened: s.year === seasonYear(now) && s.opened.includes(day) };
}

/** Home banner + panel pill text for today (also after a door opens or the language changes). */
export function refreshAdventEntry() {
  const st = todayDoor();
  const banner = document.getElementById('advent-banner');
  if (banner) {
    banner.hidden = !st;
    if (st) {
      const line = st.soon ? t('adventLocked', 1) : st.opened ? t('adventBannerDone', st.day) : t('adventBannerOpen', st.day);
      document.getElementById('advent-banner-line').textContent = line;
      document.getElementById('advent-banner-day').textContent = String(st.day);
      banner.classList.toggle('done', st.opened);
      banner.setAttribute('aria-label', `${t('adventPill')} · ${line}`);
    }
  }
  const pill = document.getElementById('advent-pill');
  if (pill) {
    pill.hidden = !st;
    const dEl = document.getElementById('advent-pill-day');
    if (dEl && st) dEl.textContent = String(st.day);
  }
}

/** Finish card: "🎄 Open today's door" (or the calendar once today's door is open). */
export function fillCelebrationAdvent() {
  const btn = document.getElementById('celebration-advent');
  if (!btn) return;
  const st = todayDoor();
  btn.hidden = !st;
  if (st) btn.textContent = st.opened || st.soon ? `🎄 ${t('adventPill')}` : t('adventFinishBtn');
}

function openPicture(door) {
  closeModal();
  const pic = { url: door.url, label: door.label, subject: door.subject, difficulty: door.difficulty || 'easy' };
  window.dispatchEvent(new CustomEvent('lalabuba:open-picture', { detail: { pic, source: 'advent' } }));
}

function closeModal() {
  const m = document.getElementById('advent-modal');
  if (!m) return;
  m.classList.add('hidden');
  m.setAttribute('aria-hidden', 'true');
}

async function render() {
  const grid = document.getElementById('advent-grid');
  const note = document.getElementById('advent-note');
  if (!grid) return;
  note.textContent = '';
  let d;
  try { d = await loadDoors(); } catch { note.textContent = t('genFailed'); return; }
  const now = today();
  const dayNow = adventDay(now);
  const s = loadState();
  const opened = s.year === seasonYear(now) ? s.opened : [];
  grid.innerHTML = '';
  const doors = [...d.doors];
  if (dayNow >= 24 && d.bonus && opened.includes(24)) doors.push({ ...d.bonus, day: 24, bonus: true });
  for (const door of doors) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'advent-door';
    const open = door.day <= dayNow;
    if (!open) b.classList.add('locked');
    if (door.day === dayNow && !door.bonus && !opened.includes(door.day)) b.classList.add('today');
    if (door.day === 24) b.classList.add('day24');
    const wasOpened = opened.includes(door.day) && !door.bonus;
    if (open && (wasOpened || door.bonus)) {
      b.classList.add('opened');
      const img = document.createElement('img');
      img.src = door.url; img.alt = door.label; img.loading = 'lazy';
      b.appendChild(img);
      const n = document.createElement('span');
      n.className = 'advent-num'; n.textContent = door.bonus ? '🎁' : String(door.day);
      b.appendChild(n);
    } else {
      b.textContent = door.day === 24 ? '24 ⭐' : String(door.day);
    }
    b.setAttribute('aria-label', open ? `${door.day} · ${door.label}` : `${door.day} 🔒`);
    b.addEventListener('click', async () => {
      if (!open) { note.textContent = t('adventLocked', door.day); return; }
      if (door.bonus) { openPicture(door); return; }
      recordDoor(door);
      if (door.day === 24 && !wasOpened) {
        // Door 24's surprise: it opens inside the calendar, showing its picture
        // and a bonus picture (🎁) next to it; the child picks one.
        await render();
        note.textContent = t('adventDoor24');
        return;
      }
      openPicture(door);
    });
    grid.appendChild(b);
  }
}

export async function openAdvent(from = null) {
  const m = document.getElementById('advent-modal');
  if (!m) return;
  entry = from;
  m.classList.remove('hidden');
  m.setAttribute('aria-hidden', 'false');
  await render();
}

export function initAdvent() {
  refreshAdventEntry();
  document.getElementById('advent-pill')?.addEventListener('click', () => openAdvent('panel'));
  document.getElementById('advent-banner')?.addEventListener('click', () => openAdvent('home'));
  document.getElementById('close-advent-modal')?.addEventListener('click', closeModal);
  const m = document.getElementById('advent-modal');
  m?.addEventListener('click', (e) => { if (e.target === m) closeModal(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && m && !m.classList.contains('hidden')) closeModal(); });
}

/** Links from topic pages: /?advent=1 opens the calendar, if it is on. */
export function openFromLink() {
  if (on && new URLSearchParams(location.search).get('advent') === '1') openAdvent('page');
}
