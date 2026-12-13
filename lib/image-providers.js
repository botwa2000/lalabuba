"use strict";

const { URL }  = require("url");
const zlib     = require("zlib");
const { getDrawingConfigSync } = require("./drawing-config");
const dc = () => getDrawingConfigSync();

// ─── Art-mode prompt builders ──────────────────────────────────────────────
// "structured" (Classic) — uniform lines, sealed regions, color-by-number.
// "artistic" (Sketch)    — expressive pen-and-ink, varied weights, texture OK.

// Forced framing on every picture, whatever the subject says. Moderation decides
// whether a subject may be drawn; this steers how the model draws it. It must stay at
// the FRONT: these prompts run to about 190 words and the model does not read that
// far. At the end, 9 of 15 test pictures came out byte-identical with and without it.
// Longer "children's book illustration" wording passed fewer pictures (13/15 vs 15/15)
// and added circular frames, so keep this exact wording unless a re-test beats it.
const CHILD_SAFE_FRAMING = "wholesome, child-friendly, any people fully clothed";

function buildPrompt(subject, difficulty = "medium", size = "medium", artStyle = "structured") {
  const prompt = artStyle === "artistic"
    ? buildArtisticPrompt(subject, difficulty, size)
    : buildStructuredPrompt(subject, difficulty, size);
  return `${CHILD_SAFE_FRAMING}, ${prompt}`;
}

// Pollinations uses model=flux (FLUX.1-schnell) — the free tier that reliably
// generates true coloring-page line art: pure black outlines on white, fully
// sealed regions, no shading or photorealism. FLUX follows long keyword-style
// prompts well; SDXL/Sana produce 3D renders that the segmentation can't fill.
// negative_prompt is NOT passed — FLUX.1-schnell ignores it; the positive prompt
// keyword list is sufficient for clean coloring-page output.
// NOTE: flux-dev (28 steps) was tried but consistently produced shaded/artistic
// output that failed quality checks or produced sparse Sobel output.

const COLORING_NEGATIVE_PROMPT =
  "shading, shadows, gradients, colors, colorful, photorealistic, realistic, dark, grey, " +
  "sketch, crosshatch, watercolor, painting, 3d render, texture, noise, dirty, grungy, " +
  "pencil marks, ink wash, tonal values, halftone, " +
  "dark background, black background, filled areas, solid fills, dark fill, black fill, " +
  "anime, manga, tattoo art, comic book fills, ink wash, spot blacks, " +
  "dark illustration, black and gray, monochromatic dark, " +
  "circular frame, circular border, medallion, decorative border, ornamental frame, " +
  "circle composition, badge, emblem, seal, coin design, round frame, oval frame, " +
  "nudity, nsfw, underwear, cleavage, suggestive pose, blood, gore, injury";

function buildStructuredPrompt(subject, difficulty, size) {
  const base = [
    // Composition — full subject must be visible in frame, no circular borders.
    "full body view",
    "entire subject visible from head to toe",
    "complete figure centered in frame",
    "whole subject fits within the image",
    "open white background",
    "no circular frame",
    "no decorative border",
    // Closure — every shape must be fully sealed so fills can't leak.
    "every outline is a fully closed loop",
    "all lines connect with no gaps or breaks",
    "every shape completely enclosed by unbroken black outlines",
    "no open line ends",
    // Line quality — crisp hard edges so BFS fill stays inside boundaries.
    "crisp sharp hard-edged outlines",
    "no antialiasing on lines",
    "no blurry edges",
    "clean uniform line weight",
    // Monochrome — must be pure uncolored line art.
    "black and white line art only",
    "pure black ink outlines on pure white paper",
    "monochrome",
    "completely uncolored",
    "leave every region blank white to be colored in later",
    "flat white interior",
    "pure solid white fills",
    "white background",
    "no color",
    "no colored fills",
    "no gradients",
    "no shading",
    "no shadows",
    "no stippling",
    "no dots",
    "no dashed lines",
    "no crosshatching",
    "no texture",
    "no realism",
    "no text",
    "no watermark",
  ];

  const sizeHints = {
    small: ["single centered subject", "sparse simple layout"],
    large: ["wide scene filling the full canvas", "include background elements"],
    xxl:   ["panoramic wide scene filling the entire canvas", "rich background detail throughout"],
  };
  const extra = sizeHints[size] || [];

  if (difficulty === "easy") {
    return [
      `coloring book page of ${subject}`,
      "toddler coloring book style",
      "only 3 to 4 very large simple bold shapes",
      "extremely thick black outlines",
      ...base,
      "absolutely no interior lines or details whatsoever",
      "maximum simplicity",
      "clean toddler coloring page",
      ...extra,
    ].join(", ");
  }

  if (difficulty === "hard") {
    return [
      `detailed coloring book page of ${subject}`,
      "children's detailed coloring book style",
      "bold continuous black outlines",
      ...base,
      "15 to 30 clearly enclosed regions",
      "decorative interior lines that form fully closed sub-regions",
      "no hatching or crosshatching",
      "professional detailed coloring book illustration",
      ...extra,
    ].join(", ");
  }

  if (difficulty === "extreme") {
    return [
      `ultra-detailed adult coloring book page of ${subject}`,
      "intricate mandala-inspired style with complex ornamental cell borders",
      "bold continuous black outline-only lines",
      ...base,
      "every interior line forms a fully closed loop",
      "no filled black areas anywhere in the image",
      "all interiors remain white with only black boundary lines",
      "dozens of tiny white-filled enclosed cells covering every region",
      "dense geometric and floral border patterns creating many fillable white areas",
      "maximum intricacy throughout the entire image",
      "expert adult coloring book for skilled colorers",
      ...extra,
    ].join(", ");
  }

  // medium (default)
  return [
    `coloring book page of ${subject}`,
    "simple cartoon illustration style",
    "thick bold continuous black outlines",
    ...base,
    "6 to 10 clearly enclosed regions",
    "bold structural divider lines separating body parts limbs and features into distinct enclosed areas",
    "no hatching no crosshatching no stippling no texture lines",
    "clean professional coloring book illustration",
    ...extra,
  ].join(", ");
}

function buildArtisticPrompt(subject, difficulty, size) {
  // Artistic / Sketch mode: expressive pen-and-ink feel.
  // Lines may vary in weight; crosshatching and texture are allowed.
  // Still monochrome — no color fills. Intended for freehand brush/pencil coloring.
  const base = [
    "black and white illustration",
    "pen and ink drawing style",
    "monochrome",
    "no color",
    "no watermark",
    "no text",
    "white background",
  ];

  const sizeHints = {
    small: ["single centered subject"],
    large: ["wide scene with detailed background"],
    xxl:   ["panoramic detailed scene"],
  };
  const extra = sizeHints[size] || [];

  if (difficulty === "easy") {
    return [
      `simple pen sketch of ${subject}`,
      "bold expressive outlines",
      "minimal detail",
      "clean hand-drawn illustration",
      ...base,
      ...extra,
    ].join(", ");
  }

  if (difficulty === "hard") {
    return [
      `detailed pen and ink illustration of ${subject}`,
      "varied line weights from fine to bold",
      "expressive crosshatching for texture and depth",
      "artistic hand-drawn style",
      ...base,
      ...extra,
    ].join(", ");
  }

  if (difficulty === "extreme") {
    return [
      `highly detailed fine art pen illustration of ${subject}`,
      "intricate stippling and crosshatching throughout",
      "master-level pen-and-ink technique",
      "rich texture variation",
      "complex layered line work",
      ...base,
      ...extra,
    ].join(", ");
  }

  // medium (default)
  return [
    `artistic pen and ink drawing of ${subject}`,
    "hand-drawn expressive style",
    "medium detail with varied line weights",
    "some crosshatching and texture for depth",
    ...base,
    ...extra,
  ].join(", ");
}

