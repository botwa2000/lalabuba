import { state } from './state.js';
import { t } from './i18n.js';
import { subjectInput, difficultySelect } from './dom.js';
import { setStatus, showLoading, hideLoading, activePalette, showCanvasError } from './ui.js';
import { renderGeneratedImage } from './canvas.js';
import { SIZE_DIMS } from './data.js';
import { recordGeneration } from './progress.js';
import { maybeShowChildSelector } from './account.js';
import { track } from './analytics.js';

export function svgDataUrl(svg) {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export function svgShell(body) {
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024">`,
    `<rect width="1024" height="1024" fill="white"/>`,
    `<g fill="none" stroke="#111" stroke-width="18" stroke-linecap="round" stroke-linejoin="round">`,
    body,
    `</g>`,
    `</svg>`,
  ].join("");
}

export function buildDemoImage(subject) {
  const normalized = subject.toLowerCase();

  if (normalized.includes("butterfly")) {
    return svgDataUrl(svgShell(`
      <ellipse cx="360" cy="390" rx="170" ry="210"/>
      <ellipse cx="664" cy="390" rx="170" ry="210"/>
      <ellipse cx="390" cy="670" rx="150" ry="180"/>
      <ellipse cx="634" cy="670" rx="150" ry="180"/>
      <line x1="512" y1="240" x2="512" y2="790"/>
      <circle cx="512" cy="215" r="48"/>
      <line x1="490" y1="170" x2="450" y2="120"/>
      <line x1="534" y1="170" x2="574" y2="120"/>
      <circle cx="322" cy="382" r="48"/>
      <circle cx="700" cy="382" r="48"/>
      <circle cx="402" cy="676" r="42"/>
      <circle cx="622" cy="676" r="42"/>
    `));
  }

  if (normalized.includes("rocket")) {
    return svgDataUrl(svgShell(`
      <path d="M512 140 C610 220 646 370 632 560 L392 560 C378 370 414 220 512 140 Z"/>
      <path d="M432 560 L330 710 L430 690 L470 820 L512 730"/>
      <path d="M592 560 L694 710 L594 690 L554 820 L512 730"/>
      <path d="M452 560 L452 860 L572 860 L572 560"/>
      <circle cx="512" cy="350" r="72"/>
      <path d="M452 860 Q512 960 572 860"/>
    `));
  }

  if (normalized.includes("cat")) {
    return svgDataUrl(svgShell(`
      <circle cx="512" cy="390" r="210"/>
      <path d="M350 250 L414 120 L470 250"/>
      <path d="M554 250 L610 120 L674 250"/>
      <circle cx="438" cy="380" r="22"/>
      <circle cx="586" cy="380" r="22"/>
      <path d="M470 470 Q512 510 554 470"/>
      <path d="M512 420 L480 462 L544 462 Z"/>
      <line x1="450" y1="455" x2="336" y2="430"/>
      <line x1="450" y1="485" x2="330" y2="490"/>
      <line x1="574" y1="455" x2="688" y2="430"/>
      <line x1="574" y1="485" x2="694" y2="490"/>
      <path d="M404 600 Q512 720 620 600"/>
    `));
  }

  if (normalized.includes("turtle")) {
    return svgDataUrl(svgShell(`
      <ellipse cx="512" cy="540" rx="240" ry="185"/>
      <circle cx="512" cy="280" r="76"/>
      <ellipse cx="248" cy="448" rx="96" ry="48" transform="rotate(-35 248 448)"/>
      <ellipse cx="776" cy="448" rx="96" ry="48" transform="rotate(35 776 448)"/>
      <ellipse cx="268" cy="648" rx="88" ry="42" transform="rotate(30 268 648)"/>
      <ellipse cx="756" cy="648" rx="88" ry="42" transform="rotate(-30 756 648)"/>
      <polygon points="512,430 552,452 552,496 512,518 472,496 472,452"/>
      <polygon points="432,496 472,518 472,562 432,584 392,562 392,518"/>
      <polygon points="592,496 632,518 632,562 592,584 552,562 552,518"/>
      <polygon points="512,518 552,540 552,584 512,606 472,584 472,540"/>
      <polygon points="432,584 472,606 472,650 432,672 392,650 392,606"/>
      <polygon points="592,584 632,606 632,650 592,672 552,650 552,606"/>
      <circle cx="492" cy="258" r="16"/>
    `));
  }

  if (normalized.includes("castle")) {
    return svgDataUrl(svgShell(`
      <rect x="250" y="330" width="524" height="470"/>
      <rect x="210" y="260" width="120" height="180"/>
      <rect x="694" y="260" width="120" height="180"/>
      <rect x="320" y="250" width="90" height="120"/>
      <rect x="614" y="250" width="90" height="120"/>
      <path d="M450 800 L450 610 Q512 530 574 610 L574 800"/>
      <rect x="342" y="430" width="90" height="90"/>
      <rect x="592" y="430" width="90" height="90"/>
      <line x1="250" y1="330" x2="774" y2="330"/>
    `));
  }

  return svgDataUrl(svgShell(`
    <circle cx="512" cy="360" r="180"/>
    <ellipse cx="512" cy="690" rx="250" ry="170"/>
    <circle cx="430" cy="330" r="34"/>
    <circle cx="594" cy="330" r="34"/>
    <path d="M420 430 Q512 510 604 430"/>
    <circle cx="512" cy="690" r="56"/>
    <circle cx="398" cy="690" r="44"/>
    <circle cx="626" cy="690" r="44"/>
  `));
}

