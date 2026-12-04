/* Statistics consent — plain script, no ES modules. No third-party scripts.
   What the choice controls (all first-party): with "OK" the usage beacon
   (/js/t.js) keeps a random identifier and the first-visit date on this device
   so returning visits can be counted; without it nothing is stored and no
   identifier is sent. Other modules read the same key (advent.js, feedback.js,
   generate.js) and only add their "again"/identifier details with consent.
   Preference stored in localStorage key: lala_cookie_consent = {analytics, ts}
   (key + field name kept so existing choices stay valid).
*/
(function () {
  "use strict";

  var STORAGE_KEY = "lala_cookie_consent";

  function loadPreference() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      return null;
    }
  }

  function savePreference(analytics) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ analytics: analytics, ts: Date.now() }));
    } catch (e) { /* storage unavailable */ }
  }

  // ─── Banner ───────────────────────────────────────────────────────────────

  function hideBanner() {
    var banner = document.getElementById("cookie-banner");
    if (!banner) return;
    banner.classList.add("cookie-banner--hiding");
    setTimeout(function () {
      banner.hidden = true;
      banner.classList.remove("cookie-banner--hiding", "cookie-banner--visible");
    }, 400);
  }

  function showBanner() {
    var banner = document.getElementById("cookie-banner");
    if (!banner) return;
    banner.hidden = false;
    banner.classList.remove("cookie-banner--hiding");
    requestAnimationFrame(function () {
      requestAnimationFrame(function () { banner.classList.add("cookie-banner--visible"); });
    });
  }

  function accepted() { savePreference(true); hideBanner(); }
  function declined() { savePreference(false); hideBanner(); }

  function init() {
    var acceptBtn = document.getElementById("cookie-accept");
    var declineBtn = document.getElementById("cookie-decline");
    var settingsBtn = document.getElementById("cookie-settings-btn");
    if (acceptBtn) acceptBtn.addEventListener("click", accepted);
    if (declineBtn) declineBtn.addEventListener("click", declined);
    // Footer "Privacy choices": show the notice again to change the answer.
    if (settingsBtn) settingsBtn.addEventListener("click", showBanner);
    if (loadPreference() === null) showBanner();
  }

  window.cookieConsent = { accepted: accepted, declined: declined, showPreferences: showBanner };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
