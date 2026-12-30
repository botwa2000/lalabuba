import { state, DEBUG, LEVEL_DEFAULTS } from './state.js';
import { PALETTES, EXAMPLE_SUGGESTIONS, randomCardSubject, getDailyChallenge, getTranslatedDailyWord, getTranslatedSubject, getSemanticPaletteOrder } from './data.js';
import { sanitizeSubject } from './data.js';
import { CRAYON_PACKS, packById, isPackUnlocked, unlockedPaletteIds, packsUnlockedAt } from './data.js';
import { saveArtwork, initGalleryHandlers, openGalleryModal } from './gallery.js';
import { recordCompletion, recordShare, recordSave, recordChallengeCreated, getProgress, isExtremeUnlocked } from './progress.js';
import { awardForCompletion, addArtSticker, weekScene, SCENE_SUBJECTS } from './scenes.js';
import { isSoundOn, toggleSound, playComplete, bounce, sparkleBurst } from './fx.js';
import { isNarrateOn, toggleNarrate, narrateSupported, speak } from './narrate.js';
import { animateCompletion, setRedrawHook } from './canvas.js';
import { initFirstFillHint, updateTapHint, celebrateFirstFill } from './first-fill-hint.js';
import { track } from './analytics.js';
import { resetPictureRating } from './feedback.js';
import { t, applyTranslations, setLanguage, getCurrentLang } from './i18n.js';
import { syncProgressToServer, openCommunityModal } from './community.js';
import {
  form, subjectInput, showNumbersInput, difficultySelect,
  paletteSelect, previewCanvas, drawCanvas, printButton, downloadButton,
  debugPanel,
} from './dom.js';
import {
  renderGeneratedImage, findRegionAt, fillRegion, floodFillAt, undoLastFill, hexToRgb, redrawCanvas,
} from './canvas.js';
import {
  activePalette, setStatus, renderLegend, setColorCount, showLoading, hideLoading,
  openMaxPicker, closeMaxPicker, flashPaletteSwatch,
} from './ui.js';
import { generatePage, requestGeneratedImage } from './generate.js';
import { initDrawingTool, setPaintEndCallback, setStrokeEndCallback, updateDrawCanvasMode, creditDrawPenSticker } from './drawing.js';
import { numberedCapFor, pickMeaningfulTargets, freeComplete, isCovered } from './completion-core.js';
import { initShareHandlers, loadFromShare, challengeCid } from './share.js?v=435';
import { initAdvent, openAdvent, fillCelebrationAdvent } from './advent.js';
import { initSeason, refreshSeason } from './season.js';
import { initAppBanner, fillAppBanner } from './app-banner.js';
import { initDailyPicture, refreshDailyPicture, fillCelebrationTeaser } from './daily-pic.js';
import { initReportPicture } from './report.js';
import { saveWip, deleteWip, renderWipStrip } from './wip.js';
import { initZoom, getCanvasCoords, isPanMode } from './zoom.js';
import { initOnboarding } from './onboarding.js';
import { getDrawingConfig } from './config.js';

function formatTime(ms) {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) return `${h}:${String(m).padStart(2,'0')}:${String(sec).padStart(2,'0')}`;
  return `${m}:${String(sec).padStart(2,'0')}`;
}

// ─── Journal badge dot + days-colored pill ──────────────────────────────────
const JOURNAL_DIRTY_KEY = 'lalabuba-journal-dirty';

function markJournalDirty() {
  try { localStorage.setItem(JOURNAL_DIRTY_KEY, '1'); } catch {}
  const dot = document.getElementById('journal-dot');
  if (dot) dot.hidden = false;
}

function clearJournalDirty() {
  try { localStorage.removeItem(JOURNAL_DIRTY_KEY); } catch {}
  const dot = document.getElementById('journal-dot');
  if (dot) dot.hidden = true;
}

// Kid-friendly toast for freshly-earned stickers from a record* event. Shows the
// first new sticker (the most significant) via setStatus, lights the Journal
// "new" dot, and keeps the masterpiece count badge in sync.
function cap(id) { return id.charAt(0).toUpperCase() + id.slice(1); }
function toastNewBadges(newBadges) {
  if (!newBadges || !newBadges.length) return;
  const b = newBadges[0];
  try { setStatus(t('stickerEarnedToast', b.emoji, t(`badge${cap(b.id)}Title`))); } catch {}
  markJournalDirty();
  refreshJournalCount();
}

function refreshDaysColoredPill() {
  const pill = document.getElementById('days-colored-pill');
  if (!pill) return;
  let days = 0;
  try { days = getProgress().daysColored || 0; } catch {}
  if (days > 0) {
    pill.textContent = t('daysColoredPill', days);
    pill.hidden = false;
  } else {
    pill.hidden = true;
  }
}

// Masterpiece count badge on the Journal icon. The header previously showed only
// a boolean "new" dot, so a child who finished 2 pictures saw no "2" anywhere up
// top — they read the days-colored pill ("1 day") as a wrong count. This surfaces
// the real masterpiece tally on the Journal button so the count is unambiguous,
// and doubles as the always-visible "you have rewards here" announcement.
function refreshJournalCount() {
  let n = 0;
  try { n = getProgress().totalCompleted || 0; } catch {}
  const badge = document.getElementById('journal-count');
  if (badge) {
    if (n > 0) {
      badge.textContent = n > 99 ? '99+' : String(n);
      badge.hidden = false;
    } else {
      badge.hidden = true;
    }
  }
  // rewards-teaser stays visible in hero state always (CSS hides it in coloring state).
  // The journal dot/pulse draws attention on first visit.
  const jbtn = document.getElementById('journal-btn');
  if (jbtn) jbtn.classList.toggle('attention', n === 0);
}

// The meaningful areas of the picture = the largest K regions (excluding the
// outer background, K = difficulty-scaled numberedCapFor). Computed from the
// per-pixel region sets that precompute builds in BOTH modes, so free-colour
// pages have a target set even though they never draw number badges. The cap /
// threshold / selection math lives in completion-core.js (unit-tested).
function meaningfulTargets() {
  if (!state.regionPixels || state.regionPixels.size === 0) return [];
  // Cache per image: this runs on every fill, and sorting all regions (thousands
  // on Extreme) each time would be wasteful. Invalidated on new image / difficulty
  // change (state.numberTargets = null).
  if (state.numberTargets) return state.numberTargets;
  const cap = numberedCapFor(difficultySelect.value, getDrawingConfig());
  const entries = [...state.regionPixels.entries()].map(([id, px]) => [id, px.length]);
  state.numberTargets = pickMeaningfulTargets(entries, cap, state.backgroundRegionId);
  return state.numberTargets;
}

// Which target areas count as coloured in free mode: tap/paint fills, PLUS areas
// the child covered enough by freehand (pencil) on the draw layer. Coverage is
// measured forgivingly (≥45% of the area's pixels) because children colour
// unevenly, leaving white gaps — that should still count as "done".
function freeColouredRegions(targets) {
  const covered = new Set();
  for (const id of targets) if (state.completedRegions.has(id)) covered.add(id);
  // Only read back the freehand layer if the brush was actually used. Tap-only
  // colouring (the common case) never touches getImageData — this is what keeps
  // checkCompletion cheap on every fill and avoids the page freezing.
  if (!state.hasFreehand) return covered;
  try {
    const dctx = drawCanvas.getContext('2d');
    const dw = drawCanvas.width, dh = drawCanvas.height;
    if (dw && dh) {
      const data = dctx.getImageData(0, 0, dw, dh).data;
      for (const id of targets) {
        if (covered.has(id)) continue;
        const px = state.regionPixels.get(id);
        if (!px || !px.length) continue;
        const step = Math.max(1, Math.floor(px.length / 400));
        let cov = 0, cnt = 0;
        for (let i = 0; i < px.length; i += step) {
          if (data[px[i] * 4 + 3] > 20) cov++;
          cnt++;
        }
        if (isCovered(cov, cnt)) covered.add(id);
      }
    }
  } catch { /* getImageData can throw on a tainted canvas; ignore */ }
  return covered;
}

// Any freehand marks at all (sampled) — gates the manual finish button so it
// can't claim a reward on a page the child only lightly doodled-then-cleared.
function hasPencilMarks() {
  if (!state.hasFreehand) return false;
  try {
    const dctx = drawCanvas.getContext('2d');
    const dw = drawCanvas.width, dh = drawCanvas.height;
    if (!dw || !dh) return false;
    const data = dctx.getImageData(0, 0, dw, dh).data;
    for (let i = 3; i < data.length; i += 4 * 13) { if (data[i] > 20) return true; }
    return false;
  } catch { return false; }
}

// How far the current picture is: coloured areas / areas that count. The same
// areas checkCompletion judges (numbered areas, or the free-colour targets).
function pictureProgress() {
  const numbersOn = showNumbersInput.checked && !state.isFreeMode;
  if (numbersOn) {
    if (!state.regionColorMap || !state.regionColorMap.size) return null;
    const ids = [...state.regionColorMap.keys()];
    return { done: ids.filter((id) => state.completedRegions.has(id)).length, total: ids.length };
  }
  const targets = meaningfulTargets();
  if (!targets.length) return null;
  const covered = freeColouredRegions(targets);
  return { done: targets.filter((id) => covered.has(id)).length, total: targets.length };
}

// Visible "🎨 ▰▰▱ 7 / 12" on the canvas, so a child can see how close they are.
// Growth plan L12b (CP1+, 2026-11-28): 15 pictures abandoned vs 2 finished, easy
// ones left at a median of 13 % coloured. So: a bar, a nudge at 25 % / 50 % / 75 %
// (once each per picture), and from 75 % "✨ Fill the rest" as a reward.
const colorProgressEl = document.getElementById('color-progress');
const colorProgressFill = document.getElementById('color-progress-fill');
const colorProgressText = document.getElementById('color-progress-text');
const nudgeEl = document.getElementById('color-nudge');
const autofillBtn = document.getElementById('autofill-btn');
const NUDGES = [[0.75, 'nudge75'], [0.5, 'nudge50'], [0.25, 'nudge25']];
const AUTOFILL_AT = 0.75;
let nudgeTimer = null;

function showNudge(key) {
  if (!nudgeEl) return;
  nudgeEl.textContent = t(key);
  nudgeEl.hidden = false;
  try { speak(t(key)); } catch {}
  clearTimeout(nudgeTimer);
  nudgeTimer = setTimeout(() => { nudgeEl.hidden = true; }, 3200);
}

function hideNudges() {
  clearTimeout(nudgeTimer);
  if (nudgeEl) nudgeEl.hidden = true;
  if (autofillBtn) autofillBtn.hidden = true;
}

function showProgress(p) {
  state.progress = p;
  if (!colorProgressEl) return;
  if (!p || !p.total || !state.firstFillTracked) { colorProgressEl.hidden = true; hideNudges(); return; }
  const done = Math.min(p.done, p.total);
  const ratio = done / p.total;
  colorProgressEl.hidden = false;
  if (colorProgressFill) colorProgressFill.style.width = `${Math.round(ratio * 100)}%`;
  if (colorProgressText) colorProgressText.textContent = `${done} / ${p.total}`;
  colorProgressEl.setAttribute('aria-label', `${done} / ${p.total}`);
  colorProgressEl.classList.toggle('color-progress--done', done >= p.total);

  const finished = done >= p.total || state.celebrationShown;
  // Highest milestone reached that wasn't shown yet for this picture (one at a time,
  // so a big double-tap fill from 20 % to 60 % shows "Halfway", not both).
  if (!finished) {
    state.nudgesShown = state.nudgesShown || new Set();
    const hit = NUDGES.find(([at]) => ratio >= at);
    if (hit && !state.nudgesShown.has(hit[1])) {
      for (const [at, key] of NUDGES) if (at <= hit[0]) state.nudgesShown.add(key);
      showNudge(hit[1]);
    }
  } else if (nudgeEl) nudgeEl.hidden = true;
  if (autofillBtn) autofillBtn.hidden = finished || ratio < AUTOFILL_AT;
}

// "✨ Fill the rest": colours every area still missing, one after another with a
// little sparkle, as one undo step. Colour-by-number gets each area's own colour;
// free colour gets the palette's colours in turn. Then the normal finish runs.
let autofilling = false;
async function autofillRest() {
  if (autofilling || state.celebrationShown || !state.paintedImageData) return;
  const numbersOn = showNumbersInput.checked && !state.isFreeMode;
  const palette = activePalette();
  let todo;
  if (numbersOn) {
    if (!state.regionColorMap?.size) return;
    todo = [...state.regionColorMap.entries()].filter(([id]) => !state.completedRegions.has(id))
      .map(([id, idx]) => [id, palette[idx]?.color]);
  } else {
    const targets = meaningfulTargets();
    const covered = freeColouredRegions(targets);
    todo = targets.filter((id) => !covered.has(id)).map((id, i) => [id, palette[i % palette.length]?.color]);
  }
  todo = todo.filter(([, hex]) => !!hex);
  if (!todo.length) { checkCompletion(); return; }
  autofilling = true;
  if (autofillBtn) autofillBtn.hidden = true;
  if (nudgeEl) nudgeEl.hidden = true;
  state.autofillUsed = true;
  const batch = [];
  const step = Math.max(20, Math.min(90, Math.round(1200 / todo.length)));
  const canvas = previewCanvas;
  try {
    for (const [id, hex] of todo) {
      const completedBefore = state.completedRegions.has(id);
      state.completedRegions.add(id);
      const r = fillRegion(id, hexToRgb(hex));
      if (r.success) batch.push({ regionId: id, record: r.record, completedBefore });
      else if (!completedBefore) state.completedRegions.delete(id);
      // Sparkle on the area just filled (its first pixel, mapped to the screen).
      try {
        const px = state.regionPixels.get(id);
        if (px?.length && canvas) {
          const mid = px[Math.floor(px.length / 2)];
          const rect = canvas.getBoundingClientRect();
          sparkleBurst(rect.left + ((mid % canvas.width) / canvas.width) * rect.width,
            rect.top + (Math.floor(mid / canvas.width) / canvas.height) * rect.height, 4);
        }
      } catch {}
      await new Promise((res) => setTimeout(res, step));
    }
  } finally {
    autofilling = false;
  }
  if (batch.length) {
    state.undoStack.push({ batch });
    if (state.undoStack.length > UNDO_MAX) state.undoStack.shift();
    updateUndoBtn();
  }
  checkCompletion();
}
autofillBtn?.addEventListener('click', () => { autofillRest().catch(() => { autofilling = false; }); });

