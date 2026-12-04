// wip.js — started (unfinished) pictures kept on this device (growth plan R3).
// A feature the child uses, not analytics: nothing here is sent anywhere. The
// only beacon is `gallery_resume` (no props, no ID) when a picture is continued.
// Own IndexedDB database so the Journal's 'lalabuba-gallery' schema is untouched.
// A picture leaves this store when it is finished (main.js celebrate → deleteWip).

const DB_NAME = 'lalabuba-wip';
const STORE = 'wip';
const MAX_ENTRIES = 6;

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' });
    };
    req.onsuccess = (e) => resolve(e.target.result);
    req.onerror = () => reject(req.error);
  });
}

function tx(db, mode, fn) {
  return new Promise((res, rej) => {
    const t = db.transaction(STORE, mode);
    const out = fn(t.objectStore(STORE));
    t.oncomplete = () => res(out && 'result' in out ? out.result : undefined);
    t.onerror = () => rej(t.error);
  });
}

/** Newest first. */
export async function listWip() {
  const db = await openDB();
  const all = await tx(db, 'readonly', (s) => s.getAll());
  return (all || []).sort((a, b) => (b.updated || '').localeCompare(a.updated || ''));
}

export async function saveWip(entry) {
  const db = await openDB();
  await tx(db, 'readwrite', (s) => s.put(entry));
  const all = await listWip();
  if (all.length > MAX_ENTRIES) {
    await tx(db, 'readwrite', (s) => { for (const a of all.slice(MAX_ENTRIES)) s.delete(a.id); });
  }
}

export async function deleteWip(id) {
  if (id == null) return;
  const db = await openDB();
  await tx(db, 'readwrite', (s) => s.delete(id));
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/**
 * Fill `container` with up to `max` started pictures (thumbnail + % done).
 * Tap → onResume(item). Hides `hideEl` (or the container) when there are none.
 */
export async function renderWipStrip(container, onResume, { max = 3, hideEl = container } = {}) {
  if (!container) return;
  let items = [];
  try { items = await listWip(); } catch { items = []; }
  items = items.slice(0, max);
  container.innerHTML = '';
  for (const it of items) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'wip-card';
    b.dataset.wipId = String(it.id);
    b.innerHTML = `<img class="wip-thumb" src="${it.thumb}" alt="${esc(it.subject)}" loading="lazy">`
      + (Number.isFinite(it.pct) ? `<span class="wip-pct">${Math.round(it.pct)}%</span>` : '')
      + `<span class="wip-label">${esc(it.subject)}</span>`;
    b.addEventListener('click', () => onResume(it));
    container.appendChild(b);
  }
  if (hideEl) hideEl.hidden = !items.length;
}
