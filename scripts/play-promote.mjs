#!/usr/bin/env node
// Promote a build that is already on a Play test track to another track (default
// internal → production) without rebuilding: Play refuses a second upload of the
// same versionCode, and the tested binary is the one that should ship.
//
//   node scripts/play-promote.mjs status
//   node scripts/play-promote.mjs promote <versionCode> [from=internal] [to=production]
//
// Committing a production edit sends it to Google review (only with the owner's go).
// Release notes are copied from the source release. Node built-ins only.
import { readFileSync } from 'node:fs';
import { createSign } from 'node:crypto';

const SA_PATH = process.env.PLAY_SA_PATH || 'C:/Users/Alexa/OneDrive/Dev/bonifatus-secrets/gcloud-codemagic-publisher.json';
const PKG = 'com.lalabuba.lalabuba';
const API = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${PKG}`;

const b64url = (b) => Buffer.from(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');

async function token() {
  const sa = JSON.parse(readFileSync(SA_PATH, 'utf8'));
  const now = Math.floor(Date.now() / 1000);
  const head = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const body = b64url(JSON.stringify({ iss: sa.client_email, scope: 'https://www.googleapis.com/auth/androidpublisher',
    aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 }));
  const sig = b64url(createSign('RSA-SHA256').update(`${head}.${body}`).sign(sa.private_key));
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=${head}.${body}.${sig}` });
  const j = await r.json();
  if (!j.access_token) throw new Error(`OAuth failed: HTTP ${r.status}`);
  return j.access_token;
}

let TOKEN;
async function call(method, path, body) {
  const r = await fetch(API + path, { method, headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  if (!r.ok) throw new Error(`${method} ${path} → HTTP ${r.status}\n${text.slice(0, 800)}`);
  return text ? JSON.parse(text) : {};
}

const show = (t) => (t.releases || []).map((r) =>
  `  ${t.track.padEnd(11)} ${String(r.name || '').padEnd(18)} ${r.status.padEnd(10)} codes=${(r.versionCodes || []).join(',')}${r.userFraction ? ` fraction=${r.userFraction}` : ''}`).join('\n');

async function main() {
  const [mode = 'status', code, from = 'internal', to = 'production'] = process.argv.slice(2);
  TOKEN = await token();
  const edit = await call('POST', '/edits', {});
  try {
    if (mode === 'status') {
      const { tracks } = await call('GET', `/edits/${edit.id}/tracks`);
      for (const t of tracks) if (t.releases?.length) console.log(show(t));
      return;
    }
    if (mode !== 'promote' || !code) throw new Error('usage: promote <versionCode> [from] [to]');
    const src = await call('GET', `/edits/${edit.id}/tracks/${from}`);
    const rel = (src.releases || []).find((r) => (r.versionCodes || []).includes(String(code)));
    if (!rel) throw new Error(`versionCode ${code} is not on the ${from} track:\n${show(src)}`);
    const release = { name: rel.name, versionCodes: [String(code)], status: 'completed' };
    if (rel.releaseNotes) release.releaseNotes = rel.releaseNotes;
    await call('PUT', `/edits/${edit.id}/tracks/${to}`, { track: to, releases: [release] });
    const done = await call('POST', `/edits/${edit.id}:commit`, {});
    console.log(`committed edit ${done.id}: ${rel.name} (${code}) ${from} → ${to}, notes: ${(rel.releaseNotes || []).map((n) => n.language).join(' ') || 'none'}`);
    const after = await call('POST', '/edits', {});
    console.log(show(await call('GET', `/edits/${after.id}/tracks/${to}`)));
    await call('DELETE', `/edits/${after.id}`);
  } finally {
    if (mode === 'status') await call('DELETE', `/edits/${edit.id}`).catch(() => {});
  }
}

main().catch((e) => { console.error(e.message); process.exit(1); });