// A picture that got its first colour and is left before it was finished:
// counted once with the share of areas coloured (5% steps) — the dashboard's
// "Unfinished pictures". Fired when the next picture replaces it or the page goes.
function reportAbandon() {
  if (!state.firstFillTracked || state.completionRecorded || state.abandonSent) return;
  state.abandonSent = true;
  const p = state.progress;
  const pct = p && p.total ? Math.round((100 * Math.min(p.done, p.total) / p.total) / 5) * 5 : 0;
  track('picture_abandoned', { difficulty: difficultySelect.value, pct });
  try { window.lalaTrack?.flush?.(); } catch {}
}
document.addEventListener('lalabuba:picture-leaving', reportAbandon);
window.addEventListener('pagehide', reportAbandon);

// ─── Started pictures kept on this device (growth plan R3) ────────────────────
// Saved ~2 s after the last fill, when the picture is replaced, and when the tab
// is hidden. Never sent anywhere; removed once the picture is finished.
let _wipTimer = null;
function wipHasProgress() {
  return !!(state.baseImageData && state.paintedImageData) &&
    (state.completedRegions.size > 0 || state.anyFillApplied || state.hasFreehand);
}
function captureWip() {
  clearTimeout(_wipTimer); _wipTimer = null;
  if (state.celebrationShown || state.completionRecorded || !wipHasProgress()) return;
  try {
    const W = previewCanvas.width, H = previewCanvas.height;
    const mk = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
    const art = mk(W, H); art.getContext('2d').putImageData(state.baseImageData, 0, 0);
    const fill = mk(W, H); fill.getContext('2d').putImageData(state.paintedImageData, 0, 0);
    const TH = 240, th = mk(TH, TH), tctx = th.getContext('2d');
    tctx.fillStyle = '#fff'; tctx.fillRect(0, 0, TH, TH);
    tctx.drawImage(fill, 0, 0, TH, TH);
    if (state.hasFreehand) tctx.drawImage(drawCanvas, 0, 0, TH, TH);
    const pr = (() => { try { return pictureProgress(); } catch { return null; } })();
    if (!state.wipId) state.wipId = Date.now();
    saveWip({
      id: state.wipId,
      updated: new Date().toISOString(),
      subject: subjectInput.value.trim() || state.lastSubject || '?',
      subjectEn: state.lastEnglishSubject || null,
      imageUrl: state.lastImageUrl || null,
      difficulty: difficultySelect.value,
      colorCount: state.colorCount,
      palette: paletteSelect.value,
      numbers: !!showNumbersInput.checked,
      lineArtDataUrl: art.toDataURL('image/png'),
      fillDataUrl: fill.toDataURL('image/png'),
      drawDataUrl: state.hasFreehand ? drawCanvas.toDataURL('image/png') : null,
      completedRegions: [...state.completedRegions],
      pct: pr && pr.total ? (100 * pr.done) / pr.total : undefined,
      thumb: th.toDataURL('image/jpeg', 0.8),
    }).then(refreshWipRow).catch(() => {});
  } catch { /* storage full / private mode: the picture just isn't kept */ }
}
function scheduleWipSave() {
  if (!wipHasProgress()) return;
  clearTimeout(_wipTimer);
  _wipTimer = setTimeout(captureWip, 2000);
}
// Fired synchronously before a new picture replaces this one (state intact).
document.addEventListener('lalabuba:picture-leaving', () => { captureWip(); state.wipId = null; });
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') captureWip(); });

function refreshWipRow() {
  const row = document.getElementById('wip-row');
  return renderWipStrip(document.getElementById('wip-list'), (it) => resumeFromHome(it), { max: 3, hideEl: row });
}
function resumeFromHome(item) {
  document.querySelector('.app')?.classList.remove('app-hero');
  const cp = document.querySelector('.config-panel');
  if (cp) {
    cp.classList.add('collapsed');
    cp.classList.remove('mobile-open');
    const toggleBtn = document.getElementById('panel-toggle');
    if (toggleBtn) toggleBtn.textContent = '▶';
  }
  continueArtwork(item);
}

function checkCompletion() {
  try { showProgress(pictureProgress()); } catch { /* progress display is best-effort */ }
  if (state.celebrationShown) return;
  scheduleWipSave();

  const numbersOn = showNumbersInput.checked && !state.isFreeMode;
  if (numbersOn) {
    // Guided colour-by-number: every numbered area must be filled.
    if (!state.regionColorMap || state.regionColorMap.size === 0) return;
    // Auto-complete regions too small to reliably tap (< 0.05% of canvas pixels).
    // These are valid coloring areas but slivers a finger/cursor can't hit precisely.
    if (state.regionAreaMap && previewCanvas) {
      const tiny = previewCanvas.width * previewCanvas.height * (getDrawingConfig().completion?.tinyRegionAutoRatio ?? 0.0005);
      for (const [id, area] of state.regionAreaMap) {
        if (area < tiny && !state.completedRegions.has(id)) state.completedRegions.add(id);
      }
    }
    if (![...state.regionColorMap.keys()].every((id) => state.completedRegions.has(id))) return;
  } else {
    // Free-colour: forgiving, self-scaling ~90% of the meaningful areas coloured
    // with ANY colour (tap/paint fill OR enough pencil coverage). This is the
    // logical finish + reward a numberless page used to lack entirely.
    const targets = meaningfulTargets();
    if (!targets.length) return;
    const covered = freeColouredRegions(targets);
    const done = targets.filter((id) => covered.has(id)).length;
    if (!freeComplete(targets.length, done, getDrawingConfig())) return;
  }

  celebrate();
}

// Manual finish (free-colour mode): the child taps "I'm finished!" to claim their
// reward whenever they feel done — the most reliable + motivating "done" signal
// for uneven/pencil colouring. Bypasses the ~90% auto-threshold (the child is the
// judge) but still requires that SOMETHING was coloured.
function finishColoringManually() {
  if (state.celebrationShown) return;
  const targets = meaningfulTargets();
  const covered = targets.length ? freeColouredRegions(targets) : new Set();
  const hasProgress =
    state.completedRegions.size > 0 || covered.size > 0 || hasPencilMarks() || state.anyFillApplied;
  if (!hasProgress) { setStatus(t('finishNeedsColor')); return; }
  celebrate();
}

function celebrate() {
  state.celebrationShown = true;
  const subjectText = subjectInput.value.trim() || '?';
  const elapsed = state.coloringStartTime ? Date.now() - state.coloringStartTime : 0;
  const timeEl = document.getElementById("celebration-time");
  if (timeEl) timeEl.textContent = elapsed > 0 ? t('celebTime', formatTime(elapsed)) : '';

  // Record progress + persist the masterpiece exactly ONCE per coloring session.
  // canvas.js clears state.celebrationShown on undo so the overlay can re-appear
  // after an undo-then-refill, and a piece continued from the Journal is already
  // counted — in BOTH cases recording again would double-count stats/badges and
  // save a duplicate artwork. state.completionRecorded gates the side-effects and
  // is reset only when a brand-new image loads (drawBaseImage) — never on undo.
  let progress = null;
  let newBadges = [];
  const firstTime = !state.completionRecorded;
  if (firstTime) {
    try {
      const r = recordCompletion({
        // English subject drives locale-stable theme (Explorer) classification;
        // fall back to the displayed text if no English original was captured.
        subject: state.lastEnglishSubject || subjectText,
        difficulty: difficultySelect.value,
        palette: paletteSelect.value,
        colorCount: state.colorCount,
        isCustom: !!state.lastSubjectIsCustom,
        isDaily: !!state.lastSubjectIsDaily,
      });
      progress = r.progress;
      newBadges = r.newBadges;
      // Sync progress to community server (fire-and-forget, best-effort).
      syncProgressToServer(progress).catch(() => {});
      // Crayon-pack unlocks: a completion that crosses a pack threshold reveals a
      // new palette — celebrate it (separate from sticker reveal so both show).
      try {
        const unlocked = packsUnlockedAt(progress.totalCompleted);
        if (unlocked.length) {
          const pk = unlocked[0];
          setStatus(t('crayonUnlockedToast', t(`pack${cap(pk.id)}Name`)));
        }
      } catch {}
      // Brush tool unlock: exactly at the threshold, show celebration.
      try {
        if (progress.totalCompleted === BRUSH_UNLOCK_AT) {
          setStatus(t('brushUnlockedToast'));
          syncBrushLock();
        }
      } catch {}
      // Sticker Scenes: theme-matched decoration drip + scene unlocks.
      try {
        const { newDecos, newScenes } = awardForCompletion(
          state.lastEnglishSubject || subjectText, progress.totalCompleted);
        if (newScenes && newScenes.length) {
          setStatus(t('sceneUnlockedToast', t(`scene${cap(newScenes[0].id)}Name`)));
          markJournalDirty();
        } else if (newDecos && newDecos.length) {
          setStatus(t('decoUnlockedToast', newDecos[0].emoji, newDecos.length));
          markJournalDirty();
        }
      } catch {}
    } catch {}
    state.completionRecorded = true;
    track('coloring_completed', { subject: state.lastEnglishSubject || subjectText, difficulty: difficultySelect.value,
      ...(state.autofillUsed ? { mode: 'autofill' } : {}) });
  } else {
    try { progress = getProgress(); } catch {}
  }

  const journalEl = document.getElementById("celebration-journal");
  if (journalEl) journalEl.textContent = t('celebJournalSaved');
  const statsEl = document.getElementById("celebration-stats");
  if (statsEl && progress) statsEl.textContent = t('celebStats', progress.totalCompleted, progress.streak);
  fillCelebrationTeaser(); // "Tomorrow: …" (growth plan R2)
  fillCelebrationAdvent(); // "🎄 Open today's door" (December)

  const stickerEl = document.getElementById("celebration-sticker");
  if (stickerEl) {
    if (newBadges && newBadges.length) {
      const b = newBadges[0]; // reveal the most significant new sticker
      const emoji = document.getElementById("sticker-emoji");
      const title = document.getElementById("sticker-title");
      const desc  = document.getElementById("sticker-desc");
      if (emoji) emoji.textContent = b.emoji;
      if (title) title.textContent = t(`badge${b.id.charAt(0).toUpperCase()}${b.id.slice(1)}Title`);
      if (desc)  desc.textContent  = t(`badge${b.id.charAt(0).toUpperCase()}${b.id.slice(1)}Desc`);
      stickerEl.hidden = false;
      markJournalDirty(); // new sticker waiting → badge dot on the Journal icon
    } else {
      stickerEl.hidden = true;
    }
  }
  markJournalDirty(); // a new masterpiece is always waiting in the Journal
  refreshDaysColoredPill();
  refreshJournalCount(); // keep the masterpiece count on the Journal icon in sync

  // Play the "comes to life" beat on the finished canvas, THEN slide in the
  // celebration card (animateCompletion resolves after the reveal + bounce +
  // sparkles + chime). Falls back to showing the card immediately on any error.
  const _showCeleb = () => {
    const c = document.getElementById("celebration");
    resetPictureRating(); // fresh 😍/🙂/😕 row for this picture
    c.classList.remove("hidden");
    c.setAttribute("aria-hidden", "false");
    fillAppBanner(firstTime); // web → app (growth plan G5)
    speak(t('narratePraise')); // read-aloud praise (no-op unless narration is on)
  };
  try { animateCompletion().then(_showCeleb, _showCeleb); } catch { _showCeleb(); }

  // Finished: no longer a started picture (R3).
  clearTimeout(_wipTimer); _wipTimer = null;
  if (state.wipId) { deleteWip(state.wipId).then(refreshWipRow).catch(() => {}); state.wipId = null; }
  if (!firstTime) return; // already saved this session — don't duplicate the artwork

  // Auto-save completed artwork to local gallery (with restoration data)
  let lineArtDataUrl = null;
  let fillDataUrl = null;
  if (state.baseImageData && state.paintedImageData) {
    const artC = document.createElement('canvas');
    artC.width = previewCanvas.width; artC.height = previewCanvas.height;
    artC.getContext('2d').putImageData(state.baseImageData, 0, 0);
    lineArtDataUrl = artC.toDataURL('image/png');

    const fillC = document.createElement('canvas');
    fillC.width = previewCanvas.width; fillC.height = previewCanvas.height;
    fillC.getContext('2d').putImageData(state.paintedImageData, 0, 0);
    fillDataUrl = fillC.toDataURL('image/png');

    // Capture the finished page as a reusable "art sticker" for Sticker Scenes —
    // the child's own picture becomes something they can place, resize and rotate.
    // 240px (was 120) so it stays crisp even at the max 3.5× scene scale; a
    // flat-fill PNG this size is still only a few KB and we cap to 24.
    try {
      const TH = 240;
      const thumbC = document.createElement('canvas');
      thumbC.width = TH; thumbC.height = TH;
      const tctx = thumbC.getContext('2d');
      tctx.imageSmoothingQuality = 'high';
      tctx.fillStyle = '#fff';
      tctx.fillRect(0, 0, TH, TH);
      tctx.drawImage(fillC, 0, 0, TH, TH);
      addArtSticker({
        subject: state.lastEnglishSubject || subjectInput.value.trim() || '',
        thumb: thumbC.toDataURL('image/png'),
        ts: Date.now(),
      });
      markJournalDirty();
    } catch { /* ignore capture failures */ }
  }
  saveArtwork({
    subject: subjectInput.value.trim() || '?',
    difficulty: difficultySelect.value,
    colorCount: state.colorCount,
    previewCanvas,
    drawCanvas,
    lineArtDataUrl,
    fillDataUrl,
    completedRegions: [...state.completedRegions],
  }).then(() => setStatus(t('gallerySaved'))).catch(() => {});
}

