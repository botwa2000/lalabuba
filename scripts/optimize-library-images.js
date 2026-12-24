// Makes the smaller copies of every heavy library picture (lib/image-opt.js), two at a time.
// Run inside the prod container after a deploy:  node scripts/optimize-library-images.js
const fs = require("fs");
const { optimize, G_DIR } = require("../lib/image-opt");
(async () => {
  const files = fs.readdirSync(G_DIR).filter((f) => /\.png$/i.test(f));
  const n = { made: 0, kept: 0, small: 0, exists: 0, failed: 0 };
  let i = 0;
  const worker = async () => {
    while (i < files.length) {
      const f = files[i++];
      try { n[await optimize(f)]++; } catch (e) { n.failed++; console.error(f, e.message); }
    }
  };
  await Promise.all([worker(), worker()]);
  console.log(`${files.length} files:`, JSON.stringify(n));
})();