// ─── PNG pixel brightness analysis ───────────────────────────────────────────
// Returns fraction of "white-ish" pixels in [0, 1], or NaN on parse error.
// A proper coloring page (mostly white, black outlines) is typically ≥ 0.60 (60%+).
// Photorealistic or shaded images are typically < 0.45.
// Only handles 8-bit PNG (the format Pollinations/Novita return). No extra deps —
// uses the built-in zlib module to decompress IDAT chunks.
function pngBrightness(buf) {
  // Validate PNG signature
  if (buf.length < 8 ||
      buf[0] !== 0x89 || buf[1] !== 0x50 || buf[2] !== 0x4E || buf[3] !== 0x47) {
    return NaN;
  }

  let off = 8;
  let width = 0, height = 0, bitDepth = 0, colorType = -1;
  const idatList = [];

  while (off + 12 <= buf.length) {
    const len  = buf.readUInt32BE(off);
    const type = buf.toString("ascii", off + 4, off + 8);
    const data = buf.slice(off + 8, off + 8 + len);
    off += 12 + len; // 4(len) + 4(type) + data + 4(CRC)

    if (type === "IHDR") {
      if (len < 13) return NaN;
      width     = data.readUInt32BE(0);
      height    = data.readUInt32BE(4);
      bitDepth  = data[8];
      colorType = data[9];
    } else if (type === "IDAT") {
      idatList.push(data);
    } else if (type === "IEND") {
      break;
    }
  }

  // Only handle 8-bit non-indexed colour types: 0=gray, 2=RGB, 4=gray+A, 6=RGBA
  if (!width || !height || colorType === -1) return NaN;
  if (bitDepth !== 8 || colorType === 3) return NaN;
  // Skip huge images to avoid memory pressure
  if (width * height > 2048 * 2048) return NaN;

  const bpp = [1, 0, 3, 0, 2, 0, 4][colorType]; // bytes per pixel

  let raw;
  try { raw = zlib.inflateSync(Buffer.concat(idatList)); } catch { return NaN; }

  const stride = 1 + bpp * width; // 1 filter byte + pixel bytes per row
  if (raw.length < stride * height) return NaN;

  // Paeth predictor (PNG spec)
  function paeth(a, b, c) {
    const p = a + b - c;
    const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
    return (pa <= pb && pa <= pc) ? a : (pb <= pc) ? b : c;
  }

  const BRIGHT = 220; // pixel value ≥220/255 on all channels → "white-ish"
  let brightPixels = 0;

  const prevRow = Buffer.alloc(bpp * width, 0); // row above (zeros for row 0)
  const curRow  = Buffer.alloc(bpp * width, 0);

  for (let y = 0; y < height; y++) {
    const filter = raw[y * stride];

    for (let i = 0; i < bpp * width; i++) {
      const x = raw[y * stride + 1 + i]; // raw/filtered byte
      const a = (i >= bpp)    ? curRow[i - bpp]  : 0; // left (already reconstructed)
      const b = prevRow[i];                              // above
      const c = (i >= bpp)    ? prevRow[i - bpp] : 0; // above-left
      switch (filter) {
        case 0: curRow[i] = x; break;
        case 1: curRow[i] = (x + a) & 0xFF; break;          // Sub
        case 2: curRow[i] = (x + b) & 0xFF; break;          // Up
        case 3: curRow[i] = (x + ((a + b) >> 1)) & 0xFF; break; // Average
        case 4: curRow[i] = (x + paeth(a, b, c)) & 0xFF; break; // Paeth
        default: curRow[i] = x;
      }
    }

    // Count white-ish pixels in this row
    for (let x = 0; x < width; x++) {
      const base = x * bpp;
      // grayscale (types 0,4) → single channel; RGB/RGBA → min of R,G,B
      const luma = (colorType === 0 || colorType === 4)
        ? curRow[base]
        : Math.min(curRow[base], curRow[base + 1], curRow[base + 2]);
      if (luma >= BRIGHT) brightPixels++;
    }

    curRow.copy(prevRow);
  }

  return brightPixels / (width * height);
}

// ─── Image validation ─────────────────────────────────────────────────────────
// Check magic bytes so we never pass HTML/JSON bytes back to the client as an image.
// Returns true only if the buffer looks like a real image.
function isValidImageBuffer(buffer) {
  if (!buffer || buffer.length < 4) return false;
  // JPEG: FF D8 FF
  if (buffer[0] === 0xFF && buffer[1] === 0xD8 && buffer[2] === 0xFF) return true;
  // PNG: 89 50 4E 47
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4E && buffer[3] === 0x47) return true;
  // GIF: 47 49 46 38 ("GIF8")
  if (buffer[0] === 0x47 && buffer[1] === 0x49 && buffer[2] === 0x46 && buffer[3] === 0x38) return true;
  // WebP: RIFF....WEBP (bytes 0–3 = "RIFF", bytes 8–11 = "WEBP")
  if (buffer.length >= 12 &&
      buffer[0] === 0x52 && buffer[1] === 0x49 && buffer[2] === 0x46 && buffer[3] === 0x46 &&
      buffer[8] === 0x57 && buffer[9] === 0x45 && buffer[10] === 0x42 && buffer[11] === 0x50) return true;
  return false;
}

// ─── Coloring-page quality check ─────────────────────────────────────────────
// A proper coloring page is mostly white (blank fill areas) with black outlines.
//
// Quality signals:
//  PNG  → pixel brightness analysis (fraction of pixels ≥ 220/255 on all channels).
//         Coloring pages ≥ 60% white; dark/photorealistic images < 50%.
//         Falls back to file-size check (> 200 KB → likely dark) if parse fails.
//  JPEG → file-size proxy (provider-observed thresholds):
//         Good coloring page at 1024×1024:  15–70 KB
//         Dark/shaded/engraving image:      80 KB+ (dog 121 KB, cat 94 KB confirmed bad)
//         Threshold: 80 KB — catches confirmed bad images; allows clean sparse pages.
//
// Returns { ok, reason, kb } — never throws.
function checkColoringPageQuality(buffer, contentType) {
  if (!buffer) return { ok: false, reason: "empty buffer" };
  const kb = Math.round(buffer.length / 1024);
  const isPng  = contentType.includes("png")  || (buffer[0] === 0x89 && buffer[1] === 0x50);
  const isJpeg = contentType.includes("jpeg") || contentType.includes("jpg") ||
                 (buffer[0] === 0xFF && buffer[1] === 0xD8);

  if (isPng) {
    const brightness = pngBrightness(buffer);
    if (!isNaN(brightness)) {
      const MIN_WHITE = 0.60;
      if (brightness < MIN_WHITE) {
        return {
          ok: false,
          reason: `PNG too dark (${Math.round(brightness * 100)}% white < ${MIN_WHITE * 100}% — likely shaded/photorealistic)`,
          kb,
        };
      }
      return { ok: true, reason: `PNG brightness OK (${Math.round(brightness * 100)}% white, ${kb} KB)`, kb };
    }
    // Parse failed — fall back to size
    const PNG_KB = 200;
    if (kb > PNG_KB) return { ok: false, reason: `PNG too large (${kb} KB > ${PNG_KB} KB — likely dark/shaded)`, kb };
    return { ok: true, reason: `PNG size OK fallback (${kb} KB)`, kb };
  }

  if (isJpeg) {
    // Calibrated from production: dark dithered/photorealistic images arrive at 80-200 KB;
    // good coloring pages at 1024×1024 arrive at 15-70 KB.
    const JPEG_KB = 80;
    if (kb > JPEG_KB) {
      return { ok: false, reason: `JPEG too large (${kb} KB > ${JPEG_KB} KB — likely dark/shaded)`, kb };
    }
    return { ok: true, reason: `JPEG size OK (${kb} KB)`, kb };
  }

  return { ok: true, reason: `unknown format — size check skipped (${kb} KB)`, kb };
}

// ─── Coloring-book post-processor ─────────────────────────────────────────────
// Converts ANY image (PNG or JPEG) to clean black-outlines-on-white line art via
// Sobel edge detection. Called on every generated image — guarantees coloring-
// book style output regardless of what the model produces.
// PNG path: pure Node.js (zlib). JPEG path: sharp (production dep).

// Lazy-load sharp so the server still starts if the binary is missing.
let _sharpModule = null;
function _tryGetSharp() {
  if (_sharpModule !== null) return _sharpModule;
  try { _sharpModule = require("sharp"); } catch { _sharpModule = undefined; }
  return _sharpModule;
}

function _crc32Table() {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c;
  }
  return t;
}
const _CRC32T = _crc32Table();

function _crc32(buf, start, end) {
  let crc = 0xFFFFFFFF;
  for (let i = start; i < end; i++) crc = _CRC32T[(crc ^ buf[i]) & 0xFF] ^ (crc >>> 8);
  return (crc ^ 0xFFFFFFFF) >>> 0;
}

function _pngChunk(type, data) {
  const tb = Buffer.from(type, "ascii");
  const lb = Buffer.alloc(4); lb.writeUInt32BE(data.length);
  const cb = Buffer.alloc(4);
  const crcData = Buffer.concat([tb, data]);
  cb.writeUInt32BE(_crc32(crcData, 0, crcData.length));
  return Buffer.concat([lb, tb, data, cb]);
}

function _encodePngGray(pixels, w, h) {
  const raw = Buffer.alloc((w + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[(w + 1) * y] = 0; // filter=None
    pixels.copy(raw, (w + 1) * y + 1, y * w, y * w + w);
  }
  const comp = zlib.deflateSync(raw, { level: 6 });
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 0; // 8-bit grayscale
  const sig = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);
  return Buffer.concat([sig, _pngChunk("IHDR", ihdr), _pngChunk("IDAT", comp), _pngChunk("IEND", Buffer.alloc(0))]);
}