// ─── Theme toggle ────────────────────────────────────────────────────────────
(function() {
  const btn = document.getElementById('theme-toggle');
  if (!btn) return;

  function isDark() {
    return document.documentElement.getAttribute('data-theme') === 'dark';
  }

  function syncIcon() {
    const dark = isDark();
    const aria = dark ? t('themeToLight') : t('themeToDark');
    const icon = document.getElementById('theme-toggle-icon');
    const label = document.getElementById('theme-toggle-label');
    if (icon)  icon.textContent  = dark ? '☀️' : '🌙';
    if (label) label.textContent = aria;
    btn.setAttribute('aria-label', aria);
  }

  btn.addEventListener('click', () => {
    const next = isDark() ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    localStorage.setItem('lalabuba-theme', next);
    syncIcon();
    // Auto-close the ⚙️ settings menu after the choice is applied.
    const sm = document.getElementById('settings-menu');
    const st = document.getElementById('settings-toggle');
    if (sm) sm.hidden = true;
    if (st) st.setAttribute('aria-expanded', 'false');
  });

  syncIcon();
})();

// ─── Turnstile ───────────────────────────────────────────────────────────────
// Silent pre-load: widget starts off-screen at page load and obtains a token
// in the background. For ~99 % of real users the token is ready before Draw!
// is clicked — no popup, no interaction. The widget moves on-screen ONLY when
// CF explicitly needs a human click (before-interactive-callback).
window.onTurnstileSuccess = (token) => {
  state.turnstileToken = token;
  state.turnstileInteractive = false;
  document.body.classList.remove('ts-needs-interaction');
};
window.onTurnstileExpired = () => {
  state.turnstileToken = null;
  // Immediately restart the silent challenge so the next Draw! has a fresh token.
  const _el = document.getElementById('turnstile-widget');
  if (window.turnstile && _el) window.turnstile.reset(_el);
};
window.onTurnstileError = () => {
  state.turnstileToken = null;
  state.turnstileInteractive = false;
  document.body.classList.remove('ts-needs-interaction');
  // Retry after a short delay — avoids a tight loop if CF is temporarily down.
  const _el = document.getElementById('turnstile-widget');
  setTimeout(() => { if (window.turnstile && _el) window.turnstile.reset(_el); }, 3000);
};
// CF fires this just before showing the visual checkbox. The widget moves
// on-screen only while a drawing is waiting for a token (generate.js
// takeTurnstileToken); otherwise it stays off-screen until one is. Until
// 2026-11 the checkbox covered the page at load even for a visitor who only
// opened a ready-made picture from a coloring page, which needs no token.
window.onTurnstileBeforeInteractive = () => {
  state.turnstileInteractive = true;
  if (state.turnstileWaiting) document.body.classList.add('ts-needs-interaction');
};
// CF fires this after the user completes the interactive challenge.
window.onTurnstileAfterInteractive = () => {
  state.turnstileInteractive = false;
  document.body.classList.remove('ts-needs-interaction');
};

// Tokens are waited for, consumed and refreshed per request in generate.js
// (takeTurnstileToken) so Draw!, Again! and challenge links all behave the same.

// ─── Form submit ─────────────────────────────────────────────────────────────
let _pendingSeedOverride = null;
// When a card / daily-word / surprise sets this, the English original is used
// directly for the AI prompt (skips server translation). Cleared on manual input.
let _pendingEnglishSubject = null;
// Set true by either daily-word button so a finished daily-word picture credits
// the Daily Star sticker / mission. Cleared on manual input (see input handler).
let _pendingIsDaily = false;
// Where the current subject came from (card | daily | surprise | voice | scene …),
// sent with the generation for the stats dashboard; typed text = 'custom'.
let _pendingSource = null;

form.addEventListener("submit", async (event) => {
  event.preventDefault();

  const pendingEnglish = _pendingEnglishSubject;
  _pendingEnglishSubject = null;
  // Capture how the subject was chosen so completion can credit the right
  // stickers. A predefined card/daily/surprise sets pendingEnglish → not the
  // child's own typed idea (isCustom = false). When the child types their own
  // word, pendingEnglish is null → isCustom = true. isDaily is set only by the
  // daily-word buttons. The English subject (predefined original, else the typed
  // text) drives locale-stable theme classification in recordCompletion.
  state.lastSubjectIsCustom = !pendingEnglish;
  state.lastSubjectIsDaily = _pendingIsDaily;
  state.lastEnglishSubject = pendingEnglish || subjectInput.value.trim();
  state.generationSource = _pendingIsDaily ? 'daily' : (_pendingSource || (pendingEnglish ? 'card' : 'custom'));
  _pendingIsDaily = false;
  _pendingSource = null;
  // Pre-defined: use English original. Custom: use raw input (server will translate).
  const subject = pendingEnglish ?? sanitizeSubject(subjectInput.value);
  if (!subject) {
    setStatus(t('typeFirst'), true);
    return;
  }

  const submitButton = document.getElementById("generate-button");
  submitButton.disabled = true;
  showLoading(); // show immediately — don't wait for Turnstile (can take up to 15s)

  try {
    const seedOverride = _pendingSeedOverride;
    _pendingSeedOverride = null;
    state.paletteOverride = getSemanticPaletteOrder(
      pendingEnglish || subject, paletteSelect.value, PALETTES[paletteSelect.value]);
    // Re-render the legend in the new (semantic) order BEFORE the image draws, so
    // the displayed/highlighted swatch, the number badges, and the colour a tap
    // actually fills all use ONE consistent order. Without this the swatches kept
    // the old order while activePalette() switched to the new one — so a tap
    // filled a different colour than the one shown selected (e.g. red→blue).
    renderLegend();
    await generatePage(subject, seedOverride, !!pendingEnglish);
    updateFinishBtnVisibility();
  } catch (error) {
    hideLoading();
    setStatus(error.message || "Something went wrong.", true);
  } finally {
    submitButton.disabled = false;
  }
});

// ─── Refused subject → three safe ideas, one tap each ────────────────────────
// The safety filter's verdict stands (lib/moderation.js is not involved here);
// this only turns the refusal into a next step. Ideas come from the hero card
// pool: fixed, pre-written subjects, already in the child's language.
document.addEventListener('lalabuba:refused', () => {
  // The refused words are never shown back to the child: clear the search box
  // (input event → Draw! state + pending overrides reset) and drop a ?q= from a
  // shared link. Only /admin/stats shows them (lib/stats.js refusedSubjects).
  subjectInput.value = '';
  subjectInput.dispatchEvent(new Event('input', { bubbles: true }));
  state.lastEnglishSubject = '';
  // 🎲 Again! would redraw the (now empty) subject: disabled = greyed at 40 %
  // (.regen-btn:disabled). generate.js re-enables it after the next picture.
  const regen = document.getElementById('regen-button');
  if (regen) regen.disabled = true;
  try {
    const u = new URL(window.location.href);
    if (u.searchParams.has('q')) { u.searchParams.delete('q'); history.replaceState(history.state, '', u); }
  } catch { /* URL API unavailable → nothing to strip */ }
  const overlay = document.getElementById('canvas-error-overlay');
  if (!overlay) return;
  const lang = getCurrentLang();
  const pool = [...EXAMPLE_SUGGESTIONS];
  const picks = [];
  while (picks.length < 3 && pool.length) picks.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0]);
  const hint = document.createElement('p');
  hint.className = 'canvas-error-try';
  hint.textContent = t('unsafeTry');
  const row = document.createElement('div');
  row.className = 'canvas-error-ideas';
  for (const item of picks) {
    const label = item.labels?.[lang] || (item.subject.charAt(0).toUpperCase() + item.subject.slice(1));
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'canvas-error-idea';
    b.textContent = `${item.emoji} ${label}`;
    b.addEventListener('click', () => {
      subjectInput.value = label;
      _pendingEnglishSubject = item.subject;
      _pendingSource = 'refused_idea';
      form.requestSubmit();
    });
    row.appendChild(b);
  }
  overlay.classList.add('canvas-error-overlay--ideas');
  overlay.append(hint, row);
});

// ─── Ready-made pictures when drawing is paused / re-drawn too often (G7) ─────
// generate.js dispatches 'lalabuba:picks' with up to three reviewed library
// pictures that fit the child's words. One tap opens one on the canvas — no
// generation, so it works while new drawings are paused.
document.addEventListener('lalabuba:picks', (ev) => {
  const { kind, pictures } = ev.detail || {};
  const overlay = document.getElementById('canvas-error-overlay');
  if (!overlay || !pictures?.length) return;
  if (kind === 'reroll_cap') {
    // "Try different words": put the cursor in the search box, words kept to edit.
    subjectInput.focus({ preventScroll: true });
    subjectInput.select?.();
  }
  // reroll_cap / paused: the message itself already says "…color one of these".
  const hint = kind === 'rate_limited' ? Object.assign(document.createElement('p'), { className: 'canvas-error-try', textContent: t('readyPicksTry') }) : null;
  const row = document.createElement('div');
  row.className = 'canvas-error-pics';
  for (const pic of pictures) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'canvas-error-pic';
    const img = document.createElement('img');
    img.src = pic.url;
    img.alt = pic.label || pic.subject || '';
    img.width = 96; img.height = 96;
    img.loading = 'eager';
    const cap = document.createElement('span');
    cap.textContent = pic.label || pic.subject || '';
    b.append(img, cap);
    b.addEventListener('click', () => openReadyPicture(pic, kind));
    row.appendChild(b);
  }
  overlay.classList.add('canvas-error-overlay--ideas');
  overlay.append(...(hint ? [hint, row] : [row]));
});

async function openReadyPicture(pic, kind) {
  const label = pic.label || pic.subject || '';
  subjectInput.value = label;
  state.lastSubject = pic.subject || label;
  state.lastSource = kind;
  showLoading();
  try {
    await renderGeneratedImage(pic.url);
    state.lastImageUrl = pic.url;
    state.undoStack = [];
    const undoBtn = document.getElementById('undo-button');
    if (undoBtn) undoBtn.disabled = true;
    track('picture_opened', { source: kind, difficulty: pic.difficulty });
    setStatus(t('done'));
    const coloringHint = document.getElementById('coloring-hint');
    if (coloringHint) coloringHint.hidden = false;
    document.getElementById('regen-button').disabled = false;
  } catch {
    setStatus(t('genFailed'), true);
  } finally {
    hideLoading();
  }
}

// A library picture opened from outside the canvas (Advent door, R1): switch to
// the colouring layout like a shared picture link does (share.js), then open it.
window.addEventListener('lalabuba:open-picture', (e) => {
  const { pic, source } = e.detail || {};
  if (!pic || !/^\/img\/g\//.test(pic.url || '')) return;
  document.querySelector('.app')?.classList.remove('app-hero');
  const cp = document.querySelector('.config-panel');
  if (cp) {
    cp.classList.add('collapsed');
    cp.classList.remove('mobile-open');
    const toggleBtn = document.getElementById('panel-toggle');
    if (toggleBtn) toggleBtn.textContent = '▶';
  }
  openReadyPicture(pic, source || 'library');
});

// ─── Show numbers checkbox ───────────────────────────────────────────────────
showNumbersInput.addEventListener("change", () => {
  if (showNumbersInput.checked) {
    // Clear stale cached regions so overlayNumbers() always rebuilds fresh.
    // Prevents an empty map (built before segmentation completed) from persisting.
    state.numberRegions = null;
    state.regionColorMap = null;
  }
  redrawCanvas();
  updateFinishBtnVisibility();
});

// ─── Palette select ──────────────────────────────────────────────────────────
paletteSelect.addEventListener("change", async () => {
  state.paletteOverride = null; // user explicitly changed palette — clear semantic override
  renderLegend();
  updatePaletteChip();

  if (!state.currentImage) {
    return;
  }

  if (showNumbersInput.checked) {
    await renderGeneratedImage(state.currentImage);
  }
});

// ─── Difficulty select ───────────────────────────────────────────────────────
difficultySelect.addEventListener("change", () => {
  // Clamp selectedPaletteIndex to new palette size.
  const palette = activePalette();
  if (state.selectedPaletteIndex >= palette.length) {
    state.selectedPaletteIndex = 0;
  }
  renderLegend();
  state.numberTargets = null; // cap changed → recompute free-mode targets

  if (state.currentImage && showNumbersInput.checked) {
    renderGeneratedImage(state.currentImage).catch((error) => {
      setStatus(error.message || "Failed to redraw preview.", true);
    });
  }
});

// ─── Undo helpers ─────────────────────────────────────────────────────────────
const UNDO_MAX = 10;
const undoButton = document.getElementById('undo-button');

// First colour of the current picture (tap fill, paint or pencil) — counted once
// per picture for the dashboard funnel; canvas.js resets the flag on a new image.
function markFirstColour() {
  if (state.firstFillTracked) return;
  state.firstFillTracked = true;
  track('first_fill', { difficulty: difficultySelect.value });
  try { celebrateFirstFill(); } catch {}
  try { showProgress(pictureProgress()); } catch {}
}

function pushUndo(regionId, fillResult, completedBefore) {
  if (!fillResult.success) return;
  markFirstColour();
  state.undoStack.push({ regionId, record: fillResult.record, completedBefore });
  if (state.undoStack.length > UNDO_MAX) state.undoStack.shift();
  if (undoButton) undoButton.disabled = false;
}

function doUndo() {
  if (!state.undoStack.length) return;
  undoLastFill();
  if (undoButton) undoButton.disabled = state.undoStack.length === 0;
  setStatus(t('undoDone'));
  updateUndoBtn();
  try { showProgress(pictureProgress()); } catch {}
}

function updateUndoBtn() {
  if (undoButton) undoButton.disabled = state.undoStack.length === 0;
}

if (undoButton) undoButton.addEventListener('click', doUndo);

document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key === 'z' && !e.shiftKey) {
    e.preventDefault();
    doUndo();
  }
});

