// App-level events → the first-party beacon (public/js/t.js, window.lalaTrack).
// Generations are logged server-side by /api/generate-image, so generate events
// are not sent from here. Unknown event names are dropped by the server.
const EVENT_MAP = {
  coloring_completed: 'complete',
  draw_saved: 'save',
  draw_shared: 'share_art',
  print: 'print',
  challenge_created: 'challenge_create',
  gallery_opened: 'gallery_open',
  gallery_resume: 'gallery_resume', // R3: a saved picture continued (no props)
  // Coloring funnel: picture on the canvas → first colour → complete.
  image_generate_success: 'picture_open',
  picture_opened: 'picture_open',
  first_fill: 'first_fill',
  picture_abandoned: 'abandon',
};

export function track(event, props = {}) {
  const name = EVENT_MAP[event];
  if (!name) return;
  // Only small, non-identifying props: never the subject text.
  const safe = {};
  if (typeof props.difficulty === 'string') safe.difficulty = props.difficulty;
  // Library pictures say where they were opened from (Advent door, G7 ready-made
  // pictures); anything else is a generated picture.
  if (name === 'picture_open') safe.source = ['library', 'advent', 'daily', 'rate_limited', 'reroll_cap', 'paused'].includes(props.source) ? props.source : "generated";
  if (typeof props.cid === 'string') safe.cid = props.cid;
  if (['share', 'whatsapp', 'copy'].includes(props.via)) safe.via = props.via;
  if (Number.isFinite(props.pct)) safe.pct = props.pct;
  if (name === 'complete' && props.mode === 'autofill') safe.mode = 'autofill';
  try { window.lalaTrack?.(name, Object.keys(safe).length ? safe : undefined); } catch (_) {}
}
