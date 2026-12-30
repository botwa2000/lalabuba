"use strict";
// The weekly parent pack as one A4 PDF (growth plan R4): one picture per page, a name
// line on top and the R7 print footer (QR + line) at the bottom. Written without a PDF
// library: every page is three grey images. Text sits in ready-made strips
// (public/img/pack/{head,foot}-<lang>.png, scripts/make-pack-strips.py), so all 12
// scripts work without fonts on the server.
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const { promisify } = require("util");
const deflate = promisify(zlib.deflate);
const printFooter = require("./print-footer");

const W = 595, H = 842, M = 40, SIDE = W - 2 * M;
const HEAD_H = 24, FOOT_H = 60;          // pt, as in scripts/make-pack-strips.py
const STRIPS = path.join(__dirname, "../public/img/pack");
const MAX_PX = 1500;

/** Image file → 4-bit grey PDF image. Near-white paper noise becomes white. */
async function grey4(file, maxPx) {
  const sharp = require("sharp");
  let img = sharp(file).flatten({ background: "#fff" }).greyscale();
  if (maxPx) img = img.resize({ width: maxPx, height: maxPx, fit: "inside", withoutEnlargement: true });
  const { data, info } = await img.raw().toBuffer({ resolveWithObject: true });
  const ch = info.channels, row = Math.ceil(info.width / 2);
  const out = Buffer.alloc(row * info.height);
  for (let y = 0; y < info.height; y++) for (let x = 0; x < info.width; x++) {
    const v = data[(y * info.width + x) * ch];
    const g = v > 225 ? 15 : Math.round(v / 17);
    out[y * row + (x >> 1)] |= x & 1 ? g : g << 4;
  }
  return { w: info.width, h: info.height, data: await deflate(out, { level: 9 }) };
}

/** @param {string[]} files picture files in page order  @returns {Promise<Buffer>} */
async function buildPdf(files, lang, title) {
  const objs = [null];                   // 1-based
  const add = (dict, stream) => { objs.push({ dict, stream }); return objs.length - 1; };
  const image = (i) => add(`/Type /XObject /Subtype /Image /Width ${i.w} /Height ${i.h} /ColorSpace /DeviceGray /BitsPerComponent 4 /Filter /FlateDecode /Length ${i.data.length}`, i.data);
  const pagesId = add("");               // filled in below
  const head = image(await grey4(path.join(STRIPS, `head-${lang}.png`)));
  const foot = image(await grey4(path.join(STRIPS, `foot-${lang}.png`)));
  const link = add(`/Type /Annot /Subtype /Link /Border [0 0 0] /Rect [${M} 24 ${W - M} ${24 + FOOT_H}] /A << /S /URI /URI (${printFooter.qrUrl(lang, "parent-pack")}) >>`);
  const kids = [];
  for (const f of files) {
    const i = await grey4(f, MAX_PX);    // one after the other: keeps memory and CPU low
    const id = image(i);
    const scale = Math.min(SIDE / i.w, (H - 60 - HEAD_H - FOOT_H - 40) / i.h);
    const w = i.w * scale, h = i.h * scale;
    const bottom = 24 + FOOT_H, top = H - 36 - HEAD_H;
    const n = (v) => v.toFixed(2);
    const draw = Buffer.from(
      `q ${SIDE} 0 0 ${HEAD_H} ${M} ${H - 36 - HEAD_H} cm /Hd Do Q\n` +
      `q ${n(w)} 0 0 ${n(h)} ${n((W - w) / 2)} ${n(bottom + (top - bottom - h) / 2)} cm /Im Do Q\n` +
      `q ${SIDE} 0 0 ${FOOT_H} ${M} 24 cm /Ft Do Q\n`);
    const content = add(`/Length ${draw.length}`, draw);
    kids.push(add(`/Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${W} ${H}] /Contents ${content} 0 R /Annots [${link} 0 R] /Resources << /XObject << /Hd ${head} 0 R /Im ${id} 0 R /Ft ${foot} 0 R >> >>`));
  }
  objs[pagesId].dict = `/Type /Pages /Count ${kids.length} /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}]`;
  const root = add(`/Type /Catalog /Pages ${pagesId} 0 R /Lang (${lang})`);
  const utf16 = Buffer.from("\ufeff" + title, "utf16le").swap16().toString("hex");
  const info = add(`/Title <${utf16}> /Author (Lalabuba) /Creator (lalabuba.com)`);

  const parts = [Buffer.from("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n", "latin1")], at = [];
  let pos = parts[0].length;
  const push = (b) => { b = Buffer.isBuffer(b) ? b : Buffer.from(b, "latin1"); parts.push(b); pos += b.length; };
  for (let i = 1; i < objs.length; i++) {
    at[i] = pos;
    push(`${i} 0 obj\n<< ${objs[i].dict} >>\n`);
    if (objs[i].stream) { push("stream\n"); push(objs[i].stream); push("\nendstream\n"); }
    push("endobj\n");
  }
  const xref = pos;
  push(`xref\n0 ${objs.length}\n0000000000 65535 f \n` + at.slice(1).map((p) => `${String(p).padStart(10, "0")} 00000 n \n`).join("") +
    `trailer\n<< /Size ${objs.length} /Root ${root} 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return Buffer.concat(parts);
}

// Built once per language and picture set, then served from disk.
const running = new Map();
async function cachedPdf(cacheDir, name, files, lang, title) {
  const file = path.join(cacheDir, `${name}.pdf`);
  try { return fs.readFileSync(file); } catch { /* not built yet */ }
  if (!running.has(file)) {
    running.set(file, buildPdf(files, lang, title).then((buf) => {
      try {
        fs.mkdirSync(cacheDir, { recursive: true });
        fs.writeFileSync(`${file}.tmp`, buf); fs.renameSync(`${file}.tmp`, file);
      } catch (err) { console.warn("[parent-pack] PDF not cached:", err.message); }
      return buf;
    }).finally(() => running.delete(file)));
  }
  return running.get(file);
}

module.exports = { buildPdf, cachedPdf };