export async function generatePage(subject, seedOverride = null, isPreDefined = false) {
  // Transition to coloring layout immediately so canvas & loading overlay are visible
  document.querySelector('.app')?.classList.remove('app-hero');
  // Auto-collapse sidebar so canvas gets full width on first draw
  const cp = document.querySelector('.config-panel');
  if (cp) {
    cp.classList.add('collapsed');
    cp.classList.remove('mobile-open');
    const toggleBtn = document.getElementById('panel-toggle');
    if (toggleBtn) toggleBtn.textContent = '▶';
  }
  const difficulty = difficultySelect.value;
  setStatus(t('generating', subject, difficulty));
  showLoading();
  track('image_generate_started', { subject, difficulty });
  await new Promise(r => requestAnimationFrame(r));
  try {
    const imageUrl = await requestGeneratedImage(subject, difficulty, seedOverride, isPreDefined);
    await renderGeneratedImage(imageUrl);
    track('image_generate_success', { subject, difficulty });
    try { recordGeneration(); } catch { /* progress is best-effort */ }
    // Clear undo stack for new image
    state.undoStack = [];
    const undoBtn = document.getElementById('undo-button');
    if (undoBtn) undoBtn.disabled = true;
    setStatus(t('done'));
    maybeShowChildSelector();
    // Show coloring hint and challenge strip
    const coloringHint = document.getElementById('coloring-hint');
    if (coloringHint) coloringHint.hidden = false;
    const challengeStrip = document.getElementById('challenge-strip');
    if (challengeStrip) challengeStrip.hidden = false;
    document.getElementById('regen-button').disabled = false;
  } catch (err) {
    const msg = err.message || t('genFailed');
    track('image_generate_failed', { subject, difficulty, error: msg });
    setStatus(msg, true);
    showCanvasError(msg); // visible in the canvas area even when the panel/status bar is closed (mobile)
    // A refused subject must not be a dead end: main.js adds safe one-tap ideas.
    if (err.code === 'unsafe') document.dispatchEvent(new CustomEvent('lalabuba:refused'));
    // Paused (rate_limited) or the same words re-drawn too often (reroll_cap):
    // main.js shows ready-made pictures that fit, one tap to colour (G7).
    // paused: new drawings can't be made right now (safety check / picture service down).
    if ((err.code === 'rate_limited' || err.code === 'reroll_cap' || err.code === 'paused') && err.pictures?.length) {
      document.dispatchEvent(new CustomEvent('lalabuba:picks', { detail: { kind: err.code, pictures: err.pictures, subject } }));
    }
  } finally {
    hideLoading();
  }
}

