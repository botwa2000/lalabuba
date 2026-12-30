// Sign-up form of the weekly parent pack (growth plan R4). Only on pages that carry the
// form. Cloudflare Turnstile loads when the e-mail field is used, never on page load.
const box = document.querySelector('[data-pp]');
const form = box && box.querySelector('form');

if (form && !form.dataset.ready) {
  form.dataset.ready = '1';
  const msg = form.querySelector('.pp-msg');
  const btn = form.querySelector('.pp-btn');
  const input = form.elements.email;
  const agree = form.elements.consent;
  let token = '', widget = null, loading = null, waiting = null;

  const say = (text, ok) => { msg.textContent = text; msg.className = 'pp-msg ' + (ok ? 'pp-ok' : 'pp-err'); };

  function loadCheck() {
    if (loading) return loading;
    loading = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
      s.onload = () => window.turnstile.ready(() => {
        widget = window.turnstile.render(form.querySelector('.pp-check'), {
          sitekey: form.dataset.sitekey, language: form.dataset.lang, size: 'flexible', appearance: 'interaction-only',
          callback: (t) => { token = t; if (waiting) { waiting(t); waiting = null; } },
          'expired-callback': () => { token = ''; },
        });
        resolve();
      });
      s.onerror = () => { loading = null; reject(new Error('check')); };
      document.head.appendChild(s);
    });
    return loading;
  }
  // The check may ask for a tap, so give it a minute.
  const getToken = () => token ? Promise.resolve(token) : new Promise((resolve, reject) => {
    waiting = resolve;
    setTimeout(() => reject(new Error('check')), 60000);
  });

  input.addEventListener('focus', () => { loadCheck().catch(() => {}); }, { once: true });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (btn.disabled) return;
    if (!input.value.trim() || !input.checkValidity()) { say(form.dataset.bad); input.focus(); return; }
    if (!agree.checked) { say(form.dataset.tick); agree.focus(); return; }
    btn.disabled = true; say('…', true);
    try {
      await loadCheck();
      const res = await fetch('/api/parent-pack/subscribe', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: input.value.trim(), lang: form.dataset.lang, page: location.pathname, consent: agree.checked, website: form.elements.website.value, turnstileToken: await getToken() }),
      });
      if (res.ok) { say(form.dataset.sent, true); form.classList.add('pp-sent'); return; }
      say(res.status === 400 ? form.dataset.bad : form.dataset.fail);
    } catch { say(form.dataset.fail); }
    btn.disabled = false; token = '';
    if (widget !== null) window.turnstile.reset(widget);
  });

  // "Form seen": counted once per page view when it is really on screen.
  if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver((es) => {
      if (!es.some((x) => x.isIntersecting)) return;
      io.disconnect();
      if (typeof window.lalaTrack === 'function') window.lalaTrack('pack_form', { act: 'shown' });
    }, { threshold: 0.5 });
    io.observe(form);
  }
}