// Core edge-detection algorithm — takes raw grayscale pixels, returns coloring-book PNG.
function _edgeArtFromGray(gray, w, h) {
  if (!gray || gray.length < w * h) return null;

  // Double-pass Gaussian 7×7 blur (σ≈2, applied twice → effective σ≈2.83).
  // Double-pass suppresses photorealistic AI texture/shading noise far more
  // aggressively than a single pass, so only dominant structural edges survive
  // into the Sobel stage. This function is only called on dark/shaded images
  // that failed the quality check, so heavy blur is correct.
  // kernel σ≈2.0, weights summing to 1003
  const K7 = [
    1, 2,  4,  5,  4,  2, 1,
    2, 5,  9, 12,  9,  5, 2,
    4, 9, 16, 21, 16,  9, 4,
    5,12, 21, 28, 21, 12, 5,
    4, 9, 16, 21, 16,  9, 4,
    2, 5,  9, 12,  9,  5, 2,
    1, 2,  4,  5,  4,  2, 1,
  ];
  const K7SUM = 1003;
  function _applyK7(src, w, h) {
    const dst = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let sum = 0;
        for (let ky = -3; ky <= 3; ky++) for (let kx = -3; kx <= 3; kx++) {
          const ny = Math.max(0, Math.min(h - 1, y + ky));
          const nx = Math.max(0, Math.min(w - 1, x + kx));
          sum += src[ny * w + nx] * K7[(ky + 3) * 7 + (kx + 3)];
        }
        dst[y * w + x] = Math.round(sum / K7SUM);
      }
    }
    return dst;
  }
  const blurred = _applyK7(_applyK7(gray, w, h), w, h);

  // Sobel edge magnitude
  const SX = [-1, 0, 1, -2, 0, 2, -1, 0, 1];
  const SY = [-1, -2, -1, 0, 0, 0, 1, 2, 1];
  const magnitudes = new Float32Array(w * h);
  let maxMag = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      let gx = 0, gy = 0;
      for (let ky = -1; ky <= 1; ky++) for (let kx = -1; kx <= 1; kx++) {
        const v = blurred[(y + ky) * w + (x + kx)];
        const idx = (ky + 1) * 3 + (kx + 1);
        gx += v * SX[idx]; gy += v * SY[idx];
      }
      const m = Math.sqrt(gx * gx + gy * gy);
      magnitudes[y * w + x] = m;
      if (m > maxMag) maxMag = m;
    }
  }

  // Adaptive threshold: 50% of peak gradient — captures only dominant structural
  // edges (body outline, major limbs, props). Double-pass blur already removed
  // texture/shading noise, so 50% is safe and produces clean connected outlines.
  // 40% was too low after single-pass blur: it still captured shading gradients
  // and produced 50+ disconnected fragments that could not form closed regions.
  const THRESH = maxMag * 0.50;
  const edge = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) if (magnitudes[i] >= THRESH) edge[i] = 1;

  // Dilate by 2 pixels (5×5 neighbourhood):
  // 1. Bold kid-friendly lines easy to see and color within.
  // 2. Gap-closing: bridges outline gaps up to 4px so BFS region detection
  //    finds enclosed areas. 5×5 gives clean closed regions on typical subjects.
  const dilated = new Uint8Array(w * h); // 1 = black edge pixel
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (edge[y * w + x]) {
        for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
          const ny = y + dy, nx = x + dx;
          if (ny >= 0 && ny < h && nx >= 0 && nx < w) dilated[ny * w + nx] = 1;
        }
      }
    }
  }

  // Connectivity filter: remove isolated noise blobs too small to be a real stroke.
  // MIN_BLOB_PX=150: removes source fragments ≤26px long after 5×5 dilation.
  // Feather dashes / scale marks (3–20px source) → 35–120px after dilation → removed.
  // Real structural lines (30px+) → 170px+ after dilation → kept.
  const MIN_BLOB_PX = 150;
  let survivingBlobCount = 0;
  const survivingSizes = [];
  const visited = new Uint8Array(w * h);
  for (let start = 0; start < w * h; start++) {
    if (!dilated[start] || visited[start]) continue;
    const component = [];
    const stack = [start];
    visited[start] = 1;
    while (stack.length > 0) {
      const px = stack.pop();
      component.push(px);
      const cx = px % w, cy = (px - cx) / w;
      if (cx > 0     && dilated[px - 1] && !visited[px - 1]) { visited[px - 1] = 1; stack.push(px - 1); }
      if (cx < w - 1 && dilated[px + 1] && !visited[px + 1]) { visited[px + 1] = 1; stack.push(px + 1); }
      if (cy > 0     && dilated[px - w] && !visited[px - w]) { visited[px - w] = 1; stack.push(px - w); }
      if (cy < h - 1 && dilated[px + w] && !visited[px + w]) { visited[px + w] = 1; stack.push(px + w); }
    }
    if (component.length < MIN_BLOB_PX) {
      for (const px of component) dilated[px] = 0;
    } else {
      survivingBlobCount++;
      survivingSizes.push(component.length);
    }
  }

  // Dominant-blob check: if one component holds >70% of all surviving black pixels
  // and there are fewer than 3 other meaningful components (≥500px each), the image
  // is a plain silhouette or circular blob with no internal structure — BFS flood-fill
  // cannot find colorable sub-regions inside it. Reject so the waterfall tries a tier
  // that generates an image with actual interior structural lines.
  if (survivingSizes.length >= 1) {
    const totalSurviving = survivingSizes.reduce((a, b) => a + b, 0);
    const maxSize = Math.max(...survivingSizes);
    const dominanceRatio = maxSize / Math.max(1, totalSurviving);
    const otherMeaningful = survivingSizes.filter(s => s >= 500 && s !== maxSize).length;
    if (dominanceRatio > 0.70 && otherMeaningful < 3) {
      console.warn(`[quality] Dominant blob (${(dominanceRatio * 100).toFixed(0)}% of black, ${otherMeaningful} other significant components) — silhouette with no interior structure, rejecting`);
      return null;
    }
  }

  // Fragment check: too many disconnected black components = noisy/fragmented art.
  // Double-pass blur + 50% threshold should produce 5–30 components on typical
  // subjects. Cap at 50 to catch genuinely pathological noise while allowing
  // complex scenes with many body parts, props, and background elements.
  const MAX_LINE_FRAGMENTS = 50;
  if (survivingBlobCount > MAX_LINE_FRAGMENTS) {
    console.warn(`[quality] Too many disconnected line fragments (${survivingBlobCount} > ${MAX_LINE_FRAGMENTS}) — image too noisy/fragmented, rejecting`);
    return null;
  }
  if (survivingBlobCount < 1) {
    console.warn(`[quality] No surviving line components — image has no usable structure, rejecting`);
    return null;
  }
  // Minimum floor: a pure silhouette (outer contour only, no internal lines) produces
  // 1–4 components after dilation. With no internal structural lines, flood-fill finds
  // at most 1 numbered region even if the outline is perfectly closed. Require ≥5 so
  // we only accept images with enough internal detail to form multiple colorable regions.
  const MIN_LINE_FRAGMENTS = 5;
  if (survivingBlobCount < MIN_LINE_FRAGMENTS) {
    console.warn(`[quality] Too few line components (${survivingBlobCount} < ${MIN_LINE_FRAGMENTS}) — image is a simple silhouette with no interior lines, rejecting`);
    return null;
  }
  console.log(`[quality] Fragment count OK: ${survivingBlobCount} connected components`);

  const output = Buffer.alloc(w * h, 255);
  for (let i = 0; i < w * h; i++) if (dilated[i]) output[i] = 0;

  // Erase bottom-right watermark region (bottom 5% rows × right 40% cols).
  // Provider watermarks (Pollinations, Novita, etc.) always appear there.
  const wipeTop = Math.floor(h * 0.95);
  const wipeLeft = Math.floor(w * 0.60);
  for (let y = wipeTop; y < h; y++)
    for (let x = wipeLeft; x < w; x++)
      output[y * w + x] = 255;

  // Content density check: reject nearly-blank line art (provider gave a sparse sketch).
  // Require at least 1.5% black pixels — below that there is not enough outline
  // for a coloring page. 3% was too strict and rejected valid sparse-but-clean images.
  let blackCount = 0;
  for (let i = 0; i < w * h; i++) if (output[i] === 0) blackCount++;
  const density = blackCount / (w * h);
  if (density < 0.015) {
    console.log(`[quality] Sobel output too sparse (${(density * 100).toFixed(2)}% black) — rejecting`);
    return null;
  }
  console.log(`[quality] Sobel content density OK: ${(density * 100).toFixed(2)}% black`);

  try { return _encodePngGray(output, w, h); } catch { return null; }
}

// Decode PNG header and IDAT chunks → raw grayscale pixels. Returns {gray, w, h} or null.
function _decodePngToGray(buf) {
  if (!buf || buf.length < 8 ||
      buf[0] !== 0x89 || buf[1] !== 0x50 || buf[2] !== 0x4E || buf[3] !== 0x47) return null;

  let off = 8, w = 0, h = 0, colorType = -1, bitDepth = 0;
  const idats = [];
  while (off + 12 <= buf.length) {
    const len  = buf.readUInt32BE(off);
    const type = buf.toString("ascii", off + 4, off + 8);
    const data = buf.slice(off + 8, off + 8 + len);
    off += 12 + len;
    if (type === "IHDR") { w = data.readUInt32BE(0); h = data.readUInt32BE(4); bitDepth = data[8]; colorType = data[9]; }
    else if (type === "IDAT") idats.push(data);
    else if (type === "IEND") break;
  }
  if (!w || !h || bitDepth !== 8 || colorType === 3 || w * h > 2048 * 2048) return null;

  const bpp = [1, 0, 3, 0, 2, 0, 4][colorType];
  let raw;
  try { raw = zlib.inflateSync(Buffer.concat(idats)); } catch { return null; }

  const stride = 1 + bpp * w;
  if (raw.length < stride * h) return null;

  function paeth(a, b, c) {
    const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
    return (pa <= pb && pa <= pc) ? a : (pb <= pc) ? b : c;
  }

  const gray  = new Uint8Array(w * h);
  const prevR = new Uint8Array(bpp * w);
  const curR  = new Uint8Array(bpp * w);
  for (let y = 0; y < h; y++) {
    const filt = raw[y * stride];
    for (let i = 0; i < bpp * w; i++) {
      const x = raw[y * stride + 1 + i];
      const a = i >= bpp ? curR[i - bpp] : 0;
      const b = prevR[i];
      const c = i >= bpp ? prevR[i - bpp] : 0;
      switch (filt) {
        case 0: curR[i] = x; break;
        case 1: curR[i] = (x + a) & 0xFF; break;
        case 2: curR[i] = (x + b) & 0xFF; break;
        case 3: curR[i] = (x + ((a + b) >> 1)) & 0xFF; break;
        case 4: curR[i] = (x + paeth(a, b, c)) & 0xFF; break;
        default: curR[i] = x;
      }
    }
    for (let x = 0; x < w; x++) {
      const base = x * bpp;
      gray[y * w + x] = (colorType === 0 || colorType === 4) ? curR[base]
        : Math.round(0.299 * curR[base] + 0.587 * curR[base + 1] + 0.114 * curR[base + 2]);
    }
    prevR.set(curR);
  }
  return { gray, w, h };
}