// ─── Canvas click ─────────────────────────────────────────────────────────────
let _lastClickMs = 0, _lastClickId = 0;

// Erase a single region by id, recording undo. Skips if already erased this stroke.
let _erasedThisStroke = new Set();
function eraseRegionById(regionId) {
  if (!regionId || _erasedThisStroke.has(regionId)) return;
  const pixels = state.regionPixels.get(regionId);
  if (!pixels) return;
  const paint = state.paintedImageData.data;
  const base  = state.baseImageData.data;
  const undoEntries = [];
  for (const idx of pixels) {
    const o = idx * 4;
    undoEntries.push(idx, paint[o], paint[o+1], paint[o+2], paint[o+3]);
    paint[o] = base[o]; paint[o+1] = base[o+1]; paint[o+2] = base[o+2]; paint[o+3] = base[o+3];
  }
  const completedBefore = state.completedRegions.has(regionId);
  state.completedRegions.delete(regionId);
  state.celebrationShown = false;
  redrawCanvas();
  setStatus(t('areaCleared'));
  const count = undoEntries.length / 5;
  const record = new Uint8Array(count * 7);
  for (let i = 0, b = 0; i < undoEntries.length; i += 5, b += 7) {
    const idx = undoEntries[i];
    record[b] = idx & 0xff; record[b+1] = (idx>>8)&0xff; record[b+2] = (idx>>16)&0xff;
    record[b+3] = undoEntries[i+1]; record[b+4] = undoEntries[i+2];
    record[b+5] = undoEntries[i+3]; record[b+6] = undoEntries[i+4];
  }
  pushUndo(regionId, { success: true, record }, completedBefore);
  _erasedThisStroke.add(regionId);
}

// Pointer-based erase: fires immediately (no 300ms touch delay) and supports drag-to-erase.
let _eraseDown = false;
previewCanvas.addEventListener('pointerdown', (e) => {
  if (!state.eraseMode || isPanMode() || state.colorMode !== 'tap' || !state.regionMap) {
    if (state.isSegmenting && state.eraseMode) setStatus(t('segmenting'));
    return;
  }
  e.preventDefault();
  _eraseDown = true;
  _erasedThisStroke = new Set();
  previewCanvas.setPointerCapture(e.pointerId);
  const { x, y } = getCanvasCoords(e);
  eraseRegionById(findRegionAt(x, y));
});
previewCanvas.addEventListener('pointermove', (e) => {
  if (!_eraseDown || !state.eraseMode || !state.regionMap) return;
  const { x, y } = getCanvasCoords(e);
  eraseRegionById(findRegionAt(x, y));
});
previewCanvas.addEventListener('pointerup',     () => { _eraseDown = false; });
previewCanvas.addEventListener('pointercancel', () => { _eraseDown = false; });

previewCanvas.addEventListener("click", (event) => {
  if (isPanMode()) return;
  if (state.colorMode !== 'tap') return;
  if (state.eraseMode) return;
  if (!state.paintedImageData) return; // no image yet

  const { x: canvasX, y: canvasY } = getCanvasCoords(event);

  // Determine fill color (let — may be updated below by color auto-select)
  let fillColor = state.selectedPaletteIndex === -1
    ? hexToRgb(state.customColor)
    : hexToRgb(activePalette()[state.selectedPaletteIndex].color);

  // regionId: 0 until the background worker finishes — that's OK. Used only for
  // color enforcement, double-click batch, and completion tracking.
  const regionId = findRegionAt(canvasX, canvasY);

  // Color guidance in numbers mode — block fill if wrong color, flash the correct one.
  // Only numbered regions (post-worker, in regionColorMap) enforce a specific color.
  // Non-numbered regions (regionId > 0, NOT in regionColorMap) are freely colorable.
  // Pre-worker taps (regionId === 0, no regionMap yet) use centroid-distance fallback.
  if (!state.isFreeMode && showNumbersInput.checked && state.regionColorMap?.size > 0) {
    let required = -1;
    if (regionId > 0 && state.regionColorMap.has(regionId)) {
      // Numbered region — enforce its assigned colour.
      required = state.regionColorMap.get(regionId);
    } else if (regionId === 0 && state.numberRegions?.length > 0) {
      // Pre-worker tap: find nearest numbered badge by centroid distance.
      let bestDist = Infinity;
      for (const reg of state.numberRegions) {
        const mid = reg._mapId ?? 0;
        if (!(mid > 0) || !state.regionColorMap.has(mid)) continue;
        const dx = canvasX - reg.x, dy = canvasY - reg.y;
        const d = dx * dx + dy * dy;
        if (d < bestDist) { bestDist = d; required = state.regionColorMap.get(mid); }
      }
    }
    // Non-numbered areas (regionId > 0 but not in colorMap): required stays -1 → free
    if (required >= 0 && state.selectedPaletteIndex !== required) {
      const colorLabel = activePalette()[required]?.label ?? '';
      flashPaletteSwatch(required);
      setStatus(t('needsColor', required + 1, colorLabel));
      return;
    }
  }

  if (DEBUG && debugPanel) {
    debugPanel.textContent = [
      `Clicked     : (${canvasX}, ${canvasY})`,
      `Region id   : ${regionId > 0 ? regionId : "none"}${regionId === state.backgroundRegionId ? " (bg)" : ""} (${state.regionPixels?.get(regionId)?.length ?? 0} px)`,
      `Mode        : fill ${activePalette()[state.selectedPaletteIndex]?.label}`,
    ].join("\n");
    document.getElementById("debug-details").open = true;
  }

  // ── Double-click: fill ALL regions of the same color number ────────────────
  const now = Date.now();
  const isDouble = (now - _lastClickMs) < 400 && _lastClickId === regionId && regionId > 0;
  _lastClickMs = now; _lastClickId = regionId;

  if (isDouble && showNumbersInput.checked && state.regionColorMap?.has(regionId)) {
    const colorNum = state.regionColorMap.get(regionId);
    const batchRecords = [];
    if (!state.coloringStartTime) state.coloringStartTime = Date.now();
    for (const [rid, num] of state.regionColorMap) {
      if (num === colorNum && !state.completedRegions.has(rid)) {
        state.completedRegions.add(rid);
        const result = fillRegion(rid, fillColor);
        if (result.success) batchRecords.push({ regionId: rid, record: result.record, completedBefore: false });
      }
    }
    if (batchRecords.length) {
      state.undoStack.push({ batch: batchRecords });
      if (state.undoStack.length > UNDO_MAX) state.undoStack.shift();
      updateUndoBtn();
    }
    const label = activePalette()[colorNum]?.label ?? '';
    const total = state.regionColorMap.size;
    const done = [...state.regionColorMap.keys()].filter(id => state.completedRegions.has(id)).length;
    setStatus(done < total ? t('filledProgress', label, done, total) : t('filled', label));
    checkCompletion();
    const hint = document.getElementById('coloring-hint');
    if (hint) hint.hidden = true;
    return;
  }

  if (!state.coloringStartTime) state.coloringStartTime = Date.now();

  // Mark region complete BEFORE fill so redrawCanvas (called inside fillRegion)
  // already sees it as done — the number badge disappears immediately on tap.
  const completedBefore = state.completedRegions.has(regionId);
  if (regionId > 0) state.completedRegions.add(regionId);

  // Primary fill: use exact region pixels when worker has finished (accurate,
  // no MAX_FILL cap). Background region taps are silently ignored — that region
  // spans the entire exterior white space and filling it would block the main
  // thread for hundreds of thousands of pixels. Pre-worker taps and line-pixel
  // taps fall back to BFS (bounded by wallMask, capped at 65% of canvas pixels).
  let fillResult;
  if (state.regionMap && regionId === state.backgroundRegionId) {
    // Exterior background — no fill, undo the premature completedRegions.add above.
    if (!completedBefore) state.completedRegions.delete(regionId);
    return;
  } else if (state.regionMap && regionId > 0) {
    fillResult = fillRegion(regionId, fillColor);
  } else {
    fillResult = floodFillAt(canvasX, canvasY, fillColor);
  }
  if (!fillResult.success) {
    if (regionId > 0 && !completedBefore) state.completedRegions.delete(regionId);
    if (state.isSegmenting) setStatus(t('segmentingHint'), false);
    return;
  }

  state.anyFillApplied = true;

  pushUndo(regionId, fillResult, completedBefore);

  const label = state.selectedPaletteIndex === -1
    ? t('customColorLabel')
    : activePalette()[state.selectedPaletteIndex].label;
  if (showNumbersInput.checked && state.regionColorMap && state.regionColorMap.size > 0) {
    const total = state.regionColorMap.size;
    const done = [...state.regionColorMap.keys()].filter(id => state.completedRegions.has(id)).length;
    setStatus(done < total ? t('filledProgress', label, done, total) : t('filled', label));
  } else {
    setStatus(t('filled', label));
  }
  speak(label);
  checkCompletion();
  const hint = document.getElementById('coloring-hint');
  if (hint) hint.hidden = true;
});

// ─── Print button ────────────────────────────────────────────────────────────
printButton.addEventListener("click", () => {
  track('print');
  window.print();
});

// ─── Download button ─────────────────────────────────────────────────────────
downloadButton.addEventListener("click", () => {
  if (!state.currentImage) return;

  // Composite the coloring canvas and pencil drawing layer into one image.
  const tempCanvas = document.createElement("canvas");
  tempCanvas.width  = previewCanvas.width;
  tempCanvas.height = previewCanvas.height;
  const tCtx = tempCanvas.getContext("2d");
  tCtx.drawImage(previewCanvas, 0, 0);
  tCtx.drawImage(drawCanvas, 0, 0);

  const link = document.createElement("a");
  link.href = tempCanvas.toDataURL("image/png");
  link.download = `${subjectInput.value.trim().replace(/\s+/g, "-").toLowerCase() || "coloring-page"}.png`;
  link.click();
  track('draw_saved', { subject: subjectInput.value.trim() });

  // Explicit Save → credit the Keeper / Collector / Gallery Star stickers.
  try { toastNewBadges(recordSave().newBadges); } catch {}
});

// ─── Share artwork button ─────────────────────────────────────────────────────
const shareArtworkBtn = document.getElementById('share-artwork-btn');
if (shareArtworkBtn) {
  shareArtworkBtn.addEventListener('click', async () => {
    if (!state.currentImage) return;
    track('draw_shared', { subject: subjectInput.value.trim() });

    const tmp = document.createElement('canvas');
    tmp.width  = previewCanvas.width;
    tmp.height = previewCanvas.height;
    const ctx  = tmp.getContext('2d');
    ctx.drawImage(previewCanvas, 0, 0);
    ctx.drawImage(drawCanvas, 0, 0);

    const subject  = subjectInput.value.trim().replace(/\s+/g, '-').toLowerCase() || 'coloring-page';
    const filename = `${subject}.png`;

    // Credit the Sharing / Super Sharer stickers once the artwork actually leaves
    // (a successful Web Share OR the desktop download fallback). A user-cancelled
    // share (AbortError) does NOT count.
    const creditShare = () => { try { toastNewBadges(recordShare().newBadges); } catch {} };

    // Try Web Share API (mobile)
    if (navigator.share && navigator.canShare) {
      try {
        const blob = await new Promise(r => tmp.toBlob(r, 'image/png'));
        const file = new File([blob], filename, { type: 'image/png' });
        if (navigator.canShare({ files: [file] })) {
          await navigator.share({ files: [file], title: 'Lalabuba — my coloring', text: '🎨 Look what I colored!' });
          creditShare();
          return;
        }
      } catch (err) {
        if (err.name !== 'AbortError') { /* fall through to download */ }
        else return; // user cancelled — no credit
      }
    }

    // Desktop fallback: download PNG
    const link    = document.createElement('a');
    link.href     = tmp.toDataURL('image/png');
    link.download = filename;
    link.click();
    creditShare();
  });
}

