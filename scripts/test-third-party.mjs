// Privacy guard (owner decision 2026-12-19): pages served to children make no
// requests to third parties except Cloudflare Turnstile (Cloudflare already
// proxies every request as our CDN). Scans what the browser would load:
// src/href of loaded resources, CSS @import/url(), and absolute URLs that
// client JS assigns to src / fetch. Plain outbound <a href> links are fine.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = new URL('..', import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1');
const ALLOWED = new Set(['lalabuba.com', 'www.lalabuba.com', 'dev.lalabuba.com', 'challenges.cloudflare.com', 'www.w3.org']);
let fail = 0, pass = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.error('FAIL', m); } };

function walk(d, out = []) {
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    if (f === 'node_modules' || f === 'mockups') continue;
    statSync(p).isDirectory() ? walk(p, out) : out.push(p);
  }
  return out;
}
const files = walk(join(ROOT, 'public')).filter((f) => /\.(html|css|m?js)$/.test(f));
files.push(...['lib/render-docs-page.js', 'server.js'].map((f) => join(ROOT, f)));
const hostOf = (u) => u.replace(/^(https?:)?\/\//, '').split(/[/?#:'"`)]/)[0];
const bad = [];
for (const f of files) {
  const s = readFileSync(f, 'utf8');
  const rel = relative(ROOT, f);
  const pats = [
    /<(?:script|img|iframe|source|audio|video|embed)\b[^>]*\bsrc=["']((?:https?:)?\/\/[^"']+)/gi,
    /<link\b(?=[^>]*\brel=["'](?:stylesheet|preload|preconnect|dns-prefetch|modulepreload|icon|manifest)["'])[^>]*\bhref=["']((?:https?:)?\/\/[^"']+)/gi,
    /@import\s+(?:url\()?["']?((?:https?:)?\/\/[^"')]+)/gi,
    /url\(\s*["']?((?:https?:)?\/\/[^"')]+)/gi,
    /\.src\s*=\s*[`"']((?:https?:)?\/\/[^`"']+)/g,
    /\bfetch\(\s*[`"']((?:https?:)?\/\/[^`"']+)/g,
  ];
  for (const re of pats) for (const m of s.matchAll(re)) {
    const h = hostOf(m[1]);
    if (!ALLOWED.has(h)) bad.push(`${rel}: ${h}`);
  }
}
// Server-side fetches (provider APIs) are allowed in server code — only client files fail.
const clientBad = bad.filter((b) => b.startsWith('public'));
ok(clientBad.length === 0, 'third-party loads in public/: ' + [...new Set(clientBad)].join(', '));

// Every JS file the browser imports must be served as JavaScript: an unknown
// extension (e.g. .mjs before 2026-12-19) is octet-stream and kills main.js.
const mime = readFileSync(join(ROOT, 'server.js'), 'utf8');
for (const f of files.filter((f) => f.includes('public'))) {
  const ext = f.slice(f.lastIndexOf('.'));
  if (ext === '.mjs' || ext === '.js') ok(mime.includes(`"${ext}": "application/javascript`), 'server MIME for ' + ext);
}
for (const f of files.filter((f) => /public[\\/]js[\\/].*\.m?js$/.test(f))) {
  for (const m of readFileSync(f, 'utf8').matchAll(/^\s*import\s[^'"]*['"](\.{1,2}\/[^'"]+)['"]/gm)) {
    ok(/\.js(\?[^/]*)?$/.test(m[1]), `${relative(ROOT, f)} imports ${m[1]} � use a .js extension`);
  }
}

// Voice input must be on-device only; narration only with a local voice.
const main = readFileSync(join(ROOT, 'public/js/main.js'), 'utf8');
ok(/processLocally' in SR\.prototype/.test(main) && /rec\.processLocally = true/.test(main), 'voice input requires on-device recognition');
globalThis.localStorage ??= { getItem: () => null, setItem() {} };
globalThis.navigator ??= { language: 'en' };
const { pickLocalVoice } = await import('../public/js/narrate.js');
const V = (lang, name, localService) => ({ lang, name, localService });
const voices = [V('de-DE', 'Google Deutsch', false), V('en-US', 'Google US English', false), V('en-GB', 'Microsoft George', true), V('de-DE', 'Microsoft Katja', true)];
ok(pickLocalVoice(voices, 'de-DE')?.name === 'Microsoft Katja', 'de picks local voice');
ok(pickLocalVoice(voices, 'en-US')?.name === 'Microsoft George', 'en-US falls back to local en-GB, not Google online');
ok(pickLocalVoice(voices, 'tr-TR') === null, 'no local tr voice → silent');
ok(pickLocalVoice([V('de_DE', 'x', true)], 'de-DE')?.name === 'x', 'underscore locale');

console.log(`test-third-party: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