// async — handles PNG (pure-JS) and JPEG/WebP (via sharp). Returns PNG Buffer or null.
async function convertToLineArt(buf) {
  if (!buf) return null;

  const isPng = buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E && buf[3] === 0x47;

  if (isPng) {
    try {
      const parsed = _decodePngToGray(buf);
      if (!parsed) return null;
      return _edgeArtFromGray(parsed.gray, parsed.w, parsed.h);
    } catch { return null; }
  }

  // Non-PNG (JPEG, WebP) — decode via sharp, then apply same algorithm
  const sharp = _tryGetSharp();
  if (!sharp) {
    console.warn("[post-process] sharp not available — cannot convert non-PNG image");
    return null;
  }
  try {
    const { data, info } = await sharp(buf).grayscale().raw().toBuffer({ resolveWithObject: true });
    return _edgeArtFromGray(data, info.width, info.height);
  } catch (e) {
    console.warn("[post-process] sharp decode failed:", e.message);
    return null;
  }
}

// ─── Quota / busy sentinel ────────────────────────────────────────────────────
// Generators throw new Error('__QUOTA__') when their free tier is exhausted or
// the service is temporarily rate-limited. generateImage() catches this and
// silently moves to the next tier.

function isQuotaOrBusy(err) {
  if (err.message === "__QUOTA__") return true;
  // AbortError = provider timed out → treat as busy so the waterfall continues
  // instead of propagating the error and breaking the entire generation chain.
  if (err.name === "AbortError") return true;
  const msg = (err.message || "").toLowerCase();
  return msg.includes("429") || msg.includes("busy") || msg.includes("quota") ||
         msg.includes("limit") || msg.includes("exceeded") || msg.includes("credit") ||
         msg.includes("payment") || msg.includes("billing") || msg.includes("depleted");
}

// ─── Outbound-fetch safety ───────────────────────────────────────────────────
// Every provider call gets a hard timeout (so a hung upstream can't tie up the
// request) and image bytes are size-capped (so a huge/hostile response can't
// blow up memory). Reads Content-Length when present, and trims an oversized
// body defensively.
// These read from config at call time so runtime DB overrides take effect without restart.
// Env-var overrides are preserved for ops emergencies (same semantics as before).
const _envFetch = Number(process.env.FETCH_TIMEOUT_MS);
const FETCH_TIMEOUT_MS = () => (Number.isFinite(_envFetch) && _envFetch > 0) ? _envFetch : (dc().providers?.fetchTimeoutMs ?? 45_000);
const MAX_IMAGE_BYTES = () => dc().providers?.maxImageBytes ?? (25 * 1024 * 1024);

// AbortSignal.timeout() in Node.js 20 / undici does NOT reliably cancel an
// ongoing response.arrayBuffer() when headers arrive before the timer fires.
// This helper creates an AbortController whose timer stays active across BOTH
// the initial fetch() AND any subsequent body reads (arrayBuffer, json, text)
// on the same connection, so a slow/hanging body is reliably killed.
function abortAfter(ms) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  ctrl.cancel = () => clearTimeout(timer);
  return ctrl;
}

// Pollinations is the FREE tier-1 and the path that "just worked" before the
// Hetzner migration — it needs no token. Measured from the server: a cache HIT
// returns in ~1-2s; a cache MISS (every novel subject) completes in ~45s via
// Pollinations' free generation queue (HTTP 200, not a hard 429). It is NOT
// dead — it is just slow on a cold miss.
//
// A previous attempt to fight "takes forever" capped this timeout to 12s (then
// 6s). That backfired: a 45s cold gen was aborted at the cap and the waterfall
// fell through to PAID Novita — turning a free-but-slow result into a paid one,
// which is NOT what we want (no provider is on a paid plan here). Restored to
// 50s so free cold gens COMPLETE on Pollinations instead of being kicked to
// Novita. The client abort (generate.js) is set above this so the free result
// isn't clipped. Tune via env or DB (providers.pollinationsTimeoutMs) if queue latency changes.
const _envPoll   = Number(process.env.POLLINATIONS_TIMEOUT_MS);
const _envNovita = Number(process.env.NOVITA_TIMEOUT_MS);
// 45s: when one of 3 parallel seeds actually generates (not 429), it can take up to 45s.
// Combined worst case: 45s Pollinations + 2s Cloudflare + 80s Novita = 127s (5s over 120s Flutter budget
// only in the rare case that one Pollinations seed actually generates then fails quality). In the common
// case (all 3 seeds 429 fast, ~5s), Novita gets 115s budget, well within the Flutter limit.
const POLLINATIONS_TIMEOUT_MS = () => (Number.isFinite(_envPoll)   && _envPoll   > 0) ? _envPoll   : (dc().providers?.pollinationsTimeoutMs ?? 45_000);
// 115s: raised from 80s because Novita consistently needs 80-115s; Flutter timeout is now 150s
// so there is budget. Worst case: 45s (Pollinations) + 85s (adaptive cap) + 0s (HF 401) = 130s < 150s.
const NOVITA_TIMEOUT_MS       = () => (Number.isFinite(_envNovita) && _envNovita > 0) ? _envNovita : (dc().providers?.novitaTimeoutMs       ?? 115_000);

async function readImageBytes(res) {
  const maxBytes = MAX_IMAGE_BYTES();
  const len = Number(res.headers.get("content-length"));
  if (Number.isFinite(len) && len > maxBytes) {
    throw new Error(`upstream image too large (${len} bytes)`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > maxBytes) throw new Error(`upstream image too large (${buf.length} bytes)`);
  return buf;
}

// Only fetch image URLs an upstream hands back if they are https and on an
// expected host — prevents an upstream (or a swapped/compromised response) from
// steering a server-side fetch at internal/metadata endpoints (SSRF).
function assertSafeImageUrl(raw, allowedHostSuffixes) {
  let u;
  try { u = new URL(raw); } catch { throw new Error("upstream returned a malformed image URL"); }
  if (u.protocol !== "https:") throw new Error(`refusing non-https image URL (${u.protocol})`);
  const host = u.hostname.toLowerCase();
  if (!allowedHostSuffixes.some((s) => host === s || host.endsWith("." + s))) {
    throw new Error(`refusing image URL on unexpected host (${host})`);
  }
  return u.toString();
}

// ─── Tier 1: Pollinations (free, no key) ─────────────────────────────────────

// Pollinations caches by seed globally across all users and prompts.
// XOR the base seed with a prompt hash so every distinct prompt gets
// its own cache bucket, while the same (seed + prompt) always returns
// the same image (daily-challenge consistency is preserved).
function derivePollinationsSeed(seed, prompt) {
  let h = 2166136261; // FNV-1a 32-bit offset basis
  const len = Math.min(prompt.length, 256);
  for (let i = 0; i < len; i++) {
    h ^= prompt.charCodeAt(i);
    h = Math.imul(h, 16777619);
    h >>>= 0; // keep unsigned 32-bit
  }
  return ((seed ^ h) >>> 0) % 2_000_000_000;
}

function buildPollinationsUrl(prompt, width, height, seed) {
  const url = new URL(`https://image.pollinations.ai/prompt/${encodeURIComponent(prompt)}`);
  url.searchParams.set("width",   String(width));
  url.searchParams.set("height",  String(height));
  url.searchParams.set("nologo",  "true");
  url.searchParams.set("model",    "flux"); // FLUX.1-schnell: reliably generates clean coloring-book line art, pure black on white
  url.searchParams.set("enhance", "true"); // let Pollinations enhance the prompt for better coloring-book style
  url.searchParams.set("safe",    "true");
  url.searchParams.set("nofeed",  "true"); // keep generations off the public Pollinations feed
  url.searchParams.set("seed",    String(derivePollinationsSeed(seed, prompt)));
  url.searchParams.set("referrer","lalabuba");
  return url.toString();
}

async function generateWithPollinations(prompt, width, height, seed) {
  // Wrap everything — fetch, headers check, body read — in one try/catch.
  // Any failure at any stage (network error, non-2xx, Cloudflare challenge, timeout,
  // partial body, bad magic bytes) is treated as "unavailable; try next provider."
  const ctrl = abortAfter(POLLINATIONS_TIMEOUT_MS());
  try {
    const upstream = await fetch(buildPollinationsUrl(prompt, width, height, seed), {
      headers: { Accept: "image/*", "User-Agent": "lalabuba/1.0" },
      signal: ctrl.signal,
    });

    if (!upstream.ok) throw new Error(`HTTP ${upstream.status}`);

    const contentType = upstream.headers.get("content-type") || "";
    if (!contentType.startsWith("image/")) throw new Error(`non-image content-type: ${contentType}`);

    const buffer = Buffer.from(await upstream.arrayBuffer());
    if (!isValidImageBuffer(buffer)) throw new Error("magic bytes invalid");

    return { contentType, buffer };
  } catch (err) {
    console.warn("Pollinations unavailable:", err.message);
    throw new Error("__QUOTA__");
  } finally {
    ctrl.cancel();
  }
}

// ─── Tier 2: Together AI (free tier ~10 000 imgs/month) ───────────────────────

async function generateWithTogetherAI(prompt, width, height, seed, apiKey) {
  const ctrl = abortAfter(FETCH_TIMEOUT_MS());
  try {
    const res = await fetch("https://api.together.xyz/v1/images/generations", {
      method: "POST",
      signal: ctrl.signal,
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "black-forest-labs/FLUX.1-schnell-Free",
        prompt, width, height, steps: 4, seed, n: 1,
        response_format: "b64_json",
      }),
    });
    if (!res.ok) {
      console.warn(`Together AI ${res.status} — skipping tier`);
      throw new Error("__QUOTA__");
    }
    const json = await res.json();
    let b64 = json.data?.[0]?.b64_json;
    if (!b64) throw new Error("Together AI returned no image data");
    const comma = b64.indexOf(",");
    if (comma !== -1) b64 = b64.slice(comma + 1);
    const buf = Buffer.from(b64, "base64");
    if (!isValidImageBuffer(buf)) throw new Error("__QUOTA__");
    return { contentType: "image/png", buffer: buf };
  } finally {
    ctrl.cancel();
  }
}

