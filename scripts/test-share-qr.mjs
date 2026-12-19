// Challenge QR is generated locally (public/js/qr.js) — no third-party QR service.
// Renders QR SVGs to PNG (sharp) and decodes them with OpenCV (python cv2) when available.
import { qrDataUrl } from '../public/js/qr.js';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);

let fail = 0, pass = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.error('FAIL', m); } };

const share = readFileSync(new URL('../public/js/share.js', import.meta.url), 'utf8');
ok(!/qrserver|api\.qr|chart\.googleapis/.test(share), 'share.js has no external QR service');
ok(/qrDataUrl\(url\)/.test(share), 'share.js uses local qrDataUrl');

const urls = [
  'https://lalabuba.com/?s=1&q=cat&d=easy&p=pastel&c=12&seed=123456789&cid=abc123def4',
  'https://lalabuba.com/?' + new URLSearchParams({ s: '1', q: 'Schneemann mit Mütze 雪人', d: 'extreme', p: 'rainbow', c: '24', seed: '4294967295', cid: 'zzzzzzzzzzzz', img: '/img/g/dog-easy-1964696074.png' }),
];
const dir = mkdtempSync(join(tmpdir(), 'qr-'));
const pngs = [];
try {
  const sharp = require('sharp');
  for (const [i, u] of urls.entries()) {
    const du = qrDataUrl(u);
    ok(du.startsWith('data:image/svg+xml'), 'data url ' + i);
    const svg = decodeURIComponent(du.split(',')[1]);
    ok(!/https?:\/\/(?!www\.w3\.org)/.test(svg), 'svg has no external refs ' + i);
    const f = join(dir, `q${i}.png`);
    writeFileSync(f, await sharp(Buffer.from(svg), { density: 300 }).resize(600, 600, { kernel: 'nearest' }).png().toBuffer());
    pngs.push([f, u]);
  }
  const py = `import sys,cv2\nfor p in sys.argv[1:]:\n  print(cv2.QRCodeDetector().detectAndDecode(cv2.imread(p))[0])`;
  const r = spawnSync('python', ['-c', py, ...pngs.map(p => p[0])], { encoding: 'utf8' });
  if (r.status === 0) {
    const out = r.stdout.trim().split(/\r?\n/);
    pngs.forEach(([, u], i) => ok(out[i] === u, `decode ${i}: got ${out[i]}`));
  } else console.log('  (cv2 not available — decode step skipped)');
} finally { rmSync(dir, { recursive: true, force: true }); }

console.log(`test-share-qr: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