// ─── Celebration "what-next" loop ────────────────────────────────────────────
function closeCelebration() {
  const c = document.getElementById("celebration");
  c.classList.add("hidden");
  c.setAttribute("aria-hidden", "true");
  // Reset the one-shot sticker reveal for the next completion.
  const sticker = document.getElementById("celebration-sticker");
  if (sticker) sticker.hidden = true;
}

// Keep coloring: dismiss and stay on the finished picture.
document.getElementById("celebration-keep").addEventListener("click", closeCelebration);

// Again: same subject, new picture — closes the loop straight back to creation.
document.getElementById("celebration-again").addEventListener("click", () => {
  closeCelebration();
  const regen = document.getElementById("regen-button");
  if (regen && !regen.disabled) regen.click();
});

// New: clear the subject and return to the create surface.
document.getElementById("celebration-new").addEventListener("click", () => {
  closeCelebration();
  subjectInput.value = "";
  document.querySelector('.app')?.classList.add('app-hero');
  subjectInput.focus();
});

// Challenge: the finish moment is when a child is proudest, so offer the
// challenge link right here (same toolbar button → counted once, with its cid).
document.getElementById("celebration-challenge")?.addEventListener("click", () => {
  closeCelebration();
  const btn = document.getElementById("share-button");
  if (btn && !btn.disabled) btn.click();
});

// Share: reuse the existing share-artwork action (the growth engine).
document.getElementById("celebration-share").addEventListener("click", () => {
  closeCelebration();
  const shareBtn = document.getElementById("share-artwork-btn");
  if (shareBtn && !shareBtn.disabled) shareBtn.click();
});

// Advent (December): open the calendar from the finish card.
document.getElementById("celebration-advent")?.addEventListener("click", () => {
  closeCelebration();
  openAdvent('finish');
});

// Print: reuse the existing print action.
document.getElementById("celebration-print").addEventListener("click", () => {
  closeCelebration();
  const printBtn = document.getElementById("print-button");
  if (printBtn) printBtn.click(); else window.print();
});

// ─── Level cards (replaces diff-pills + chip-diff + chip-count) ──────────────

function syncExtremeCard() {
  const unlocked = isExtremeUnlocked(getProgress());
  const card = document.querySelector('.level-card[data-diff="extreme"]');
  if (!card) return;
  card.disabled = !unlocked;
  card.classList.toggle('level-card--locked', !unlocked);
  const meta = card.querySelector('.lc-meta');
  if (meta) meta.textContent = unlocked ? t('lvlMetaExtreme') : t('lvlMetaExtremeLocked');
}
syncExtremeCard();

// When community.js merges server progress (cross-device aggregate), refresh the
// Extreme card so that completions on other devices unlock it here immediately.
window.addEventListener('lalabuba:progressMerged', () => {
  syncExtremeCard();
});

document.querySelectorAll('.level-card').forEach(card => {
  card.addEventListener('click', () => {
    if (card.disabled) return;
    document.querySelectorAll('.level-card').forEach(c => c.classList.remove('selected'));
    card.classList.add('selected');
    difficultySelect.value = card.dataset.diff;
    setColorCount(LEVEL_DEFAULTS[card.dataset.diff] ?? 8);
    difficultySelect.dispatchEvent(new Event('change'));
    track('difficulty_changed', { difficulty: card.dataset.diff });
  });
});
// Apply the pre-selected card's preset on load. Its colour count used to apply
// only on click, so a first visit drew Medium with the select's default of 12
// colours while the card said 8. Runs before loadFromShare(), so a shared
// link's own colour count still wins.
{
  const preset = document.querySelector('.level-card.selected')?.dataset.diff || difficultySelect.value;
  difficultySelect.value = preset;
  setColorCount(LEVEL_DEFAULTS[preset] ?? 8);
}

// (Removed dead .count-pill / .count-max-pill / .palette-pill listeners — those
// elements no longer exist in index.html; settings are driven by the chips.)

// ─── Regen button ─────────────────────────────────────────────────────────────
const regenButton = document.getElementById('regen-button');
regenButton.addEventListener('click', async () => {
  const subject = sanitizeSubject(subjectInput.value);
  if (!subject) return;
  regenButton.disabled = true;
  const submitButton = document.getElementById('generate-button');
  submitButton.disabled = true;
  try {
    state.paletteOverride = getSemanticPaletteOrder(subject, paletteSelect.value, PALETTES[paletteSelect.value]);
    renderLegend(); // keep swatches/badges/fill in one consistent order (see submit handler)
    state.generationSource = 'again';
    await generatePage(subject);
    updateFinishBtnVisibility();
  } catch (error) {
    setStatus(error.message || 'Something went wrong.', true);
  } finally {
    // Stays disabled when this redraw was refused (the refusal cleared the subject).
    regenButton.disabled = !sanitizeSubject(subjectInput.value);
    submitButton.disabled = false;
  }
});

// ─── Help panel toggle ────────────────────────────────────────────────────────
document.getElementById('help-btn').addEventListener('click', () => {
  const panel = document.getElementById('help-panel');
  panel.hidden = !panel.hidden;
  // The button now lives in the ⚙️ menu — close the menu and bring the panel
  // (which renders down in the form) into view.
  const sm = document.getElementById('settings-menu');
  const st = document.getElementById('settings-toggle');
  if (sm) sm.hidden = true;
  if (st) st.setAttribute('aria-expanded', 'false');
  if (!panel.hidden) panel.scrollIntoView({ behavior: 'smooth', block: 'center' });
});

// ─── Language picker ──────────────────────────────────────────────────────────
const langToggle   = document.getElementById('lang-toggle');
const langDropdown = document.getElementById('lang-dropdown');

langToggle.addEventListener('click', (e) => {
  e.stopPropagation();
  const opening = langDropdown.hidden;
  langDropdown.hidden = !opening;
  langToggle.setAttribute('aria-expanded', String(opening));
});

document.addEventListener('click', () => {
  langDropdown.hidden = true;
  langToggle.setAttribute('aria-expanded', 'false');
});

document.querySelectorAll('.lang-option').forEach(btn => {
  btn.addEventListener('click', () => {
    setLanguage(btn.dataset.lang);
    renderExamples();
    // Refresh BOTH daily-word displays — the hero pill (config panel) AND the
    // search-area proxy pill. Previously only the first was updated, so the
    // word-of-the-day stayed stuck in the prior language on the other element.
    const lang = getCurrentLang();
    if (dailyWordValue) {
      dailyWordValue.textContent = getTranslatedDailyWord(dailyWord, lang);
    }
    const hdt = document.getElementById('hero-daily-text');
    if (hdt) hdt.textContent = getTranslatedDailyWord(dailyWord, lang);
    updatePaletteChip(); updateModeChip(); // refresh translated chip titles
    syncExtremeCard(); // its caption is set here, not by data-i18n
    refreshWeekScenePill(); // re-translate the scene-of-the-week pill
    refreshDailyPicture(); // today's picture + tomorrow's teaser in the new language
    refreshSeason(); // Advent or winter entries in the new language
    syncCanvasNumbersBtn(); // re-sync after applyTranslations() resets data-i18n buttons
    langDropdown.hidden = true;
    langToggle.setAttribute('aria-expanded', 'false');
    // Language is a terminal choice — auto-close the whole ⚙️ settings menu too.
    const sm = document.getElementById('settings-menu');
    const st = document.getElementById('settings-toggle');
    if (sm) sm.hidden = true;
    if (st) st.setAttribute('aria-expanded', 'false');
  });
});

// ─── Settings (⚙️) menu — holds Theme, Language, How-to-play ───────────────────
const settingsToggle = document.getElementById('settings-toggle');
const settingsMenu   = document.getElementById('settings-menu');
if (settingsToggle && settingsMenu) {
  settingsToggle.addEventListener('click', (e) => {
    e.stopPropagation();
    const opening = settingsMenu.hidden;
    settingsMenu.hidden = !opening;
    settingsToggle.setAttribute('aria-expanded', String(opening));
    if (!opening) langDropdown.hidden = true; // closing the menu also closes lang list
  });
  // Clicks inside the menu shouldn't close it — except the language controls,
  // which manage their own state and should let the menu close after a pick.
  settingsMenu.addEventListener('click', (e) => {
    if (!e.target.closest('#lang-toggle') && !e.target.closest('.lang-option')) {
      e.stopPropagation();
    }
  });
  document.addEventListener('click', (e) => {
    if (!settingsMenu.contains(e.target) && e.target !== settingsToggle) {
      settingsMenu.hidden = true;
      settingsToggle.setAttribute('aria-expanded', 'false');
    }
  });
}

// ─── Drawing tool ─────────────────────────────────────────────────────────────
initDrawingTool();

// ─── Coloring mode toggle (tap / pencil / brush) ──────────────────────────────
const modeTapBtn    = document.getElementById('mode-tap-btn');
const modePencilBtn = document.getElementById('mode-pencil-btn');
const modeBrushBtn  = document.getElementById('mode-brush-btn');
const drawToolsGroup = document.getElementById('draw-tools-group');

const BRUSH_UNLOCK_AT = 3; // completions required to unlock the Brush tool

function isBrushUnlocked() {
  try { return (getProgress().totalCompleted || 0) >= BRUSH_UNLOCK_AT; } catch { return false; }
}

function syncBrushLock() {
  if (!modeBrushBtn) return;
  const locked = !isBrushUnlocked();
  modeBrushBtn.classList.toggle('mode-btn-locked', locked);
  modeBrushBtn.title = locked ? t('brushLocked', BRUSH_UNLOCK_AT) : '';
}

function setColorMode(mode) {
  // Gate: Brush requires BRUSH_UNLOCK_AT completions.
  if (mode === 'brush' && !isBrushUnlocked()) {
    setStatus(t('brushLocked', BRUSH_UNLOCK_AT), true);
    syncBrushLock();
    return;
  }
  state.colorMode = mode;
  if (modeTapBtn)    modeTapBtn.classList.toggle('active',    mode === 'tap');
  if (modePencilBtn) modePencilBtn.classList.toggle('active', mode === 'pencil');
  if (modeBrushBtn)  modeBrushBtn.classList.toggle('active',  mode === 'brush');
  if (drawToolsGroup) drawToolsGroup.style.display = (mode === 'pencil' || mode === 'brush') ? '' : 'none';
  updateDrawCanvasMode();
  if (mode === 'pencil') {
    setStatus(t('pencilMode'));
    const badges = creditDrawPenSticker();
    if (badges.length) {
      const b = badges[0];
      const cap = b.id.charAt(0).toUpperCase() + b.id.slice(1);
      setStatus(t('stickerEarnedToast', b.emoji, t(`badge${cap}Title`)));
      try { localStorage.setItem('lalabuba-journal-dirty', '1'); } catch {}
    }
  }
  if (mode === 'brush') {
    setStatus(t('brushMode'));
    const badges = creditDrawPenSticker();
    if (badges.length) {
      const b = badges[0];
      const cap = b.id.charAt(0).toUpperCase() + b.id.slice(1);
      setStatus(t('stickerEarnedToast', b.emoji, t(`badge${cap}Title`)));
      try { localStorage.setItem('lalabuba-journal-dirty', '1'); } catch {}
    }
  }
}

// Re-evaluate lock state on page show (in case progress updated elsewhere).
syncBrushLock();

if (modeTapBtn)    modeTapBtn.addEventListener('click',    () => setColorMode('tap'));
if (modePencilBtn) modePencilBtn.addEventListener('click', () => setColorMode('pencil'));
if (modeBrushBtn)  modeBrushBtn.addEventListener('click',  () => setColorMode('brush'));

// ─── Paint coverage check ────────────────────────────────────────────────────
function checkPaintCoverage() {
  if (!state.regionPixels || !state.paintedImageData) return;

  const ctx = drawCanvas.getContext('2d');
  const drawData = ctx.getImageData(0, 0, drawCanvas.width, drawCanvas.height);

  let bestRegion = null;
  let bestPct = 0;

  for (const [regionId, pixels] of state.regionPixels) {
    if (state.completedRegions.has(regionId)) continue;
    if (regionId === state.backgroundRegionId) continue;
    if (!pixels || pixels.length === 0) continue;

    let covered = 0;
    for (let i = 0; i < pixels.length; i++) {
      if (drawData.data[pixels[i] * 4 + 3] > 32) covered++;
    }
    const pct = covered / pixels.length;
    if (pct > bestPct) { bestPct = pct; bestRegion = regionId; }
  }

  if (bestRegion === null || bestPct < 0.02) return; // nothing meaningful drawn

  if (bestPct >= 0.70) {
    let fillColor;
    if (state.selectedPaletteIndex === -1) {
      fillColor = hexToRgb(state.customColor);
    } else {
      fillColor = hexToRgb(activePalette()[state.selectedPaletteIndex].color);
    }
    if (!fillColor) return;

    if (!state.coloringStartTime) state.coloringStartTime = Date.now();
    const completedBefore = state.completedRegions.has(bestRegion);
    state.completedRegions.add(bestRegion);
    const fillResult = fillRegion(bestRegion, fillColor);
    pushUndo(bestRegion, fillResult, completedBefore);

    ctx.clearRect(0, 0, drawCanvas.width, drawCanvas.height);

    const label = state.selectedPaletteIndex === -1 ? t('customColorLabel') : activePalette()[state.selectedPaletteIndex].label;
    const total = state.regionColorMap?.size ?? state.regionPixels.size;
    const done  = state.completedRegions.size;
    setStatus(done < total ? t('filledProgress', label, done, total) : t('filled', label));
    checkCompletion();
  } else {
    setStatus(t('paintCoverage', Math.round(bestPct * 100)));
  }
}

