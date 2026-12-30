"use strict";
// Brevo (formerly Sendinblue) transactional email — Lalabuba OTP + password reset.
// Requires BREVO_API_KEY set as a Swarm secret (same account as taxalex).

const https = require("https");

const FROM_NAME  = "Lalabuba";
const FROM_EMAIL = "no-reply@lalabuba.com";

const OTP_SUBJECT = {
  en: "Your Lalabuba code",
  de: "Dein Lalabuba-Code",
  fr: "Votre code Lalabuba",
  es: "Tu código de Lalabuba",
  pt: "Seu código Lalabuba",
  ru: "Ваш код Lalabuba",
  it: "Il tuo codice Lalabuba",
  nl: "Jouw Lalabuba-code",
  pl: "Twój kod Lalabuba",
  tr: "Lalabuba kodunuz",
  zh: "你的 Lalabuba 验证码",
  hi: "आपका Lalabuba कोड",
};

const OTP_INTRO = {
  en: "Your verification code is:",
  de: "Dein Bestätigungscode lautet:",
  fr: "Votre code de vérification est :",
  es: "Tu código de verificación es:",
  pt: "Seu código de verificação é:",
  ru: "Ваш код подтверждения:",
  it: "Il tuo codice di verifica è:",
  nl: "Jouw verificatiecode is:",
  pl: "Twój kod weryfikacyjny to:",
  tr: "Doğrulama kodunuz:",
  zh: "您的验证码是：",
  hi: "आपका सत्यापन कोड है:",
};

const OTP_EXPIRES = {
  en: "This code expires in 10 minutes. Don't share it with anyone.",
  de: "Der Code ist 10 Minuten gültig. Teile ihn mit niemandem.",
  fr: "Ce code expire dans 10 minutes. Ne le partagez pas.",
  es: "Este código caduca en 10 minutos. No lo compartas.",
  pt: "Este código expira em 10 minutos. Não o compartilhe.",
  ru: "Код действителен 10 минут. Никому не сообщайте его.",
  it: "Questo codice scade in 10 minuti. Non condividerlo.",
  nl: "Deze code verloopt over 10 minuten. Deel hem met niemand.",
  pl: "Ten kod wygasa za 10 minut. Nie udostępniaj go.",
  tr: "Bu kod 10 dakika içinde sona erer. Kimseyle paylaşmayın.",
  zh: "此验证码在 10 分钟后过期。请勿与任何人分享。",
  hi: "यह कोड 10 मिनट में समाप्त हो जाएगा। इसे किसी के साथ साझा न करें।",
};

async function sendOtp(email, code, lang = "en") {
  const apiKey = process.env.BREVO_API_KEY;
  if (!apiKey) {
    console.warn("[email] BREVO_API_KEY not set — OTP not sent. code:", code);
    return { ok: true, skipped: true };
  }

  const subject = OTP_SUBJECT[lang] || OTP_SUBJECT.en;
  const intro   = OTP_INTRO[lang]   || OTP_INTRO.en;
  const expires = OTP_EXPIRES[lang]  || OTP_EXPIRES.en;

  const html = `<!DOCTYPE html>
<html><head><meta charset="utf-8"/></head>
<body style="font-family:sans-serif;background:#f9f9fb;margin:0;padding:32px 0;">
  <div style="max-width:400px;margin:0 auto;background:#fff;border-radius:16px;padding:32px;box-shadow:0 2px 16px rgba(0,0,0,.07);">
    <h1 style="font-size:1.5rem;color:#7c4dff;margin:0 0 8px;">🎨 Lalabuba</h1>
    <p style="color:#555;margin:0 0 24px;font-size:0.95rem;">${intro}</p>
    <div style="text-align:center;background:#f3f0ff;border-radius:12px;padding:24px 0;margin-bottom:24px;">
      <span style="font-size:2.5rem;font-weight:700;letter-spacing:0.35em;color:#1e1b2e;">${code}</span>
    </div>
    <p style="color:#888;font-size:0.85rem;margin:0;">${expires}</p>
  </div>
</body></html>`;

  const body = JSON.stringify({
    sender:      { name: FROM_NAME, email: FROM_EMAIL },
    to:          [{ email }],
    subject,
    htmlContent: html,
    textContent: `${intro} ${code}\n\n${expires}`,
  });

  await brevoSend(body);
  console.log("[email] OTP sent via Brevo"); // never log the address
  return { ok: true };
}

// Moderation alert to the team inbox (in-app content reports). Never throws —
// the report is already stored; email is a best-effort nudge.
const ALERT_TO = "info@lalabuba.com";
const ALERT_RETRY_DELAYS_MS = [10_000, 60_000, 300_000];