// The community ID, only when the visitor accepted analytics (same rule as t.js).
function consentedInstallId() {
  try {
    const p = JSON.parse(localStorage.getItem('lala_cookie_consent') || 'null');
    if (!p?.analytics) return null;
    const id = localStorage.getItem('lalabuba-community-id');
    return id && /^[0-9a-f-]{36}$/.test(id) ? id : null;
  } catch { return null; }
}

const isNative = () => document.documentElement.classList.contains('is-native');

// Drawing-session ticket from the server (lib/gen-session.js): the per-session
// limit counts against it. Kept in memory only — never stored — so a reload
// starts a new session.
let genSessionTicket = null;

// Turnstile tokens are single-use, so every generation takes its own: wait for
// one, then clear it and restart the silent challenge for the next request.
// Waiting covers both api.js still loading (it is injected async — challenge
// links call this ~80 ms after page load) and a slow or interactive challenge.
// Never POSTs without a token: that is a guaranteed 403 "Bot check failed".
async function takeTurnstileToken() {
  if (isNative()) return null;
  const el = document.getElementById('turnstile-widget');
  const current = () => state.turnstileToken || (el && window.turnstile ? window.turnstile.getResponse(el) : null);
  let token = current();
  if (!token) {
    // A drawing is now waiting: show the checkbox if CF already asked for one
    // (main.js keeps it off-screen until something needs the token).
    state.turnstileWaiting = true;
    if (state.turnstileInteractive) document.body.classList.add('ts-needs-interaction');
    try {
      token = await new Promise((resolve) => {
        const poll = setInterval(() => {
          const t = current();
          if (t) { clearInterval(poll); clearTimeout(timer); resolve(t); }
        }, 100);
        const timer = setTimeout(() => { clearInterval(poll); resolve(null); }, 45000);
      });
    } finally {
      state.turnstileWaiting = false;
      if (!token) document.body.classList.remove('ts-needs-interaction');
    }
  }
  state.turnstileToken = null;
  if (window.turnstile && el) window.turnstile.reset(el);
  if (!token) throw new Error('Security check is taking a moment — please try again.');
  return token;
}