setPaintEndCallback((...a) => { markFirstColour(); return checkPaintCoverage(...a); });
// Pencil/freehand strokes also re-check free-mode coverage completion so a child
// who colours by hand (unevenly) still earns the auto-celebration.
setStrokeEndCallback(() => { markFirstColour(); try { checkCompletion(); } catch {} });

// When the region worker finishes AFTER the user has already filled all numbered
// areas, _retroactiveCompletionDetect() in canvas.js upgrades completedRegions to
// real worker IDs and then fires this event so checkCompletion() can run with the
// now-complete data and trigger the celebration.
document.addEventListener('lalabuba:retroactive-completion', () => { try { checkCompletion(); } catch {} });

// ─── Zoom ─────────────────────────────────────────────────────────────────────
const canvasFrame = document.querySelector('.canvas-frame');
if (canvasFrame) initZoom(canvasFrame, previewCanvas);

// ─── First-fill hint (growth plan L12) ────────────────────────────────────────
// Pre-selects the colour of the largest area and marks it "Tap here!" until the
// picture gets its first colour (markFirstColour → celebrateFirstFill).
initFirstFillHint();
setRedrawHook(updateTapHint);

// ─── Config panel toggle (desktop sidebar + mobile drawer) ────────────────────
const configPanel    = document.getElementById('config-panel');
const panelToggleBtn = document.getElementById('panel-toggle');
const mobileMenuBtn  = document.getElementById('mobile-menu-btn');

function isPhoneLandscape() {
  // Use screen.orientation.angle — immune to keyboard-open shrinking window.innerHeight.
  // Use screen.height (physical) not window.innerHeight (CSS viewport, keyboard-affected).
  const angle = screen?.orientation?.angle ?? (typeof window.orientation === 'number' ? window.orientation : null);
  if (angle !== null) {
    return (Math.abs(angle) === 90 || Math.abs(angle) === 270) && screen.height <= 500;
  }
  return screen.height <= 500 && screen.width > screen.height;
}

function togglePanel() {
  const isMobilePortrait = window.innerWidth < 768 && !isPhoneLandscape();
  if (isMobilePortrait) {
    const willOpen = !configPanel?.classList.contains('mobile-open');
    if (willOpen) configPanel?.classList.remove('collapsed'); // collapsed would pin max-height:0
    configPanel?.classList.toggle('mobile-open', willOpen);
    if (mobileMenuBtn) {
      mobileMenuBtn.textContent = willOpen ? '✕' : '☰';
      mobileMenuBtn.setAttribute('aria-label', willOpen ? 'Close settings' : 'Open settings');
    }
  } else {
    configPanel?.classList.toggle('collapsed');
    if (panelToggleBtn) {
      panelToggleBtn.textContent = configPanel?.classList.contains('collapsed') ? '▶' : '◀';
    }
  }
}

// Expand sidebar in phone landscape so prompt input is immediately visible
function syncSidebarToOrientation() {
  const examplesGrid  = document.getElementById('examples-grid');
  const shuffleBtn    = document.getElementById('shuffle-cards-btn');
  const heroTagline   = document.querySelector('.hero-tagline');
  const regenBtn      = document.getElementById('regen-button');
  if (isPhoneLandscape()) {
    configPanel?.classList.remove('collapsed');
    configPanel?.classList.remove('mobile-open');
    if (panelToggleBtn) panelToggleBtn.textContent = '◀';
    // Hide non-essential elements so Draw button and text input are above the fold
    if (examplesGrid) examplesGrid.style.display = 'none';
    if (shuffleBtn)   shuffleBtn.style.display   = 'none';
    if (heroTagline)  heroTagline.style.display   = 'none';
    if (regenBtn)     regenBtn.style.display      = 'none';
  } else {
    if (examplesGrid) examplesGrid.style.display = '';
    if (shuffleBtn)   shuffleBtn.style.display   = '';
    if (heroTagline)  heroTagline.style.display   = '';
    if (regenBtn)     regenBtn.style.display      = '';
  }
}
syncSidebarToOrientation();
window.addEventListener('orientationchange', () => setTimeout(syncSidebarToOrientation, 150));
window.addEventListener('resize', () => syncSidebarToOrientation());

panelToggleBtn?.addEventListener('click', togglePanel);
mobileMenuBtn?.addEventListener('click', (e) => { e.stopPropagation(); togglePanel(); });

// ─── New drawing button (canvas action bar) ──────────────────────────────────
// Re-opens the prompt so a new subject can be entered without losing canvas space.
const newDrawingBtn = document.getElementById('new-drawing-btn');
newDrawingBtn?.addEventListener('click', (e) => {
  e.stopPropagation();
  const isMobilePortrait = window.innerWidth < 768 && !isPhoneLandscape();
  if (isMobilePortrait) {
    configPanel?.classList.remove('collapsed'); // collapsed would pin max-height:0
    configPanel?.classList.add('mobile-open');
    if (mobileMenuBtn) { mobileMenuBtn.textContent = '✕'; mobileMenuBtn.setAttribute('aria-label', 'Close settings'); }
  } else {
    configPanel?.classList.remove('collapsed');
    if (panelToggleBtn) panelToggleBtn.textContent = '◀';
  }
  // Clear the prompt and any pending daily-word/card seed so the user starts fresh
  subjectInput.value = '';
  _pendingSeedOverride = null;
  _pendingEnglishSubject = null;
  _pendingIsDaily = false;
  configPanel?.scrollTo({ top: 0, behavior: 'smooth' });
  subjectInput.focus();
});

// ─── More actions toggle (mobile): reveal secondary action buttons ────────────
const moreActionsBtn = document.getElementById('more-actions-btn');
const canvasActionsEl = document.querySelector('.canvas-actions');
moreActionsBtn?.addEventListener('click', () => {
  const open = canvasActionsEl?.classList.toggle('show-more');
  moreActionsBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
});
// Phone landscape opens "More" as a panel over the picture (workspace.css), so
// an action closes it again; portrait pushes the picture down and stays open.
const phoneLandscape = window.matchMedia('(orientation: landscape) and (max-height: 500px)');
canvasActionsEl?.addEventListener('click', (e) => {
  const btn = e.target.closest('button');
  if (!btn || btn === moreActionsBtn || !phoneLandscape.matches || !canvasActionsEl.classList.contains('show-more')) return;
  canvasActionsEl.classList.remove('show-more');
  moreActionsBtn?.setAttribute('aria-expanded', 'false');
});

// Close mobile portrait panel when clicking outside
document.addEventListener('click', (e) => {
  if (window.innerWidth < 768 && !isPhoneLandscape() &&
      configPanel?.classList.contains('mobile-open') &&
      !configPanel.contains(e.target) &&
      !mobileMenuBtn?.contains(e.target)) {
    configPanel.classList.remove('mobile-open');
    if (mobileMenuBtn) { mobileMenuBtn.textContent = '☰'; mobileMenuBtn.setAttribute('aria-label', 'Open settings'); }
  }
});

// ─── Share handlers ───────────────────────────────────────────────────────────
initShareHandlers();
initReportPicture();

// ─── Settings chips (A2) ──────────────────────────────────────────────────────
const PALETTE_CYCLE = ['classic', 'pastel', 'nature'];
const PALETTE_EMOJI = { classic: '🖍️', pastel: '🌸', nature: '🌿', neon: '⚡', candy: '🍭', galaxy: '🌌' };

const chipPalette = document.getElementById('chip-palette');
const chipMode    = document.getElementById('chip-mode');
const chipSound   = document.getElementById('chip-sound');
const chipNarrate = document.getElementById('chip-narrate');

function updatePaletteChip() {
  if (!chipPalette) return;
  const paletteI18nKeys = { classic: 'paletteClassic', pastel: 'palettePastel', nature: 'paletteNature' };
  const v = paletteSelect.value;
  let label;
  if (paletteI18nKeys[v]) {
    const raw = t(paletteI18nKeys[v]);
    const parts = raw.split(' ');
    label = parts.length > 1 ? parts.slice(1).join(' ') : parts[0];
  } else {
    // Unlockable packs use the plain pack<Name>Name strings (no leading emoji).
    label = t(`pack${v.charAt(0).toUpperCase()}${v.slice(1)}Name`);
  }
  chipPalette.textContent = (PALETTE_EMOJI[v] || '🖍️') + ' ' + label;
  chipPalette.title = t('palette') + ': ' + label;
}
const DRAW_MODES = ['classic', 'numbers', 'sketch'];
function getDrawMode() {
  if (state.artStyle === 'artistic') return 'sketch';
  if (showNumbersInput.checked) return 'numbers';
  return 'classic';
}
function applyDrawMode(mode) {
  if (mode === 'sketch') {
    state.artStyle = 'artistic';
    try { localStorage.setItem('lalabuba-art-style', 'artistic'); } catch {}
    if (showNumbersInput.checked) {
      showNumbersInput.checked = false;
      showNumbersInput.dispatchEvent(new Event('change'));
      syncCanvasNumbersBtn();
    }
    if (state.currentImage) setColorMode('pencil');
  } else {
    state.artStyle = 'structured';
    try { localStorage.setItem('lalabuba-art-style', 'structured'); } catch {}
    const wantNumbers = mode === 'numbers';
    if (showNumbersInput.checked !== wantNumbers) {
      showNumbersInput.checked = wantNumbers;
      showNumbersInput.dispatchEvent(new Event('change'));
      syncCanvasNumbersBtn();
    }
  }
  updateModeChip();
}
function updateModeChip() {
  if (!chipMode) return;
  const mode = getDrawMode();
  const labels = { classic: t('modeClassic') || '🖌️ Classic', numbers: t('modeNumbers') || '🔢 Numbers', sketch: t('modeSketch') || '✏️ Sketch' };
  const hints  = { classic: t('artStyleClassicHint'), numbers: t('artStyleClassicHint'), sketch: t('artStyleSketchHint') };
  chipMode.textContent = labels[mode] || '🖌️ Classic';
  chipMode.classList.toggle('setting-chip--on', mode !== 'sketch');
  chipMode.title = hints[mode] || '';
}
function updateSoundChip() {
  if (!chipSound) return;
  const on = isSoundOn();
  chipSound.textContent = on ? '🔊' : '🔇';
  chipSound.classList.toggle('setting-chip--on', on);
  chipSound.title = t(on ? 'soundOnChip' : 'soundOffChip');
}
function updateNarrateChip() {
  if (!chipNarrate) return;
  // Hide the chip entirely where speech synthesis isn't available.
  if (!narrateSupported()) { chipNarrate.hidden = true; return; }
  const on = isNarrateOn();
  chipNarrate.textContent = on ? '🗣️' : '🤫';
  chipNarrate.classList.toggle('setting-chip--on', on);
  chipNarrate.title = t(on ? 'narrateOnChip' : 'narrateOffChip');
}
function updateAllChips() {
  updatePaletteChip(); updateModeChip(); updateSoundChip(); updateNarrateChip();
}

if (chipSound) chipSound.addEventListener('click', () => {
  toggleSound();
  updateSoundChip();
});

if (chipNarrate) chipNarrate.addEventListener('click', () => {
  const on = toggleNarrate();
  updateNarrateChip();
  // Confirm with a spoken sample the moment it's switched on.
  if (on) speak(t('narratePraise'));
});

// ─── Art style chip ───────────────────────────────────────────────────────────
// ─── Mode chip (Classic / Numbers / Sketch — 3-way cycle) ────────────────────
// Sketch images are soft/blurry so Numbers mode is incompatible with them.
// One chip combines art-style + numbers to make that relationship explicit.
try { state.artStyle = localStorage.getItem('lalabuba-art-style') || 'structured'; } catch {}
// Start in Numbers mode (as the app does, and as the Easy/Medium cards and the
// coloring hint promise). #show-numbers had no default, so every visit started
// in Classic with no numbers. Sketch keeps numbers off. Set directly, without a
// change event: there is no picture to redraw yet.
if (state.artStyle !== 'artistic') showNumbersInput.checked = true;
updateModeChip();

if (chipMode) chipMode.addEventListener('click', () => {
  const next = DRAW_MODES[(DRAW_MODES.indexOf(getDrawMode()) + 1) % DRAW_MODES.length];
  applyDrawMode(next);
});


if (chipPalette) chipPalette.addEventListener('click', () => {
  // Cycle only through packs the child has unlocked (classic/pastel/nature are
  // always available; neon/candy/galaxy appear once their threshold is met).
  let cycle = PALETTE_CYCLE;
  try {
    const ids = unlockedPaletteIds(getProgress().totalCompleted);
    if (ids.length) cycle = ids;
  } catch {}
  const cur = cycle.indexOf(paletteSelect.value);
  paletteSelect.value = cycle[(cur + 1) % cycle.length];
  paletteSelect.dispatchEvent(new Event('change'));
  updatePaletteChip();
});

function syncHeroNumbersBtn() { /* #hero-numbers-toggle does not exist; kept for call-site compat */ }

const heroNumbersToggle = document.getElementById('hero-numbers-toggle');
if (heroNumbersToggle) {
  heroNumbersToggle.addEventListener('click', () => {
    showNumbersInput.checked = !showNumbersInput.checked;
    showNumbersInput.dispatchEvent(new Event('change'));
    updateModeChip();
    syncHeroNumbersBtn();
  });
}