async function sendAdminAlert(subject, text) {
  const apiKey = process.env.BREVO_API_KEY;
  if (!apiKey) {
    console.warn("[email] BREVO_API_KEY not set — admin alert not sent:", subject);
    return { ok: true, skipped: true };
  }
  const body = JSON.stringify({
    sender:      { name: FROM_NAME, email: FROM_EMAIL },
    to:          [{ email: ALERT_TO }],
    // Header-injection hygiene: strip control chars, cap length.
    subject:     String(subject).replace(/[\x00-\x1F\x7F]+/g, " ").slice(0, 150),
    textContent: String(text),
  });
  // Brevo answers 503 "overflow" now and then (content report #31 alert lost
  // 2026-12-10). Callers don't wait for this, so a retry costs them nothing.
  let last;
  for (let attempt = 0; attempt < ALERT_RETRY_DELAYS_MS.length + 1; attempt++) {
    if (attempt) await new Promise((r) => setTimeout(r, ALERT_RETRY_DELAYS_MS[attempt - 1]));
    try {
      await brevoSend(body);
      return { ok: true };
    } catch (err) {
      last = err;
      if (err.status && err.status !== 429 && err.status < 500) break; // a retry cannot help
    }
  }
  console.error("[email] admin alert failed:", last.message);
  return { ok: false };
}

// Contact-form message → team inbox, Reply-To = the sender so a reply goes
// straight back. Throws on failure: the caller tells the user to retry.
async function sendContactMessage({ name, email, message, meta = "" }) {
  if (!process.env.BREVO_API_KEY) {
    if (process.env.APP_ENV === "prod" || process.env.NODE_ENV === "production") {
      throw new Error("BREVO_API_KEY not set");
    }
    console.warn("[email] BREVO_API_KEY not set — contact message not sent (dev)");
    return { ok: true, skipped: true };
  }
  const clean = (v, n) => String(v).replace(/[\x00-\x1F\x7F]+/g, " ").slice(0, n);
  await brevoSend(JSON.stringify({
    sender:      { name: FROM_NAME, email: FROM_EMAIL },
    to:          [{ email: ALERT_TO }],
    replyTo:     { email: clean(email, 200), name: clean(name, 100) },
    subject:     `Contact from ${clean(name, 80)}`,
    textContent: `${String(message)}\n\n— ${clean(name, 100)} <${clean(email, 200)}>${meta ? `\n${meta}` : ""}`,
  }));
  return { ok: true };
}

// Plain-text mail to one parent (weekly pack, lib/parent-pack.js). Text only on
// purpose: in HTML mails Brevo rewrites every link, in text mails they stay as they are.
// Brevo adds an open pixel to every mail (removable only on its Enterprise plan), so the
// parents' notice says so; contactPixelTrackingConsent=false makes it count opens without
// address or IP (measured 2026-12-30). Throws on failure (err.badAddress = this address
// will never work; err.status = refused, not sent; neither = no answer).
async function sendPlain({ to, subject, text, unsubscribeUrl }) {
  if (!process.env.BREVO_API_KEY) {
    if (process.env.APP_ENV === "prod") throw new Error("BREVO_API_KEY not set");
    console.warn("[email] BREVO_API_KEY not set — mail not sent (dev):", subject);
    return { ok: true, skipped: true };
  }
  await brevoSend(JSON.stringify({
    sender: { name: FROM_NAME, email: FROM_EMAIL }, to: [{ email: to, contactPixelTrackingConsent: false }], replyTo: { email: ALERT_TO },
    subject, textContent: text,
    ...(unsubscribeUrl ? { headers: { "List-Unsubscribe": `<${unsubscribeUrl}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } } : {}),
  }));
  return { ok: true };
}

// Addresses that bounced for good, do not exist or complained in the last 7 days
// (lower case; never logged). [] when Brevo does not answer: the next hour asks again.
async function deadAddresses() {
  if (!process.env.BREVO_API_KEY) return [];
  const out = new Set();
  for (const event of ["hardBounces", "invalid", "spam"]) {
    try {
      const res = await fetch(`https://api.brevo.com/v3/smtp/statistics/events?days=7&limit=500&event=${event}`,
        { headers: { "api-key": process.env.BREVO_API_KEY }, signal: AbortSignal.timeout(10_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      for (const e of (await res.json()).events || []) if (e.email) out.add(String(e.email).toLowerCase());
    } catch (err) { console.warn(`[email] ${event} list not read:`, err.message); }
  }
  return [...out];
}

// Brevo transactional email API (v3). Resolves on 2xx, rejects otherwise.
function brevoSend(body) {
  return new Promise((resolve, reject) => {
    const req = https.request({
      hostname: "api.brevo.com",
      path:     "/v3/smtp/email",
      method:   "POST",
      headers: {
        "api-key":        process.env.BREVO_API_KEY,
        "Content-Type":   "application/json",
        "Content-Length": Buffer.byteLength(body),
      },
    }, (res) => {
      let data = "";
      res.on("data", c => { data += c; });
      res.on("end", () => {
        if (res.statusCode >= 200 && res.statusCode < 300) {
          resolve();
        } else {
          console.error("[email] Brevo error", res.statusCode, data);
          reject(Object.assign(new Error(`Brevo API error: ${res.statusCode}`), {
            status: res.statusCode, badAddress: res.statusCode === 400 && /email is not valid in to/i.test(data) }));
        }
      });
    });
    req.on("error", reject);
    req.write(body);
    req.end();
  });
}

module.exports = { sendOtp, sendAdminAlert, sendContactMessage, sendPlain, deadAddresses, TEAM_INBOX: ALERT_TO };