// ─── Tier 1: DeepInfra (paid, FLUX.1-schnell, $0.0005/step at 1024²) ─────────
// Chosen 2026-10-18 after a bake-off of 6 DeepInfra models on 8 Lalabuba prompts
// through this file's quality gate + visual review: schnell at 4 steps gave the
// crispest closed outlines at ~0.5-0.9s and $0.002/image; 1 step had doubled,
// fuzzy outlines; FLUX.2 klein / P-Image / SDXL-turbo drew wrong or shaded art.
// Native inference endpoint (not the OpenAI-compatible one) so steps + seed are
// honoured. Response: { images: ["data:image/png;base64,..."] }.
const DEEPINFRA_TIMEOUT_MS = () => dc().providers?.deepinfraTimeoutMs ?? 20_000;

async function generateWithDeepInfra(prompt, width, height, seed, apiKey) {
  const model = dc().providers?.models?.deepinfra ?? "black-forest-labs/FLUX-1-schnell";
  const steps = dc().providers?.steps?.deepinfra ?? 4;
  const budget = require("./deepinfra-budget");
  if (budget.inBulk()) {
    try { apiKey = await budget.key(model); } catch (e) { console.warn(e.message); throw new Error("__QUOTA__"); }
  }
  const ctrl = abortAfter(DEEPINFRA_TIMEOUT_MS());
  try {
    const res = await fetch(`https://api.deepinfra.com/v1/inference/${model}`, {
      method: "POST",
      signal: ctrl.signal,
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ prompt, width, height, num_inference_steps: steps, seed }),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      console.warn(`DeepInfra ${res.status} — skipping tier: ${detail.slice(0, 120)}`);
      budget.noteHttpStatus(res.status);
      throw new Error("__QUOTA__");
    }
    const json = await res.json();
    let b64 = json.images?.[0];
    if (typeof b64 !== "string") throw new Error("__QUOTA__");
    const comma = b64.indexOf(",");
    if (comma !== -1) b64 = b64.slice(comma + 1);
    const buf = Buffer.from(b64, "base64");
    if (buf.length > MAX_IMAGE_BYTES()) throw new Error(`upstream image too large (${buf.length} bytes)`);
    if (!isValidImageBuffer(buf)) throw new Error("__QUOTA__");
    return { contentType: buf[0] === 0xFF ? "image/jpeg" : "image/png", buffer: buf };
  } catch (err) {
    if (err.message !== "__QUOTA__") console.warn(`DeepInfra unavailable: ${err.name}: ${err.message.slice(0, 120)}`);
    throw new Error("__QUOTA__");
  } finally {
    ctrl.cancel();
  }
}

// ─── Tier 3: Cloudflare Workers AI (~35–40 free imgs/day, cheap overage) ──────

// Cloudflare error codes (measured on prod 2026-10-17):
//   8007 "Input prompt contains NSFW content" — a STOCHASTIC false positive on
//        harmless kids' prompts (the identical "fox at school" prompt passed
//        twice, then 400'd). Retrying the same call usually succeeds in ~2s,
//        whereas falling to Novita can stall ~115s and time the child out.
//   4006 daily free allocation (10,000 neurons) used up — nothing will succeed
//        until 00:00 UTC, so the tier is skipped until then instead of paying
//        a round trip on every request.
const CF_NSFW_FALSE_POSITIVE = 8007;
const CF_DAILY_ALLOCATION = 4006;
let cfExhaustedUntil = 0;

function nextUtcMidnight(now = Date.now()) {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1);
}