updateAllChips();
syncHeroNumbersBtn();

// ─── Canvas numbers toggle (in drawing area) ──────────────────────────────────
const canvasNumbersBtn = document.getElementById('canvas-numbers-btn');
if (canvasNumbersBtn) {
  canvasNumbersBtn.addEventListener('click', () => {
    if (state.isFreeMode) { _exitFreeMode(); return; }
    showNumbersInput.checked = !showNumbersInput.checked;
    showNumbersInput.dispatchEvent(new Event('change'));
    updateModeChip();
    syncHeroNumbersBtn();
    syncCanvasNumbersBtn();
  });
}

function syncCanvasNumbersBtn() {
  if (!canvasNumbersBtn) return;
  const on = showNumbersInput.checked;
  canvasNumbersBtn.classList.toggle('action-btn--on', on);
  canvasNumbersBtn.textContent = on ? t('numbersBtn') : t('numbersBtnOff');
}

// ─── Go Free button ───────────────────────────────────────────────────────────
const goFreeBtn = document.getElementById('go-free-btn');
if (goFreeBtn) {
  goFreeBtn.addEventListener('click', () => {
    if (state.isFreeMode) return;
    const hasProgress = state.undoStack.length > 0;
    if (hasProgress) {
      _showGoFreeDialog();
    } else {
      _activateFreeMode();
    }
  });
}

// ─── Manual "I'm finished!" (free-colour mode) ───────────────────────────────
const finishColoringBtn = document.getElementById('finish-coloring-btn');
const finishColoringSep = document.querySelector('.action-sep--finish');
if (finishColoringBtn) {
  finishColoringBtn.addEventListener('click', () => finishColoringManually());
}
// Shown whenever a picture is loaded — works in both numbers and free-colour mode.
// Auto-finish on all-numbers-placed is a nice bonus but not the only path.
function updateFinishBtnVisibility() {
  const show = !!state.currentImage;
  if (finishColoringBtn) finishColoringBtn.hidden = !show;
  if (finishColoringSep) finishColoringSep.hidden = !show;
}

function _showGoFreeDialog() {
  // Remove existing dialog if any
  const existing = document.getElementById('go-free-dialog');
  if (existing) existing.remove();

  const dialog = document.createElement('div');
  dialog.id = 'go-free-dialog';
  dialog.className = 'go-free-backdrop';
  dialog.innerHTML = `
    <div class="go-free-panel" role="dialog" aria-modal="true">
      <div class="go-free-icon">🎨</div>
      <h3 class="go-free-title" data-i18n="goFreeTitle">Switch to free coloring?</h3>
      <p class="go-free-body" data-i18n="goFreeBody">Color any area with any color! Your coloring stays. 🎉</p>
      <div class="go-free-actions">
        <button class="go-free-cancel" data-i18n="goFreeCancel">Keep guided</button>
        <button class="go-free-confirm" data-i18n="goFreeConfirm">Go free!</button>
      </div>
    </div>`;
  document.body.appendChild(dialog);
  applyTranslations(dialog);

  dialog.querySelector('.go-free-confirm').addEventListener('click', () => {
    dialog.remove();
    _activateFreeMode();
  });
  dialog.querySelector('.go-free-cancel').addEventListener('click', () => dialog.remove());
  dialog.addEventListener('click', e => { if (e.target === dialog) dialog.remove(); });

  requestAnimationFrame(() => dialog.classList.add('open'));
}

function _activateFreeMode() {
  state.isFreeMode = true;
  // Hide numbers
  showNumbersInput.checked = false;
  showNumbersInput.dispatchEvent(new Event('change'));
  updateModeChip();
  syncCanvasNumbersBtn();
  // Update go-free button appearance
  if (goFreeBtn) {
    goFreeBtn.textContent = t('goFreeBtn');
    goFreeBtn.classList.add('action-btn--active');
    goFreeBtn.disabled = true;
  }
  if (canvasNumbersBtn) canvasNumbersBtn.disabled = false;
  // Show free mode picker in legend
  renderLegend();
}

function _exitFreeMode() {
  state.isFreeMode = false;
  // Re-enable free button
  if (goFreeBtn) {
    goFreeBtn.disabled = false;
    goFreeBtn.classList.remove('action-btn--active');
    goFreeBtn.textContent = t('goFreeBtn');
  }
  // Reset color count to max
  const maxN = PALETTES[paletteSelect.value].length;
  setColorCount(maxN, true);
  // Turn numbers back on (setColorCount already called renderLegend with isFreeMode=false)
  showNumbersInput.checked = true;
  showNumbersInput.dispatchEvent(new Event('change'));
  updateModeChip();
  syncHeroNumbersBtn();
  syncCanvasNumbersBtn();
}

// ─── Canvas background colour ─────────────────────────────────────────────────
const CANVAS_BG_UNLOCK = 5; // completions to unlock additional shapes/frames

function applyCanvasBg(color) {
  state.canvasBgColor = color;
  try { localStorage.setItem('lalabuba-canvas-bg', color); } catch {}
  const pc = document.getElementById('preview-canvas');
  if (pc) pc.style.backgroundColor = color;
  // sync active state on swatches
  document.querySelectorAll('.canvas-bg-swatch').forEach(s => {
    s.classList.toggle('canvas-bg-swatch--active', s.dataset.color === color);
  });
  const customInput = document.getElementById('canvas-bg-color');
  if (customInput) customInput.value = color;
}

// Restore from localStorage
try { const saved = localStorage.getItem('lalabuba-canvas-bg'); if (saved) state.canvasBgColor = saved; } catch {}

document.querySelectorAll('.canvas-bg-swatch').forEach(btn => {
  btn.addEventListener('click', () => applyCanvasBg(btn.dataset.color));
});
const canvasBgColorInput = document.getElementById('canvas-bg-color');
if (canvasBgColorInput) {
  canvasBgColorInput.addEventListener('input', e => applyCanvasBg(e.target.value));
}
// Apply on page load and after image renders
applyCanvasBg(state.canvasBgColor);

// ─── Canvas shape & frame ─────────────────────────────────────────────────────
const SHAPE_UNLOCK = { oval: CANVAS_BG_UNLOCK, diamond: CANVAS_BG_UNLOCK * 2 };
const FRAME_UNLOCK = { wooden: CANVAS_BG_UNLOCK, gold: CANVAS_BG_UNLOCK * 2 };

function applyCanvasShape(shape) {
  const progress = (() => { try { return getProgress().totalCompleted || 0; } catch { return 0; } })();
  const needed = SHAPE_UNLOCK[shape];
  if (needed && progress < needed) {
    setStatus(t('canvasShapeLocked', needed), true);
    return;
  }
  state.canvasShape = shape;
  try { localStorage.setItem('lalabuba-canvas-shape', shape); } catch {}
  document.querySelectorAll('.canvas-shape-btn').forEach(b =>
    b.classList.toggle('canvas-shape-btn--active', b.dataset.shape === shape));
  // Shape is driven by CSS via data-shape on the stage — the .canvas-frame wrapper
  // uses border-radius (circle/oval) or clip-path (diamond) so frames (box-shadow)
  // correctly follow the shape. Clear any legacy inline clip-path on the canvases.
  const stage = document.getElementById('preview-stage');
  if (stage) stage.dataset.shape = shape;
  const pc = document.getElementById('preview-canvas');
  const dc = document.getElementById('draw-canvas');
  if (pc) pc.style.clipPath = '';
  if (dc) dc.style.clipPath = '';
}

function applyCanvasFrame(frame) {
  const progress = (() => { try { return getProgress().totalCompleted || 0; } catch { return 0; } })();
  const needed = FRAME_UNLOCK[frame];
  if (needed && progress < needed) {
    setStatus(t('canvasFrameLocked', needed), true);
    return;
  }
  state.canvasFrame = frame;
  try { localStorage.setItem('lalabuba-canvas-frame', frame); } catch {}
  document.querySelectorAll('.canvas-frame-btn').forEach(b =>
    b.classList.toggle('canvas-frame-btn--active', b.dataset.frame === frame));
  const stage = document.getElementById('preview-stage');
  if (!stage) return;
  stage.dataset.frame = frame;
}

document.querySelectorAll('.canvas-shape-btn:not(.canvas-shape-btn--locked)').forEach(btn =>
  btn.addEventListener('click', () => applyCanvasShape(btn.dataset.shape)));
document.querySelectorAll('.canvas-shape-btn--locked').forEach(btn =>
  btn.addEventListener('click', () => {
    const needed = SHAPE_UNLOCK[btn.dataset.shape] || CANVAS_BG_UNLOCK;
    setStatus(t('canvasShapeLocked', needed), true);
  }));
document.querySelectorAll('.canvas-frame-btn:not(.canvas-frame-btn--locked)').forEach(btn =>
  btn.addEventListener('click', () => applyCanvasFrame(btn.dataset.frame)));
document.querySelectorAll('.canvas-frame-btn--locked').forEach(btn =>
  btn.addEventListener('click', () => {
    const needed = FRAME_UNLOCK[btn.dataset.frame] || CANVAS_BG_UNLOCK;
    setStatus(t('canvasFrameLocked', needed), true);
  }));

// Restore shape/frame on load
try { const s = localStorage.getItem('lalabuba-canvas-shape'); if (s) applyCanvasShape(s); } catch {}
try { const f = localStorage.getItem('lalabuba-canvas-frame'); if (f) applyCanvasFrame(f); } catch {}

// ─── Populate-only helpers (A1) ───────────────────────────────────────────────
function pulseDraw() {
  const btn = document.getElementById('generate-button');
  if (!btn) return;
  btn.classList.remove('pulse');
  void btn.offsetWidth; // reflow to restart animation
  btn.classList.add('pulse');
  btn.addEventListener('animationend', () => btn.classList.remove('pulse'), { once: true });
}

// ─── Surprise button ──────────────────────────────────────────────────────────
document.getElementById('surprise-button').addEventListener('click', () => {
  const subject = randomCardSubject();
  subjectInput.value = subject;
  _pendingEnglishSubject = subject; // randomCardSubject always returns English
  _pendingSource = 'surprise';
  subjectInput.focus();
  pulseDraw();
});

// ─── Voice prompt input (🎤) — lets a pre-reader say the subject ─────────────
(function initVoiceInput() {
  const btn = document.getElementById('voice-btn');
  if (!btn) return;
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  // Privacy: on-device recognition only. Without processLocally the browser
  // streams the child's voice to a cloud speech service (Google / Apple), so
  // browsers that can't recognise on the device get no 🎤 at all.
  if (!SR || typeof SR.available !== 'function' || !('processLocally' in SR.prototype)) return;
  const VOICE_LANG = {
    en: 'en-US', de: 'de-DE', es: 'es-ES', fr: 'fr-FR', it: 'it-IT', nl: 'nl-NL',
    pl: 'pl-PL', pt: 'pt-PT', ru: 'ru-RU', tr: 'tr-TR', zh: 'zh-CN', hi: 'hi-IN',
  };
  const localStatus = async (lang) => {
    try { return await SR.available({ langs: [lang], processLocally: true }); } catch { return 'unavailable'; }
  };
  localStatus(VOICE_LANG[getCurrentLang()] || 'en-US').then((st) => { if (st !== 'unavailable') btn.hidden = false; });
  const label = btn.querySelector('span');
  const setLabel = (key) => { if (label) label.textContent = t(key); };
  let rec = null, listening = false;
  const reset = () => { listening = false; btn.classList.remove('listening'); setLabel('voiceBtnLabel'); };

  const fail = () => { listening = false; btn.classList.remove('listening'); setLabel('voiceError'); setTimeout(() => setLabel('voiceBtnLabel'), 1600); };
  btn.addEventListener('click', async () => {
    if (listening) { try { rec && rec.stop(); } catch {} return; }
    const lang = VOICE_LANG[getCurrentLang()] || 'en-US';
    let st = await localStatus(lang);
    // First use: fetch the on-device language pack (a model download — no audio leaves the device).
    if (st === 'downloadable' || st === 'downloading') {
      listening = true; btn.classList.add('listening'); setLabel('voiceListening');
      try { st = (await SR.install({ langs: [lang], processLocally: true })) ? 'available' : 'unavailable'; } catch { st = 'unavailable'; }
      listening = false; btn.classList.remove('listening'); setLabel('voiceBtnLabel');
    }
    if (st !== 'available') { fail(); return; }
    try {
      rec = new SR();
      rec.processLocally = true;
      rec.lang = lang;
      rec.interimResults = false;
      rec.maxAlternatives = 1;
      rec.onresult = (e) => {
        const text = ((e.results[0] && e.results[0][0] && e.results[0][0].transcript) || '').trim();
        if (text) {
          subjectInput.value = text.slice(0, 80);
          // The spoken word is in the user's language → treat as a custom subject.
          subjectInput.dispatchEvent(new Event('input', { bubbles: true }));
          _pendingSource = 'voice';
          subjectInput.focus();
          pulseDraw();
        }
      };
      rec.onerror = fail;
      rec.onend = () => { if (listening) reset(); };
      listening = true;
      btn.classList.add('listening');
      setLabel('voiceListening');
      rec.start();
    } catch { reset(); }
  });
})();

