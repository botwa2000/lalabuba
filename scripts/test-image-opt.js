// Smaller copies of heavy pictures (lib/image-opt.js): same grey values, smaller file,
// light files and unsafe names left alone.
const assert = require("assert");
const fs = require("fs"), os = require("os"), path = require("path");
const sharp = require("sharp");
const { optimize, MIN_BYTES } = require("../lib/image-opt");

(async () => {
  const from = fs.mkdtempSync(path.join(os.tmpdir(), "imgopt-")), to = path.join(from, "opt");
  // Line-art-like picture: 16 grey steps in a pattern PNG can't squeeze well as RGBA.
  const W = 1024, raw = Buffer.alloc(W * W * 4, 255);
  let s = 7;
  for (let i = 0; i < W * W; i++) { s = (s * 1103515245 + 12345) & 0x7fffffff; if (i % 3 === 0) { const g = ((s >> 16) % 16) * 17; raw[i * 4] = raw[i * 4 + 1] = raw[i * 4 + 2] = g; } }
  const big = await sharp(raw, { raw: { width: W, height: W, channels: 4 } }).png({ compressionLevel: 1 }).toBuffer();
  assert.ok(big.length > MIN_BYTES);
  fs.writeFileSync(path.join(from, "a-easy-1.png"), big);
  assert.strictEqual(await optimize("a-easy-1.png", { from, to }), "made");
  const out = fs.readFileSync(path.join(to, "a-easy-1.png"));
  assert.ok(out.length < big.length * 0.8, `${big.length} → ${out.length}`);
  const px = (b) => sharp(b).flatten({ background: "#fff" }).greyscale().raw().toBuffer();
  assert.ok((await px(big)).equals(await px(out)), "grey values must be identical");
  assert.strictEqual(await optimize("a-easy-1.png", { from, to }), "exists");
  assert.deepStrictEqual(fs.readdirSync(to), ["a-easy-1.png"], "no temp file left");

  fs.writeFileSync(path.join(from, "b.png"), await sharp({ create: { width: 64, height: 64, channels: 3, background: "#fff" } }).png().toBuffer());
  assert.strictEqual(await optimize("b.png", { from, to }), "small");
  assert.strictEqual(await optimize("../b.png", { from, to }), "small", "path outside the folder is refused");
  assert.strictEqual(await optimize("c.jpg", { from, to }), "small");
  fs.rmSync(from, { recursive: true, force: true });
  console.log("image-opt: 9 passed");
})().catch((e) => { console.error(e); process.exit(1); });
