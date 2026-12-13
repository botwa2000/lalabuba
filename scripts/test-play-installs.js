"use strict";
// Play installs import (2026-12-13): the lifetime number is the running sum of
// "Daily User Installs" (Play's User acquisitions), never the always-0 "Total
// User Installs" column; a build's public day = its first Daily User Installs in
// app_version.csv, handed to lib/usage.js signal E. Offline: GCS + DB stubbed.
const assert = require("assert");
const path = require("path");
const root = path.join(__dirname, "..");
const stub = (file, exports) => { const id = require.resolve(path.join(root, file)); require.cache[id] = { id, filename: id, loaded: true, exports }; };
const metrics = {};
stub("lib/db.js", { query: async (sql, p) => { if (/INSERT INTO store_daily/.test(sql)) metrics[`${p[0]}|${p[2]}`] = p[3]; return { rows: [] }; } });
let classified = null;
stub("lib/usage.js", { classifyUnreleasedAndroid: async (...a) => { classified = a; return 3; } });

const HEAD = "Date,Package name,Daily Device Installs,Daily Device Uninstalls,Daily Device Upgrades,Total User Installs,Daily User Installs,Daily User Uninstalls,Active Device Installs,Install events,Update events,Uninstall events";
const VHEAD = "Date,Package name,App Version Code,Daily Device Installs,Daily Device Uninstalls,Daily Device Upgrades,Total User Installs,Daily User Installs,Daily User Uninstalls,Active Device Installs,Install events,Update events,Uninstall events";
const P = "com.lalabuba.lalabuba";
const FILES = {
  [`stats/installs/installs_${P}_202611_overview.csv`]: [HEAD, `2026-11-29,${P},1,0,0,0,1,1,9,1,0,1`, `2026-11-30,${P},2,0,0,0,2,1,8,3,0,1`].join("\n"),
  [`stats/installs/installs_${P}_202612_overview.csv`]: [HEAD, `2026-12-07,${P},2,0,0,0,2,0,12,2,3,0`].join("\n"),
  [`stats/installs/installs_${P}_202611_app_version.csv`]: [VHEAD, `2026-11-26,${P},10090,1,0,0,0,1,1,1,1,2,1`, `2026-11-27,${P},10091,0,0,0,0,0,0,1,0,1,0`].join("\n"),
  [`stats/installs/installs_${P}_202612_app_version.csv`]: [VHEAD, `2026-12-07,${P},10096,2,0,0,0,2,0,4,2,3,0`, `2026-12-08,${P},10090,1,0,0,0,1,0,4,1,0,0`].join("\n"),
  [`stats/installs/installs_${P}_202612_country.csv`]: "ignored",
};
const LIST = { items: Object.keys(FILES).map((name) => ({ name })) };
global.fetch = async (url) => {
  const u = new URL(url);
  if (u.pathname.endsWith("/o")) return { status: 200, ok: true, json: async () => LIST, text: async () => JSON.stringify(LIST), headers: new Map() };
  const name = decodeURIComponent(u.pathname.split("/o/")[1]);
  const body = Buffer.from("﻿" + FILES[name], "utf8");
  return { status: FILES[name] ? 200 : 404, ok: !!FILES[name], arrayBuffer: async () => body, json: async () => ({}), text: async () => "" };
};

(async () => {
  const { _importPlayInstalls } = require("../lib/store-import");
  const r = await _importPlayInstalls("tok", "bucket");
  assert.deepStrictEqual(r.notes, []);
  assert.strictEqual(metrics["2026-11-29|downloads"], 1, "downloads = Daily User Installs");
  assert.strictEqual(metrics["2026-11-30|install_events"], 3, "install events kept separately");
  assert.strictEqual(metrics["2026-11-30|installs_total"], 3, "running total of user installs");
  assert.strictEqual(metrics["2026-12-07|installs_total"], 5, "total carries across months");
  assert.strictEqual(metrics["2026-12-07|updates"], 3, "updates = Update events, not the empty Daily Device Upgrades");
  assert.ok(!Object.values(metrics).includes(undefined));
  const [pub, first, last] = classified;
  assert.deepStrictEqual(pub, { 10090: "2026-11-26", 10096: "2026-12-07" }, "public day = first Daily User Installs; 10091 never public");
  assert.strictEqual(first, "2026-11-01");
  assert.strictEqual(last, "2026-12-07");
  assert.strictEqual(metrics["2026-11-26|public_since:10090"], 10090);
  assert.ok(/Play users 5 lifetime to 2026-12-07, 3 installs/.test(r.info));
  console.log("play-installs: 9 checks passed");
})().catch((e) => { console.error("FAIL", e.message); process.exit(1); });