// ─── Scene of the week pill ───────────────────────────────────────────────────
const _weekScenePill = document.getElementById('week-scene-pill');
function refreshWeekScenePill() {
  if (!_weekScenePill) return;
  try {
    const wk = weekScene();
    const name = t(`scene${wk.id.charAt(0).toUpperCase()}${wk.id.slice(1)}Name`);
    // Lead with the SCENE's own emoji (🐧, 🌊, 🚀…) — not the ⭐ the daily-word
    // pill uses — so the two adjacent pills read as clearly different actions
    // (a themed-idea picker vs the word of the day).
    _weekScenePill.textContent = `${wk.emoji} ${t('weekScenePill', name)}`;
    _weekScenePill.dataset.scene = wk.id;
    _weekScenePill.hidden = false;
  } catch { _weekScenePill.hidden = true; }
}
if (_weekScenePill) {
  _weekScenePill.addEventListener('click', () => {
    const id = _weekScenePill.dataset.scene;
    const list = (SCENE_SUBJECTS && SCENE_SUBJECTS[id]) || [];
    if (!list.length) return;
    const subject = list[Math.floor(Math.random() * list.length)];
    // Show the subject in the child's language (e.g. "Pinguin", not "penguin");
    // the English original still drives the AI prompt + theme. Mirror the
    // daily-word button: do NOT dispatch 'input' (that listener clears
    // _pendingEnglishSubject), which previously leaked English to non-EN kids.
    subjectInput.value = getTranslatedSubject(subject, getCurrentLang());
    _pendingEnglishSubject = subject;
    _pendingSource = 'scene';
    subjectInput.focus();
    pulseDraw();
  });
  refreshWeekScenePill();
}

// ─── Coloring hint dismiss ────────────────────────────────────────────────────
const dismissHintBtn = document.getElementById('dismiss-hint');
if (dismissHintBtn) {
  dismissHintBtn.addEventListener('click', () => {
    const hint = document.getElementById('coloring-hint');
    if (hint) hint.hidden = true;
  });
}

// ─── Challenge: credit on the 🏆 toolbar button itself ───────────────────────
// Creating a challenge → Challenger sticker + challenge_created event. This used
// to live only on the strip's "Share →" button, which phones and desktops hide,
// so the toolbar 🏆 Challenge! never credited either. The strip now just
// forwards to the toolbar button, so one challenge is counted once.
// The challenge_create event itself is sent by share.js once the link is
// actually shared, sent to WhatsApp or copied.
document.getElementById('share-button')?.addEventListener('click', () => {
  try { toastNewBadges(recordChallengeCreated().newBadges); } catch {}
});
document.getElementById('challenge-share-btn')?.addEventListener('click', () => {
  document.getElementById('share-button').click();
});

// ─── Daily word button ────────────────────────────────────────────────────────
const dailyWordRow   = document.getElementById('daily-word-row');
const dailyWordBtn   = document.getElementById('daily-word-btn');
const dailyWordValue = document.getElementById('daily-word-value');
const dailyInfoBtn   = document.getElementById('daily-word-info-btn');
const dailyInfoPopup = document.getElementById('daily-info-popup');
const { word: dailyWord, seed: dailySeed } = getDailyChallenge();
// Clear seed override when user manually changes the input
subjectInput.addEventListener('input', () => { _pendingSeedOverride = null; _pendingEnglishSubject = null; _pendingIsDaily = false; _pendingSource = null; });

if (dailyWordRow && dailyWordBtn && dailyWordValue) {
  dailyWordValue.textContent = getTranslatedDailyWord(dailyWord, getCurrentLang());
  dailyWordRow.hidden = false;
  dailyWordBtn.addEventListener('click', () => {
    subjectInput.value = getTranslatedDailyWord(dailyWord, getCurrentLang());
    _pendingEnglishSubject = dailyWord; // use English original for the AI prompt
    _pendingSeedOverride = dailySeed;
    _pendingIsDaily = true; // finishing this credits the Daily Star sticker/mission
    subjectInput.focus();
    pulseDraw(); // A1: guide user to click Draw instead of auto-submitting
  });
}

// Populate hero-daily-proxy for the landing quick pills row
const heroDailyProxy = document.getElementById('hero-daily-proxy');
const heroDailyText  = document.getElementById('hero-daily-text');
if (heroDailyProxy && heroDailyText) {
  heroDailyText.textContent = getTranslatedDailyWord(dailyWord, getCurrentLang());
  heroDailyProxy.hidden = false;
  heroDailyProxy.addEventListener('click', () => {
    subjectInput.value = getTranslatedDailyWord(dailyWord, getCurrentLang());
    _pendingEnglishSubject = dailyWord;
    _pendingIsDaily = true; // finishing this credits the Daily Star sticker/mission
    subjectInput.focus();
    pulseDraw();
  });
}
if (dailyInfoBtn && dailyInfoPopup) {
  dailyInfoBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    const isOpen = !dailyInfoPopup.classList.contains('hidden');
    dailyInfoPopup.classList.toggle('hidden', isOpen);
    dailyInfoBtn.classList.toggle('active', !isOpen);
  });
  document.addEventListener('click', () => {
    dailyInfoPopup.classList.add('hidden');
    dailyInfoBtn.classList.remove('active');
  });
  dailyInfoPopup.addEventListener('click', (e) => e.stopPropagation());
}

// ─── Initialization ───────────────────────────────────────────────────────────

// Hide debug-only elements in production
if (!DEBUG) {
  const debugAside = document.getElementById('debug-aside');
  if (debugAside) debugAside.style.display = 'none';
  document.querySelectorAll('.debug-item').forEach(el => { el.style.display = 'none'; });
}

// Fire-and-forget: fetch drawing model config from the server. Stored in
// window.DRAWING_CONFIG so all subsequent calls to getDrawingConfig() return
// the live server values. Failures are silent — fallback defaults apply.
fetch('/api/drawing-config')
  .then(r => r.ok ? r.json() : null)
  .then(cfg => { if (cfg) window.DRAWING_CONFIG = cfg; })
  .catch(() => {});

try {
  renderLegend();
  applyTranslations();
  loadFromShare();
  initAdvent();
  initSeason();
  initAppBanner();
  initDailyPicture();
  refreshWipRow();
} catch (e) {
  console.error('[Lalabuba] Startup error:', e);
} finally {
}

// ─── Gallery: continue drawing ────────────────────────────────────────────────
async function continueArtwork(item) {
  const started = !!item.thumb && !item.jpeg; // R3 started picture (wip.js) vs Journal artwork
  showLoading();
  try {
    // 0. The picture's own settings, so segmentation yields the same numbered areas.
    if (item.difficulty && item.difficulty !== difficultySelect.value) {
      difficultySelect.value = item.difficulty;
      document.querySelectorAll('.level-card').forEach((c) => c.classList.toggle('selected', c.dataset.diff === item.difficulty));
    }
    if (item.palette && PALETTES[item.palette]) paletteSelect.value = item.palette;
    if (Number.isFinite(item.colorCount)) setColorCount(item.colorCount);
    if (typeof item.numbers === 'boolean') showNumbersInput.checked = item.numbers;
    if (item.subject && item.subject !== '?') subjectInput.value = item.subject;

    // 1. Restore clean line art (rebuilds baseImageData + regionMap via drawBaseImage)
    await renderGeneratedImage(item.lineArtDataUrl);

    // 2. Overwrite paintedImageData with the saved fill state
    const fillImg = await new Promise((res, rej) => {
      const img = new Image();
      img.onload = () => res(img);
      img.onerror = rej;
      img.src = item.fillDataUrl;
    });
    const fillC = document.createElement('canvas');
    fillC.width = previewCanvas.width;
    fillC.height = previewCanvas.height;
    fillC.getContext('2d').drawImage(fillImg, 0, 0, fillC.width, fillC.height);
    state.paintedImageData = fillC.getContext('2d').getImageData(0, 0, fillC.width, fillC.height);

    // 3. Restore which regions were already completed
    state.completedRegions = new Set(item.completedRegions || []);
    state.celebrationShown = false;
    // This artwork was already saved & counted when first completed; re-finishing
    // it from the Journal must not re-count stats/badges or duplicate the gallery
    // entry. (drawBaseImage just reset this to false — restore the "already
    // recorded" truth here, after the restore.)
    state.completionRecorded = !started; // a started picture is counted when it's finished
    state.coloringStartTime = Date.now();
    if (started) {
      state.wipId = item.id;
      state.lastSubject = item.subject;
      state.lastEnglishSubject = item.subjectEn || state.lastEnglishSubject;
      state.lastImageUrl = item.imageUrl || null;
      state.anyFillApplied = true;
      if (item.drawDataUrl) {
        const d = await new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = item.drawDataUrl; });
        drawCanvas.getContext('2d').drawImage(d, 0, 0, drawCanvas.width, drawCanvas.height);
        state.hasFreehand = true;
      }
    }
    track('gallery_resume'); // no props, no ID (R3)

    // 4. Reset undo stack (history from a previous session isn't replayable)
    state.undoStack = [];
    const undoBtn = document.getElementById('undo-button');
    if (undoBtn) undoBtn.disabled = true;

    // 5. Draw the restored fill state
    redrawCanvas();

    // 6. Show coloring UI elements
    const coloringHint = document.getElementById('coloring-hint');
    if (coloringHint) coloringHint.hidden = false;
    const challengeStrip = document.getElementById('challenge-strip');
    if (challengeStrip) challengeStrip.hidden = false;

    setStatus(t('done'));
    try { showProgress(pictureProgress()); } catch {}
  } catch {
    setStatus(t('genFailed'), true);
  } finally {
    hideLoading();
    document.querySelector('.workspace')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}

initGalleryHandlers(continueArtwork);

// ─── Journal access + progress affordances ───────────────────────────────────
(function initJournalAffordances() {
  const journalBtn = document.getElementById('journal-btn');
  if (journalBtn) {
    journalBtn.addEventListener('click', () => {
      clearJournalDirty();
      openGalleryModal(continueArtwork);
    });
  }
  const rewardsTeaser = document.getElementById('rewards-teaser');
  if (rewardsTeaser) {
    rewardsTeaser.addEventListener('click', () => {
      clearJournalDirty();
      openGalleryModal(continueArtwork);
    });
  }
  const communityNavBtn = document.getElementById('community-nav-btn');
  if (communityNavBtn) {
    communityNavBtn.addEventListener('click', () => openCommunityModal());
  }
  // Restore the "new sticker waiting" dot across sessions.
  let dirty = false;
  try { dirty = localStorage.getItem(JOURNAL_DIRTY_KEY) === '1'; } catch {}
  if (dirty) {
    const dot = document.getElementById('journal-dot');
    if (dot) dot.hidden = false;
  }
  refreshDaysColoredPill();
  refreshJournalCount();
  if (new URLSearchParams(location.search).get('open') === 'gallery') {
    clearJournalDirty();
    openGalleryModal(continueArtwork);
  }
})();

// ─── Hero suggestion cards ────────────────────────────────────────────────────
const CARD_GRADIENTS = [
  'linear-gradient(135deg,#ff9a9e,#fecfef)',
  'linear-gradient(135deg,#a1c4fd,#c2e9fb)',
  'linear-gradient(135deg,#d4fc79,#96e6a1)',
  'linear-gradient(135deg,#ffecd2,#fcb69f)',
  'linear-gradient(135deg,#e0c3fc,#8ec5fc)',
  'linear-gradient(135deg,#fddb92,#d1fdff)',
  'linear-gradient(135deg,#f9f,#c6f)',
  'linear-gradient(135deg,#b2f5ea,#81e6d9)',
];

// Shuffled once per visit; re-rendered on language change to update labels.
let examplePicks = null;

function renderExamples() {
  const grid = document.getElementById('examples-grid');
  if (!grid) return;
  // Shuffle once per session, reuse on subsequent renders
  if (!examplePicks) {
    const pool = [...EXAMPLE_SUGGESTIONS];
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    examplePicks = pool.slice(0, 4);
  }
  const lang = getCurrentLang();
  grid.innerHTML = examplePicks.map((item, idx) => {
    const label = item.labels?.[lang]
      || (item.subject.charAt(0).toUpperCase() + item.subject.slice(1));
    return `<button class="example-card" data-subject="${item.subject}" data-label="${label}" type="button" aria-label="${label}">
      <div class="example-card-art" style="background:${CARD_GRADIENTS[idx % CARD_GRADIENTS.length]}">
        <span class="example-emoji">${item.emoji}</span>
      </div>
      <p class="example-label">${label}</p>
    </button>`;
  }).join('');
  grid.querySelectorAll('.example-card').forEach(card => {
    card.addEventListener('click', () => {
      // A1: populate input only — don't auto-draw
      // B1: use translated label so user sees their language in the input field
      subjectInput.value = card.dataset.label;
      _pendingEnglishSubject = card.dataset.subject; // use English original for the AI prompt
      subjectInput.focus();
      pulseDraw();
    });
  });
}
renderExamples();

// ─── Shuffle suggestions button ──────────────────────────────────────────────
document.getElementById('shuffle-cards-btn').addEventListener('click', () => {
  const btn = document.getElementById('shuffle-cards-btn');
  btn.classList.remove('spinning');
  void btn.offsetWidth;          // reflow to restart animation
  btn.classList.add('spinning');

  examplePicks = null;           // force fresh shuffle
  renderExamples();

  // Stagger card deal-in animation
  document.querySelectorAll('.example-card').forEach((card, i) => {
    card.style.animationDelay = `${i * 0.07}s`;
    card.classList.add('deal-in');
    card.addEventListener('animationend', () => card.classList.remove('deal-in'), { once: true });
  });
});