async function generateWithCloudflare(prompt, width, height, seed, accountId, apiToken) {
  const url = `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/@cf/black-forest-labs/flux-1-schnell`;
  const ctrl = abortAfter(FETCH_TIMEOUT_MS());
  try {
    const res = await fetch(url, {
      method: "POST",
      signal: ctrl.signal,
      headers: {
        Authorization: `Bearer ${apiToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ prompt, steps: dc().providers?.steps?.cloudflare ?? 8 }),
    });
    if (!res.ok) {
      let code = null, message = "";
      try {
        const body = await res.json();
        code = body?.errors?.[0]?.code ?? null;
        message = String(body?.errors?.[0]?.message || "").replace(/\s*\([0-9a-f-]{36}\)\s*$/, "");
      } catch { /* non-JSON error body */ }
      const err = new Error("__QUOTA__");
      err.cfCode = code ?? res.status;
      err.retryable = code === CF_NSFW_FALSE_POSITIVE || res.status >= 500;
      if (code === CF_DAILY_ALLOCATION) cfExhaustedUntil = nextUtcMidnight();
      console.warn(`Cloudflare AI ${res.status} code=${code ?? "-"} ${message.slice(0, 120)}`);
      throw err;
    }
    // CF Workers AI returns JSON: {result:{image:"<base64-png>"}}
    const json = await res.json();
    const b64 = json?.result?.image;
    if (!b64) {
      console.warn("Cloudflare AI: no image in response:", JSON.stringify(json).slice(0, 120));
      throw new Error("__QUOTA__");
    }
    const cfBuf = Buffer.from(b64, "base64");
    if (!isValidImageBuffer(cfBuf)) throw new Error("__QUOTA__");
    return { contentType: "image/png", buffer: cfBuf };
  } finally {
    ctrl.cancel();
  }
}

// ─── Tier 4: Novita.ai (paid, ~$0.001–$0.003 per image) ──────────────────────

// Daily spend backstop for the only PAID tier. Free tiers (Pollinations,
// Together, Cloudflare) are tried first, so Novita is reached only when those
// are exhausted — but we still cap how many paid images a single warm instance
// will buy per day so a sustained outage of the free tiers can't run up an
// unbounded bill. Best-effort (per-instance; not shared across cold starts),
// override with NOVITA_DAILY_CAP. Set to 0 to disable the paid tier entirely.
const _envNovitaCap = Number(process.env.NOVITA_DAILY_CAP);
let _novitaDay = "";
let _novitaCount = 0;

function _novitaDailyCap() {
  if (Number.isFinite(_envNovitaCap) && _envNovitaCap >= 0) return _envNovitaCap;
  return dc().providers?.novitaDailyCap ?? 300;
}

function novitaCapReached() {
  const cap = _novitaDailyCap();
  const today = new Date().toISOString().slice(0, 10);
  if (today !== _novitaDay) { _novitaDay = today; _novitaCount = 0; }
  return _novitaCount >= cap;
}

// Circuit breaker (half-open). Novita normally answers in ~20-30s; when it is
// genuinely down it hangs to the full adaptive timeout, which would push total
// generation past the Flutter client's deadline. After NOVITA_BREAKER_THRESHOLD
// consecutive failures the circuit OPENS: requests skip Novita instantly
// (no time burned, not counted as a failure). Once every
// NOVITA_BREAKER_COOLDOWN_MS a single request is let through as a HALF-OPEN
// trial with the FULL timeout — so a healthy Novita can actually answer and
// close the circuit; concurrent requests keep skipping while the trial runs.
//
// History: the 2026-09-19 version instead gave every request in the open state
// a 10s "probe". Novita's normal latency (~24s, measured 2026-10-09) is longer
// than that probe, so no probe could ever succeed: the circuit stayed open
// forever (15+ consecutive "failures" on prod) and the paid tier was silently
// disabled even though the key and service were fine.
const _envBreakerThreshold = Number(process.env.NOVITA_BREAKER_THRESHOLD);
const _envBreakerCooldownMs = Number(process.env.NOVITA_BREAKER_COOLDOWN_MS);
const NOVITA_BREAKER_THRESHOLD = (Number.isFinite(_envBreakerThreshold) && _envBreakerThreshold > 0) ? _envBreakerThreshold : 2;
const NOVITA_BREAKER_COOLDOWN_MS = (Number.isFinite(_envBreakerCooldownMs) && _envBreakerCooldownMs >= 0) ? _envBreakerCooldownMs : 60_000;
let _novitaConsecutiveFailures = 0;
let _novitaLastFailureAt = 0;   // when the most recent Novita failure ENDED (cooldown starts here)
let _novitaTrialInFlight = false;

function novitaCircuitOpen() {
  return _novitaConsecutiveFailures >= NOVITA_BREAKER_THRESHOLD;
}

async function generateWithNovita(prompt, width, height, seed, apiKey, timeoutMs) {
  // Daily-cap refusals are an intentional spend guard, not evidence Novita
  // itself is unhealthy — check it here, outside the breaker's try/catch, so
  // hitting the cap doesn't get counted as a "failure" toward opening the circuit.
  if (novitaCapReached()) {
    console.warn(`Novita daily cap (${_novitaDailyCap()}) reached — refusing paid generation`);
    throw new Error("__QUOTA__");
  }

  const isTrial = novitaCircuitOpen();
  if (isTrial) {
    const sinceLast = Date.now() - _novitaLastFailureAt;
    if (_novitaTrialInFlight || sinceLast < NOVITA_BREAKER_COOLDOWN_MS) {
      console.warn(`[providers] Novita circuit OPEN (${_novitaConsecutiveFailures} consecutive failures) — skipping (${_novitaTrialInFlight ? "trial in flight" : `next trial in ${Math.ceil((NOVITA_BREAKER_COOLDOWN_MS - sinceLast) / 1000)}s`})`);
      throw new Error("__QUOTA__");
    }
    _novitaTrialInFlight = true;
    console.warn(`[providers] Novita circuit HALF-OPEN (${_novitaConsecutiveFailures} consecutive failures) — trial request with the full ${Math.round(timeoutMs / 1000)}s timeout`);
  }
  // Hedged request: Novita's shared flux-1-schnell capacity gives highly
  // variable, independent latencies (measured on prod 2026-10-09: 41s, 119s,
  // 120s→429 "failed to schedule worker"). Firing providers.novitaHedge calls in
  // parallel (different seeds) and taking the first success cuts that tail;
  // the losers are aborted. Cost ~$0.003/image, so the hedge is negligible.
  const hedge = Math.max(1, dc().providers?.novitaHedge ?? 2);
  _novitaCount += hedge;
  const parent = new AbortController();
  try {
    const out = await Promise.any(Array.from({ length: hedge }, (_, i) =>
      _generateWithNovitaInner(prompt, width, height, (seed + i) % 2_147_483_647, apiKey, timeoutMs, parent.signal)
    )).catch(agg => { throw (agg.errors && agg.errors[0]) || agg; });
    parent.abort(); // cancel the slower hedged calls
    if (isTrial) console.log("[providers] Novita trial succeeded — circuit CLOSED");
    _novitaConsecutiveFailures = 0;
    return out;
  } catch (err) {
    _novitaConsecutiveFailures++;
    _novitaLastFailureAt = Date.now();
    throw err;
  } finally {
    if (isTrial) _novitaTrialInFlight = false;
  }
}

async function _generateWithNovitaInner(prompt, width, height, seed, apiKey, timeoutMs, parentSignal) {
  const ms = timeoutMs ?? NOVITA_TIMEOUT_MS();
  if (parentSignal?.aborted) throw new Error("__QUOTA__");
  // Step 1: request generation — returns a signed image URL.
  let imageUrl;
  const ctrl1 = abortAfter(ms);
  const onParentAbort = () => ctrl1.abort();
  parentSignal?.addEventListener("abort", onParentAbort, { once: true });
  try {
    const res = await fetch("https://api.novita.ai/v3beta/flux-1-schnell", {
      method: "POST",
      signal: ctrl1.signal,
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ prompt, width, height, steps: 4, seed, image_num: 1 }),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      console.warn(`Novita.ai ${res.status} — skipping tier: ${detail.slice(0, 80)}`);
      throw new Error("__QUOTA__");
    }
    const json = await res.json();
    imageUrl = json.images?.[0]?.image_url;
    if (!imageUrl) {
      console.warn("Novita.ai returned no image URL; response:", JSON.stringify(json).slice(0, 120));
      throw new Error("__QUOTA__");
    }
  } finally {
    ctrl1.cancel();
    parentSignal?.removeEventListener("abort", onParentAbort);
  }

  // Step 2: fetch the actual image bytes — validate the URL host first (SSRF
  // guard) and cap + time-bound the download.
  // Novita has migrated CDNs before (→ Cloudflare R2 r2.cloudflarestorage.com).
  // If they migrate again: add the new host suffix here. If the SSRF check fails,
  // we throw __QUOTA__ so the waterfall continues rather than crashing generation.
  let safeUrl;
  try {
    safeUrl = assertSafeImageUrl(imageUrl, [
      "novita.ai", "novitai.com", "novitaai.com", "amazonaws.com",
      "r2.cloudflarestorage.com", "r2.dev", "cloudfront.net",
    ]);
  } catch (ssrfErr) {
    console.warn(`Novita.ai CDN host blocked by SSRF guard: ${ssrfErr.message} — skipping tier`);
    throw new Error("__QUOTA__");
  }
  const ctrl2 = abortAfter(FETCH_TIMEOUT_MS());
  try {
    const imgRes = await fetch(safeUrl, { signal: ctrl2.signal });
    if (!imgRes.ok) {
      console.warn(`Novita.ai CDN fetch failed (${imgRes.status}) — skipping tier`);
      throw new Error("__QUOTA__");
    }
    const buffer = await readImageBytes(imgRes);
    // Novita CDN returns octet-stream; detect type from magic bytes
    const isPng = buffer[0] === 0x89 && buffer[1] === 0x50; // PNG magic
    return { contentType: isPng ? "image/png" : "image/jpeg", buffer };
  } finally {
    ctrl2.cancel();
  }
}

// ─── Legacy: HuggingFace (routed via the Nscale inference provider) ─────────

// The router previously targeted "nebius/models/{model}" (the old direct
// hf-inference-style path). Nebius has never served FLUX.1-schnell (confirmed
// via https://huggingface.co/api/models/black-forest-labs/FLUX.1-schnell
// ?expand[]=inferenceProviderMapping — only nscale/fal-ai/wavespeed are live),
// so every call 404'd unconditionally — this tier never actually worked as a
// fallback. Nscale DOES serve this model, but through an OpenAI-compatible
// /v1/images/generations endpoint (b64_json body), not the /models/{id} path —
// confirmed 2026-09-20 via a live authenticated call (200 OK, ~4s).
async function generateWithHuggingFace(prompt, width, height, seed, hfToken, hfModel) {
  if (!hfToken) {
    throw new Error(
      "No HF_TOKEN set. Add your free Hugging Face token to the .env file. " +
      "Get one free at https://huggingface.co/settings/tokens"
    );
  }

  const ctrl = abortAfter(FETCH_TIMEOUT_MS());
  try {
    const upstream = await fetch("https://router.huggingface.co/nscale/v1/images/generations", {
      method: "POST",
      signal: ctrl.signal,
      headers: {
        Authorization: `Bearer ${hfToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: hfModel,
        prompt,
        width,
        height,
        seed,
        response_format: "b64_json",
      }),
    });

    if (!upstream.ok) {
      const details = await upstream.text();
      throw new Error(`Hugging Face failed (${upstream.status}): ${details.slice(0, 300)}`);
    }

    const json = await upstream.json();
    let b64 = json.data?.[0]?.b64_json;
    if (!b64) throw new Error("Hugging Face returned no image data");
    const comma = b64.indexOf(",");
    if (comma !== -1) b64 = b64.slice(comma + 1);
    const buffer = Buffer.from(b64, "base64");
    if (!isValidImageBuffer(buffer)) throw new Error("Hugging Face returned invalid image bytes");
    return { contentType: "image/png", buffer };
  } finally {
    ctrl.cancel();
  }
}

// ─── Main entry point — waterfall across all tiers ───────────────────────────

/**
 * Generate an image, trying providers in order until one succeeds.
 * Tier 1 → Pollinations (free, no key) — easy/medium only
 * Tier 2 → Together AI  (free ~10k/month, needs TOGETHER_API_KEY)
 * Tier 3 → Cloudflare   (free ~35/day, needs CF_ACCOUNT_ID + CF_API_TOKEN)
 * Tier 4 → Novita.ai    (paid ~$0.001–$0.003/img, needs NOVITA_API_KEY)
 * Fallback → HuggingFace (legacy, needs HF_TOKEN)
 *
 * After each provider succeeds we run a coloring-page quality check. If the
 * image looks too dark/shaded (large PNG = lots of dark pixels) we reject it
 * and fall through to the next provider, logging a warning for monitoring.
 */
