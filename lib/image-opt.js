"use strict";
// Smaller copies of heavy library pictures for the search-facing picture URLs
// (/img/p/…, image SEO 2026-12-24). 232 stored PNGs were > 300 KB (up to 2.1 MB) for
// plain line art. A 32-level grey palette gives the same grey values pixel for pixel at
// ~25-30 % of the size. Print, save, the canvas, the app and the API keep the original.
//
// Never blocks a request: the first request for a heavy file gets the original and
// queues the smaller copy (one at a time, so a crawler burst can't load the CPU);
// scripts/optimize-library-images.js fills them all in one go after a deploy.
const fs = require("fs");
const path = require("path");

const G_DIR = path.join(__dirname, "..", "data", "images", "g");
const OPT_DIR = path.join(__dirname, "..", "data", "images", "opt");
const MIN_BYTES = 150_000; // below this a smaller copy gains nothing a visitor would notice
const NAME = /^[A-Za-z0-9_-][A-Za-z0-9_.-]*\.png$/i;

const skip = new Set();  // files that don't get smaller (or failed) this run
const queued = new Set();
let chain = Promise.resolve();

/** Writes the smaller copy of library file `name`. → "made" | "kept" (no gain) | "small" | "exists". */
async function optimize(name, { from = G_DIR, to = OPT_DIR } = {}) {
  if (!NAME.test(name)) return "small";
  const out = path.join(to, name);
  if (fs.existsSync(out)) return "exists";
  const src = await fs.promises.readFile(path.join(from, name));
  if (src.length < MIN_BYTES) return "small";
  const buf = await require("sharp")(src).flatten({ background: "#ffffff" }).greyscale()
    .png({ palette: true, colours: 32, dither: 0, compressionLevel: 9, effort: 7 }).toBuffer();
  if (buf.length > src.length * 0.8) return "kept";
  await fs.promises.mkdir(to, { recursive: true });
  const tmp = `${out}.${process.pid}.tmp`;
  await fs.promises.writeFile(tmp, buf);
  await fs.promises.rename(tmp, out); // readers never see half a file
  return "made";
}

/** Absolute path to serve for library file `name`: the smaller copy when there is one. */
function servePath(name) {
  const original = path.join(G_DIR, name);
  if (!NAME.test(name) || skip.has(name)) return original;
  const small = path.join(OPT_DIR, name);
  if (fs.existsSync(small)) return small;
  if (!queued.has(name)) {
    queued.add(name);
    chain = chain.then(() => optimize(name))
      .then((r) => { if (r === "kept" || r === "small") skip.add(name); })
      .catch((e) => { skip.add(name); console.warn("[image-opt]", name, e.message); })
      .finally(() => queued.delete(name));
  }
  return original;
}

module.exports = { optimize, servePath, G_DIR, OPT_DIR, MIN_BYTES };
