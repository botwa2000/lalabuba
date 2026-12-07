"use strict";
// Worker thread for lib/sitemap.js: builds every sitemap (~17 MB of XML) away from
// the server's event loop and posts the strings back. One build per worker; it exits.
const { parentPort } = require("worker_threads");

try {
  parentPort.postMessage(require("./sitemap").buildAll());
} catch (err) {
  parentPort.postMessage({ error: String((err && err.stack) || err) });
}