async function generateImage(prompt, width = 1024, height = 1024, seed, opts = {}) {
  // strict: never return a quality-rejected image — throw instead. Used by the
  // permanent gallery library, where a bad image would be published on SEO pages
  // indefinitely (a live user can just hit "Again!"; a library page cannot).
  // budgetMs: total time budget. Defaults to the Flutter client's deadline; the
  // gallery library has no waiting client and passes a longer one.
  const { hfToken, hfModel = "black-forest-labs/FLUX.1-schnell", difficulty = "medium", strict = false, budgetMs } = opts;
  const STRICT_ERR = "No provider produced an image that passed the quality check (strict mode).";
  const t0 = Date.now(); // track elapsed to compute adaptive Novita timeout
  // Best real (if quality-rejected) candidate seen across the whole waterfall — the
  // absolute last resort if every tier fails outright. See bottom of this function.
  let lastResort = null;

  const togetherKey = process.env.TOGETHER_API_KEY;
  const cfAccountId = process.env.CF_ACCOUNT_ID;
  const cfToken     = process.env.CF_API_TOKEN;
  const novitaKey   = process.env.NOVITA_API_KEY;
  const deepinfraKey = process.env.DEEPINFRA_API_KEY;

  // skipFreeTiers removed: Pollinations is now tried for ALL difficulties.
  // When Novita (paid) is capped/down, Pollinations prevents a 500 — cold miss
  // ≈ 50s but still within the 80s client budget before Novita + HF fallbacks.
  const skipToFreeTiers = dc().difficulties?.[difficulty]?.skipFreeTiers ?? false;

  // ── Quality gate ── run after each successful provider call ────────────────
  // If the image fails the coloring-page check, we log and continue the waterfall.
  // This is the "dark image" protection: FLUX.1-schnell sometimes produces heavily
  // shaded realistic images for subjects like vehicles/dark animals even with
  // coloring-page prompts. Reject those before they reach the client.
  function qualityCheck(result, providerName) {
    const qc = checkColoringPageQuality(result.buffer, result.contentType);
    if (!qc.ok) {
      console.warn(`[quality] ${providerName} rejected — ${qc.reason} — falling to next tier`);
      return false;
    }
    console.log(`[quality] ${providerName} OK — ${qc.reason}`);
    return true;
  }

  // ── Quality check + post-processing order ────────────────────────────────────
  // CRITICAL ORDER: quality check FIRST, post-process only on failure.
  //
  // Running Sobel edge detection on an already-clean B&W coloring page produces
  // "edges of edges": doubled outlines, scattered dots from JPEG compression
  // artifacts, and random disconnected marks that destroy clean enclosed regions,
  // break region detection, and prevent numbers from appearing.
  //
  // Correct flow: if the model output IS already a coloring page (≥60% white),
  // return it as-is. Only run Sobel on dark/shaded/photorealistic outputs.
  // Pixel-level brightness check for JPEG images using sharp.
  // The sync quality check uses file size as a proxy for JPEG; that passes sketchy
  // images (e.g. a 34 KB pencil-sketch with gray shading) that look like coloring
  // pages but have too much gray for BFS region detection to find enclosed areas.
  // When sharp is available we decode the JPEG and measure actual white-pixel %.
  // Threshold 0.65 (65% white) is stricter than the PNG path (0.60) because JPEG
  // sketch images from Pollinations tend to sit at 50-60% white, just under the gap.
  async function jpegBrightnessWithSharp(buf) {
    const sharp = _tryGetSharp();
    if (!sharp) return NaN;
    try {
      const { data, info } = await sharp(buf).raw().toBuffer({ resolveWithObject: true });
      const { width, height, channels } = info;
      if (!width || !height || channels < 3) return NaN;
      const BRIGHT = 220;
      let brightPixels = 0;
      const total = width * height;
      for (let i = 0; i < total * channels; i += channels) {
        if (Math.min(data[i], data[i + 1], data[i + 2]) >= BRIGHT) brightPixels++;
      }
      return brightPixels / total;
    } catch {
      return NaN;
    }
  }

  // Binarize a clean coloring-page JPEG → pure B&W PNG.
  // High-brightness JPEG images from providers like Cloudflare are already coloring
  // templates, but JPEG compression blurs outline edges (creating gray fringe pixels)
  // and the resulting anti-aliased lines can have micro-gaps that prevent Flutter's
  // flood-fill from finding enclosed regions. Simple threshold at 128 converts edge
  // fringe to solid black (slightly thickening outlines), removes decorative gray
  // texture marks (which never form closed regions anyway), and gives the Flutter
  // client crisp binary lines that reliably close into colorable areas.
  // Note: this is NOT Sobel edge-detection — we threshold the existing coloring-page
  // content, not compute new edges from it. No doubled outlines or edge artifacts.
  async function binarizeColoringPage(buf, name) {
    const sharp = _tryGetSharp();
    if (!sharp) return null;
    try {
      const result = await sharp(buf)
        .grayscale()
        .threshold(128)
        .png()
        .toBuffer();
      console.log(`[quality] ${name} → binarized to pure B&W PNG (threshold 128)`);
      return result;
    } catch {
      return null;
    }
  }

  // Count enclosed white regions in a binarized B&W PNG.
  // A proper coloring page has many enclosed areas (body, wing, head, etc.)
  // that become numbered regions in Flutter's flood-fill. A silhouette
  // produces only 1-3 tiny white holes in an otherwise solid black body.
  // Regions smaller than MIN_REGION_PX are ignored (JPEG binarization specks).
  async function checkEnclosedRegions(pngBuf, name) {
    const sharp = _tryGetSharp();
    if (!sharp) return true; // can't check without sharp — assume OK
    try {
      const { data, info } = await sharp(pngBuf).greyscale().raw().toBuffer({ resolveWithObject: true });
      const w = info.width, h = info.height, total = w * h;
      const px = data; // Uint8Array: 0=black, 255=white after greyscale

      // Phase 1: BFS from border white pixels to identify the background.
      const isBg = new Uint8Array(total);
      const q = new Int32Array(total);
      let qH = 0, qT = 0;
      const enq = (i) => { if (!isBg[i] && px[i] > 128) { isBg[i] = 1; q[qT++] = i; } };
      for (let x = 0; x < w; x++) { enq(x); enq((h - 1) * w + x); }
      for (let y = 1; y < h - 1; y++) { enq(y * w); enq(y * w + w - 1); }
      while (qH < qT) {
        const p = q[qH++], col = p % w, row = (p - col) / w;
        if (col > 0)     enq(p - 1);
        if (col < w - 1) enq(p + 1);
        if (row > 0)     enq(p - w);
        if (row < h - 1) enq(p + w);
      }

      // Phase 2: count enclosed white blobs (white pixels not reachable from border).
      const MIN_REGION_PX = Math.max(100, Math.floor(w * h * 0.0003)); // ~0.03% of image
      const seen = new Uint8Array(total);
      const rq = new Int32Array(total);
      let enclosedCount = 0;
      let maxRegionSize = 0;
      for (let start = 0; start < total; start++) {
        if (px[start] <= 128 || isBg[start] || seen[start]) continue;
        let rH = 0, rT = 0, size = 0;
        seen[start] = 1; rq[rT++] = start;
        while (rH < rT) {
          const p = rq[rH++]; size++;
          const col = p % w, row = (p - col) / w;
          if (col > 0     && !seen[p - 1] && !isBg[p - 1] && px[p - 1] > 128) { seen[p - 1] = 1; rq[rT++] = p - 1; }
          if (col < w - 1 && !seen[p + 1] && !isBg[p + 1] && px[p + 1] > 128) { seen[p + 1] = 1; rq[rT++] = p + 1; }
          if (row > 0     && !seen[p - w] && !isBg[p - w] && px[p - w] > 128) { seen[p - w] = 1; rq[rT++] = p - w; }
          if (row < h - 1 && !seen[p + w] && !isBg[p + w] && px[p + w] > 128) { seen[p + w] = 1; rq[rT++] = p + w; }
        }
        if (size >= MIN_REGION_PX) {
          enclosedCount++;
          if (size > maxRegionSize) maxRegionSize = size;
        }
      }

      // Reject medallion/circle-interior style: a single region occupying >25% of
      // the image area means the border creates one huge enclosed interior — not a
      // proper coloring page (no internal subdivisions usable for colour-by-number).
      const MAX_SINGLE_REGION_FRAC = 0.25;
      const maxAllowed = Math.floor(total * MAX_SINGLE_REGION_FRAC);
      if (maxRegionSize > maxAllowed) {
        console.warn(`[quality] ${name} binarized image: largest enclosed region ${maxRegionSize}px = ${(maxRegionSize / total * 100).toFixed(1)}% of image (> ${(MAX_SINGLE_REGION_FRAC * 100).toFixed(0)}%) — medallion/circle interior, rejecting`);
        return false;
      }

      const MIN_ENCLOSED = 5; // require ≥5 enclosed regions (matches MIN_LINE_FRAGMENTS in Sobel path)
      if (enclosedCount < MIN_ENCLOSED) {
        console.warn(`[quality] ${name} binarized image: only ${enclosedCount} enclosed colorable regions (< ${MIN_ENCLOSED}) — silhouette, rejecting`);
        return false;
      }
      console.log(`[quality] ${name} binarized enclosed regions OK: ${enclosedCount}, max region ${(maxRegionSize / total * 100).toFixed(1)}%`);
      return true;
    } catch (e) {
      console.warn(`[quality] checkEnclosedRegions error: ${e.message}`);
      return true; // assume OK on error
    }
  }

  // Tier name without the attempt/seed suffix, e.g. "DeepInfra(attempt 2/3)" → "DeepInfra".
  // Recorded per generation in generation_log (lib/usage.js) for the stats dashboard.
  const tierOf = (name) => name.replace(/\s*\(.*$/, "");

  async function tryProvider(result, name) {
    const out = await checkAndClean(result, name);
    if (out) out.provider = tierOf(name);
    else if (lastResort && !lastResort.provider) lastResort.provider = `${tierOf(name)} (last resort)`;
    return out;
  }

  async function checkAndClean(result, name) {
    const buf = result.buffer;
    const isJpeg = buf[0] === 0xFF && buf[1] === 0xD8;

    // For JPEG images: upgrade from file-size proxy to actual pixel brightness.
    // Sketch images produced by Pollinations (e.g. pencil-style with gray shading)
    // are often ≤80 KB (passing the size check) but have ≥35% gray pixels that
    // prevent region detection from finding enclosed areas.
    if (isJpeg) {
      const brightness = await jpegBrightnessWithSharp(buf);
      if (!isNaN(brightness)) {
        const JPEG_BRIGHT_MIN = 0.65;
        if (brightness < JPEG_BRIGHT_MIN) {
          console.log(`[quality] ${name} JPEG pixel brightness ${Math.round(brightness * 100)}% < ${JPEG_BRIGHT_MIN * 100}% — post-processing`);
          // Near-pitch-black images (<5% brightness) have no usable structure; Sobel
          // just finds noise. Reject before wasting time on post-processing.
          if (brightness < 0.05) {
            console.warn(`[providers] ${name}: near-pitch-black (${Math.round(brightness * 100)}%) — rejecting, trying next seed`);
            return null;
          }
          const lineArt = await convertToLineArt(buf);
          if (lineArt) {
            // Apply the same enclosed-region check to Sobel output — circular medallion
            // drawings produce a solid circle border with unclosed interior lines; the
            // Sobel blob/density checks pass but 0 flood-fill regions survive in the app.
            if (!(await checkEnclosedRegions(lineArt, name))) {
              lastResort = { buffer: lineArt, contentType: "image/png" };
              return null;
            }
            console.log(`[providers] ${name} → post-processed gray JPEG sketch to line art`);
            return { buffer: lineArt, contentType: "image/png" };
          }
          console.warn(`[providers] ${name}: JPEG too gray and post-processing failed — trying next tier`);
          return null;
        }
        console.log(`[quality] ${name} JPEG pixel brightness OK (${Math.round(brightness * 100)}% white)`);
        // Binarize clean coloring-page JPEGs before sending to Flutter so the client
        // receives pure B&W with crisp outlines instead of JPEG-compressed edge fringes
        // that cause open-outline gaps in Flutter's flood-fill region detection.
        const binarized = await binarizeColoringPage(buf, name);
        if (binarized) {
          // Reject silhouette images: FLUX sometimes generates a clean B&W phoenix/dragon
          // as a solid filled body with a white background (passes brightness check) but
          // only 1-3 enclosed white regions inside the black fill — useless for coloring.
          if (!(await checkEnclosedRegions(binarized, name))) {
            lastResort = { buffer: binarized, contentType: 'image/png' };
            return null;
          }
          return { buffer: binarized, contentType: 'image/png' };
        }
        return result; // fallback if sharp unavailable
      }
      // sharp unavailable — fall through to sync size check
    }

    if (qualityCheck(result, name)) {
      // PNG/other formats that pass the brightness gate get the same binarize +
      // enclosed-region gate as JPEGs above — otherwise a bright framed/medallion or
      // silhouette PNG (e.g. from the HuggingFace tier) reached the child unchecked.
      const binarized = await binarizeColoringPage(buf, name);
      if (!binarized) return result; // sharp unavailable
      if (!(await checkEnclosedRegions(binarized, name))) {
        lastResort = { buffer: binarized, contentType: "image/png" };
        return null;
      }
      return { buffer: binarized, contentType: "image/png" };
    }
    // Image failed quality check (dark/shaded) — try Sobel post-processing
    const lineArt = await convertToLineArt(buf);
    if (lineArt) {
      console.log(`[providers] ${name} → post-processed dark image to coloring-book line art`);
      return { buffer: lineArt, contentType: "image/png" };
    }
    console.warn(`[providers] ${name}: quality failed and post-processing unavailable — trying next tier`);
    return null;
  }

  // Tier 1: DeepInfra (paid, ~0.5-1s, $0.002/image) — all difficulties.
  // A quality rejection (frame/medallion/silhouette) is seed-determined, so each
  // retry uses a fresh seed; the bake-off passed 6/8 first tries, and retries
  // cost ~1s each — far cheaper in time than falling to the next tier.
  if (deepinfraKey) {
    const attempts = Math.max(1, dc().providers?.deepinfraAttempts ?? 3);
    for (let i = 0; i < attempts; i++) {
      const diSeed = (seed + i * 7919) % 2_147_483_647;
      try {
        const result = await generateWithDeepInfra(prompt, width, height, diSeed, deepinfraKey);
        const out = await tryProvider(result, attempts > 1 ? `DeepInfra(attempt ${i + 1}/${attempts})` : "DeepInfra");
        if (out) return out;
      } catch (err) {
        if (!isQuotaOrBusy(err)) throw err;
        console.warn("DeepInfra unavailable — trying next tier");
        break;
      }
    }
  }

  // Tier 1b: Pollinations — race 3 seeds in parallel. Off by default since
  // 2026-10-18: the keyless endpoint now answers 402 (Pollinations moved to paid
  // "pollen"), and its few images were mostly rejected silhouettes, so it only
  // added up to 15s of delay. Re-enable via providers.pollinationsEnabled.
  // Promise.any resolves with the FIRST seed that passes quality check; if ALL fail
  // (AggregateError) we fall through to the next tier.
  if (!skipToFreeTiers && (dc().providers?.pollinationsEnabled ?? false)) {
    const pollinationSeeds = [
      seed,
      (seed + 31337)  % 2_147_483_647,
      (seed + 999983) % 2_147_483_647,
    ];
    try {
      const out = await Promise.any(pollinationSeeds.map(async (pSeed) => {
        const result = await generateWithPollinations(prompt, width, height, pSeed);
        const lineArtOrRaw = await tryProvider(result, `Pollinations(seed=${pSeed})`);
        if (!lineArtOrRaw) throw new Error("quality_fail");
        return lineArtOrRaw;
      }));
      return out;
    } catch {
      console.warn("Pollinations all 3 seeds failed — trying Together AI");
    }
  } else if (skipToFreeTiers) {
    console.log(`[providers] difficulty=${difficulty} — skipping free tiers, going straight to Novita`);
  }

  // Tier 2: Together AI — easy/medium only
  if (togetherKey && !skipToFreeTiers) {
    try {
      const result = await generateWithTogetherAI(prompt, width, height, seed, togetherKey);
      const out = await tryProvider(result, "Together AI");
      if (out) return out;
    } catch (err) {
      if (!isQuotaOrBusy(err)) throw err;
      console.warn("Together AI quota — trying Cloudflare");
    }
  }

  // Tier 3: Cloudflare Workers AI — easy/medium only
  // Cloudflare answers in ~2.5s and (no seed sent) returns a fresh composition
  // on every call, so a quality-rejected image (medallion / silhouette) is
  // retried here instead of falling straight through to Novita, whose shared
  // flux-1-schnell capacity can stall for the full ~115s budget (measured on
  // prod 2026-10-09: 429 "failed to schedule worker" after 120s).
  // NSFW false positives / 5xx get their own retry budget (each ~2s) so they
  // don't eat the quality-rejection attempts.
  if (cfAccountId && cfToken && !skipToFreeTiers && Date.now() >= cfExhaustedUntil) {
    const attempts = Math.max(1, dc().providers?.cloudflareAttempts ?? 3);
    let transientLeft = Math.max(0, dc().providers?.cloudflareTransientRetries ?? 4);
    for (let i = 1; i <= attempts; i++) {
      try {
        const result = await generateWithCloudflare(prompt, width, height, seed, cfAccountId, cfToken);
        const out = await tryProvider(result, attempts > 1 ? `Cloudflare(attempt ${i}/${attempts})` : "Cloudflare");
        if (out) return out;
      } catch (err) {
        if (!isQuotaOrBusy(err)) throw err;
        if (err.retryable && transientLeft > 0) {
          transientLeft--;
          i--; // a rejected prompt is not a quality attempt
          console.warn(`Cloudflare ${err.cfCode} (transient) — retrying, ${transientLeft} retries left`);
          continue;
        }
        console.warn(`Cloudflare unavailable (code ${err.cfCode ?? "?"}) — trying Novita.ai`);
        break;
      }
    }
  } else if (cfAccountId && cfToken && !skipToFreeTiers) {
    console.warn(`Cloudflare daily allocation used up — skipping tier until ${new Date(cfExhaustedUntil).toISOString()}`);
  }

  // Tier 4: Novita.ai (paid) — last resort; send dark image anyway if nothing else works.
  if (novitaKey) {
    try {
      // Adaptive timeout: give Novita whatever budget remains under the Flutter client limit,
      // keeping 10s for the HuggingFace fallback attempt. No floor — if Pollinations burned
      // most of the budget, skip Novita rather than pushing past the Flutter deadline.
      // CLIENT_BUDGET_MS tracks drawing-config generation.clientTimeoutMs (currently 150s).
      const elapsed = Date.now() - t0;
      const CLIENT_BUDGET_MS = budgetMs || 140_000; // 10s margin under 150s Flutter client timeout
      const novitaCap = budgetMs ? Math.max(NOVITA_TIMEOUT_MS(), budgetMs - 10_000) : NOVITA_TIMEOUT_MS();
      const novitaMs = Math.min(novitaCap, Math.max(0, CLIENT_BUDGET_MS - elapsed - 10_000));
      console.log(`[providers] Novita budget: ${Math.round(novitaMs / 1000)}s (elapsed ${Math.round(elapsed / 1000)}s)`);
      const result = await generateWithNovita(prompt, width, height, seed, novitaKey, novitaMs);
      const out = await tryProvider(result, "Novita");
      if (out) return out;
      // All post-processing failed too — send the raw Novita output rather than error.
      console.warn("[providers] Novita: quality failed and post-processing failed — sending dark image as last resort");
      if (strict) throw new Error(STRICT_ERR);
      return { ...result, provider: "Novita (unchecked)" };
    } catch (err) {
      if (!isQuotaOrBusy(err)) throw err;
      console.warn(`Novita unavailable/capped (${err.name}: ${err.message.slice(0, 60)}) — trying HuggingFace`);
    }
  }

  // Legacy fallback: HuggingFace — last tier, so (like Novita above) send the
  // raw image anyway if quality-checking/post-processing can't clean it up
  // rather than erroring. Until 2026-09-20 this tier returned straight to the
  // caller with ZERO validation — the only tier in the whole waterfall that
  // bypassed checkColoringPageQuality/checkEnclosedRegions entirely. That was
  // a real, if latent, gap: nscale's art style CAN legitimately produce
  // shaded/dark output like any other provider, and nothing was catching it
  // for this tier specifically. Routed through tryProvider() like every
  // other tier now.
  if (hfToken) {
    try {
      const result = await generateWithHuggingFace(prompt, width, height, seed, hfToken, hfModel);
      const out = await tryProvider(result, "HuggingFace");
      if (out) return out;
      console.warn("[providers] HuggingFace: quality failed and post-processing failed — sending raw image as last resort");
      if (strict) throw new Error(STRICT_ERR);
      return { ...result, provider: "HuggingFace (unchecked)" };
    } catch (err) {
      console.warn("HuggingFace failed:", err.message);
      // fall through
    }
  }

  // Absolute last resort: every tier either failed outright or was quality-rejected,
  // but at least one tier DID return a real (if imperfect) image along the way — e.g.
  // a medallion-style image with too few colorable regions. Serving that beats a hard
  // error: a kid gets something to color instead of a broken screen. Mirrors the
  // existing "send dark Novita image as last resort" precedent above.
  if (lastResort && strict) throw new Error(STRICT_ERR);
  if (lastResort) {
    console.warn("[providers] All tiers failed/rejected — serving last rejected candidate rather than erroring");
    return lastResort;
  }

  throw new Error("The drawing service is busy right now — please try again in a moment! 🎨");
}

module.exports = { buildPrompt, generateImage, checkColoringPageQuality, COLORING_NEGATIVE_PROMPT };