export async function requestGeneratedImage(subject, difficulty = "medium", seedOverride = null, isPreDefined = false) {
  const provider = 'backend';
  const seed = (seedOverride !== null && Number.isFinite(seedOverride))
    ? Math.floor(seedOverride)
    : Math.floor(Math.random() * 2_000_000_000);
  state.lastSeed = seed;

  if (provider === "demo") {
    return buildDemoImage(subject);
  }

  if (provider === "direct") {
    // Browser-to-Pollinations direct path is intentionally disabled.
    // Reason: the browser TLS handshake can trigger OS certificate-selection
    // dialogs on machines with client certs (enterprise, MDM). All requests
    // go through the backend (server-to-server) where no such prompts occur.
    // Fall through to the backend block below.
  }

  if (provider === "backend" || provider === "direct") {
    const apiBase = '';

    const source = state.generationSource || 'custom';
    state.generationSource = null;
    state.lastSubject = subject; // what a report refers to
    state.lastSource = source;

    // Hard timeout — prevents an infinite hang on slow connections.
    // Novel subjects take ~20-30s on the server (Novita); Pollinations cache
    // hits return in ~1-2s. Hard/extreme go straight to Novita (~20-30s).
    const _clientTimeout = window.DRAWING_CONFIG?.generation?.clientTimeoutMs ?? 80000;
    const post = async (turnstileToken) => {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), _clientTimeout);
      try {
        return await fetch(`${apiBase}/api/generate-image`, {
          method: "POST",
          signal: controller.signal,
          headers: { "Content-Type": "application/json", ...(genSessionTicket ? { "X-Gen-Session": genSessionTicket } : {}) },
          body: JSON.stringify({
            subject,
            difficulty,
            artStyle: state.artStyle || 'structured',
            size: state.selectedSize,
            seed,
            width:  (SIZE_DIMS[state.selectedSize] || SIZE_DIMS.medium).w,
            height: (SIZE_DIMS[state.selectedSize] || SIZE_DIMS.medium).h,
            turnstileToken: turnstileToken || undefined,
            // Stats dashboard (lib/usage.js): where the subject came from + UI language.
            source,
            lang: (document.documentElement.lang || '').slice(0, 2) || undefined,
            installId: consentedInstallId() || undefined,
            // This client shows ready-made pictures when the same words were re-drawn too often.
            caps: ['reroll_cap'],
          }),
        });
      } catch (err) {
        if (err.name === 'AbortError') {
          throw new Error(t('genTimeout'));
        }
        throw err;
      } finally {
        clearTimeout(timeoutId);
      }
    };

    // A restarting server / unreachable origin fails fast (502, Cloudflare 520-523,
    // or fetch's network TypeError) without generating anything: retry quietly with
    // a fresh single-use Turnstile token instead of showing "busy" (2026-11-30
    // prod restart). Slow failures (504/524, our own timeout) are not retried.
    const TRANSIENT = (s) => s === 502 || (s >= 520 && s <= 523);
    const RETRY_WAITS_MS = [2000, 5000];
    let response;
    for (let attempt = 0; ; attempt++) {
      try {
        response = await post(await takeTurnstileToken());
        if (!TRANSIENT(response.status) || attempt >= RETRY_WAITS_MS.length) break;
      } catch (err) {
        if (!(err instanceof TypeError) || attempt >= RETRY_WAITS_MS.length) throw err;
      }
      await new Promise((r) => setTimeout(r, RETRY_WAITS_MS[attempt]));
    }
    // A rejected token (expired / already redeemed) is not the user's fault —
    // fetch a fresh one and try once more before surfacing "Bot check failed".
    if (response.status === 403 && !isNative()) {
      response = await post(await takeTurnstileToken());
    }

    const ticket = response.headers.get('X-Gen-Session');
    if (ticket) genSessionTicket = ticket;

    if (!response.ok) {
      let message = `Image request failed (${response.status}).`;
      let code = null, payload = null;
      try {
        payload = await response.json();
        if (payload?.error) message = payload.error;
        if (typeof payload?.code === 'string') code = payload.code;
      } catch { /* keep generic message */ }
      if (code === 'unsafe') message = t('unsafeMsg');
      else if (code === 'rate_limited') message = t('rateLimitedMsg', Math.max(1, Math.ceil((Number(payload?.retryAfterSec) || 3600) / 60)));
      else if (code === 'reroll_cap') message = t('rerollCapMsg');
      else if (code === 'paused') message = t('pausedMsg');
      const err = new Error(message);
      err.code = code;
      err.pictures = Array.isArray(payload?.pictures) ? payload.pictures.filter((p) => typeof p?.url === 'string' && p.url.startsWith('/img/g/')).slice(0, 3) : [];
      throw err;
    }

    // Server echoes the seed and (when Blob is configured) a persistent image URL.
    const echoedSeed = response.headers.get('X-Image-Seed');
    if (echoedSeed) state.lastSeed = parseInt(echoedSeed, 10);
    state.lastImageUrl = response.headers.get('X-Image-Url') || null;

    const contentType = response.headers.get('content-type') || '';
    if (!contentType.startsWith('image/')) {
      const text = await response.text().catch(() => '');
      throw new Error(`Server returned non-image response (${contentType}): ${text.slice(0, 120)}`);
    }

    const blob = await response.blob();
    if (blob.size === 0) throw new Error("Server returned an empty image. Please try again.");
    return URL.createObjectURL(blob);
  }

  throw new Error(`Unknown provider: ${provider}`);
}
