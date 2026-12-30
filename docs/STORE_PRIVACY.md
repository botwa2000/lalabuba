# Store privacy declarations — Lalabuba (from app 1.0.24)

Source of truth for the **Apple App Privacy** ("nutrition label") and the
**Google Play Data safety** form. Keep in sync with
`flutter_app/ios/Runner/PrivacyInfo.xcprivacy`, `public/privacy.html` and the
code (`lib/usage.js`, `flutter_app/lib/shared/services/usage_service.dart`).

What changed in 1.0.24 (2026-10-30): PostHog was removed from the apps and the
website and replaced by **first-party usage statistics** (our own server, our
own database, never shared). Firebase Crashlytics was already shipping but had
not been declared — it is now. Typed drawing subjects are now kept 30 days.

What changed in 1.0.33 (2026-12-19, privacy decision: nothing from children
goes to third parties): **Firebase Crashlytics removed** — uncaught errors are
counted first-party only (error class, never message or stack, `app_error` →
`/api/t`). Voice input is **on-device only** (`speech_to_text` `onDevice: true`:
Android 12+ on-device recognizer, older Android offline-only, iOS
`requiresOnDeviceRecognition`). Read-aloud pins an on-device TTS voice on
Android (never `network_required`). Web: fonts self-hosted, challenge QR drawn
locally (was api.qrserver.com), mic only with on-device recognition, read-aloud
only with `localService` voices. **Keep the Crash Data / Crash logs
declarations** while app versions ≤ 1.0.32 are still in use (Play and Apple
forms cover every live version); drop them once installs on ≤ 1.0.32 are gone.

## What the app actually does with data

| Data | Sent to | Kept | Purpose | Linked to identity? | Tracking? |
|------|---------|------|---------|---------------------|-----------|
| Random install UUID (`device_id`) | our API | until uninstall / "Delete account" | abuse prevention, rate limits, usage statistics | No | No |
| Usage events (screen opened, drawing finished/saved/printed/shared, app open, app version, UI language) | our API (`/api/t`) | 13 months | analytics (product improvement) | No | No |
| Typed drawing subject | our API → AI translation + image providers (processors) | raw text 30 days, then only the English topic | app functionality, abuse review, analytics | No | No |
| Country (2 letters from Cloudflare `CF-IPCountry`; IP is never stored) | our API | 13 months, aggregated | analytics | No | No |
| Android install referrer (`utm_*` of the Play link) | our API, once | 13 months | analytics (acquisition) | No | No |
| Picture rating 😍/🙂/😕 (one tap after finishing a picture, no text) | our API (`/api/feedback`) | 13 months | analytics (picture quality) | No | No |
| Grown-ups' feedback: 1–5 ★ + optional comment (Settings → Send feedback, behind parental gate) | our API → team inbox (Brevo, processor) | 13 months | app functionality (support), analytics | No | No |
| Crash reports (app ≤ 1.0.32 only; removed in 1.0.33) | Firebase Crashlytics (Google, processor) | 90 days | app functionality (fix crashes) | No | No |
| App error class (1.0.33+, e.g. `timeout`, never message/stack) | our API (`/api/t`, event `error`) | 13 months | app functionality, analytics | No | No |
| Voice input audio | **on device only** (on-device recognizer) | not stored | app functionality | — | — |
| App Check token (Play Integrity / App Attest) | our API | not stored | security | No | No |
| Refused subjects (safety filter: subject, category, install UUID) | our API → AI classifiers on the same provider as generation (processor) | 30 days | app functionality (child safety) | No | No |
| Reported pictures (generated picture + preset reason, no free text) | our API | until reviewed | app functionality (child safety) | No | No |
| Pictures shared to the community gallery | our API → AI classifiers (processor), then published | until the artwork expires or is deleted | app functionality | No | No |
| Optional parent family account: email address, child nicknames/avatars/age groups, account ID, linked devices | our API (sign-in code via Brevo, processor) | until the account is deleted | app functionality (account management) | **Yes** | No |
| Saved artwork, preferences | on device only | — | — | — | — |

**Lever events (2026-12-04, growth plan M3; web now, apps from the build that ships each lever):**
`daily_open`, `advent_door` (`day` 1–24, `again` = this device opened a door on an
earlier day — on the website sent only with analytics consent; `source` = where the
calendar was opened: home | panel | finish | page, added 2026-12-06), `teaser_click`,
`gallery_resume`, `book_progress` (`count`), `app_banner` (`act` = shown | click |
dismiss), `review_prompt` / `review_store_open` from the finish-card rating offer
(`act` = shown, `source` = finish; app 1.0.32+, added 2026-12-06; `ask` = 1 | 2, which automatic store-rating ask it was, app 1.0.33+, added 2026-12-13). `reminder` (`act` = on | off | open; app 1.0.33+, added 2026-12-13): the R5 daily reminder a grown-up sets behind the parental gate. The reminder itself is a **local** notification scheduled on the device (no push service, no token, nothing sent when it fires); the chosen hour stays on the device and is not sent. **2026-12-27:** the server dropped the three `reminder` values until this day (its allow-list knew only the
banner's); they are stored now, exactly as declared here, so nothing new is collected.
Enum/number props only (server allow-list), same retention and IDs as
every usage event; no new data type, so no store-form change ("Product
interaction" / "App interactions" already declared).

**Web → app banner (2026-12-24, growth plan G5, no store-form change):** `app_banner`
(`act` = shown | click | dismiss) on phones and tablets after the first finished
picture. "Once per session" is a flag in the tab's sessionStorage (`lb_app_banner`),
deleted with the tab and never sent. The link is a plain link: nothing loads from a
store before it is tapped. On a tap the store receives our origin only (no path);
the Play link carries `utm_source=web-banner`, which the app reports back once as
the install referrer (already declared).

**Website (2026-12-27, no new data):** when a visitor taps OK on the consent notice, the server
checks once whether the same visit had already interacted under its daily anonymous hash, so the
person is not counted as "left without interacting". Only that yes/no is used; the hash and the
new ID are never stored together.

**Website (2026-12-04, no store-form change):** returning-visit bucket `ret`
on the visit's `app_open` (growth plan M2), **only with analytics consent**: the
date of the first consented visit stays in the browser (`lb_seen`, localStorage)
and only `new` | `d1` | `d2_7` | `d8` is sent, never the date. No consent → nothing
stored, nothing sent; withdrawing consent deletes `lb_seen`. Server-side the prop
is an enum allow-list. Privacy page §5 updated.

**Website (2026-11-20, no store-form change):**
coloring-funnel events `picture_open` (a picture is on the canvas; `source` =
library | generated) and `first_fill` (first colour in that picture), plus the
prop `lp` on `page_cta_open` / `picture_open` / `first_fill` / `complete`: the
path of the lalabuba.com page the visitor clicked "color" on (e.g.
`/boyama-sayfalari/kedi`, or `(direct)`). It is one of our own page paths,
validated server-side to `/[\w/.-]` (no query, no external URL, no free text),
kept 13 months like every usage event, never linked to identity.

**2026-11-28 (website now, no store-form change):** `challenge_create` now fires
when a challenge link actually leaves the page, with `via` = `share` | `whatsapp` |
`copy` (how it was sent); `complete` may carry `mode` = `autofill` when the child
used "auto-fill the rest" after 75 %. Small enums on existing usage events, never
linked to identity; same "Usage events" row. **Apps from 1.0.29:** the same two
props (`via` = `share` | `whatsapp` on `challenge_create`, `mode` = `autofill` on
`complete`) — no store-form change.

**Apps too, from the release after 1.0.27 (2026-11-27, growth plan L12):** the
apps now send `picture_open` (props `source` = library | generated, `difficulty`)
and `first_fill` (prop `difficulty`), with the install's random ID like every
other app usage event. Never `lp`, never the subject. Same data type as the
existing "Usage events" row above (Play: App activity → App interactions; Apple:
Usage Data → Product Interaction), so no store-form answer changes.

**2026-12-24 (website only, no store-form change):** the existing `print` event is now also
sent when someone presses "Print" on a coloring page (it was sent only from the canvas).
Same event, same fields, no new data; nothing changes in the apps.

**2026-11-23 (website only, no store-form change):** `pack_download` — the printable
Christmas PDF was downloaded on a pack page. No props; the event's page path says
which language. Same 13-month retention, never linked to identity.

**2026-11-21 additions (website now; apps from 1.0.27):**
- `page_leave` (website only): seconds the page was open (5 s steps to a minute,
  then minutes, max 3600), scroll depth (10 % steps) and device class
  (`phone` | `tablet` | `desktop`, from pointer type + screen's short side;
  no screen size, no user agent stored).
- `abandon` (web + apps): a started picture left unfinished, with `pct` = share
  of its areas coloured (5 % steps) and the difficulty.
- `cid` on `challenge_create` / `challenge_open` and the opener's later steps: a
  random challenge-link number generated per shared picture. It identifies the
  link, not the sender or the opener.
- `reason` on app `error` events: the error class (e.g. `dio_receiveTimeout`,
  `contentSafetyError`, `format`), never the message or stack, plus the screen.
  **Store forms:** Apple → add **Diagnostics → Other Diagnostic Data — Linked:
  Yes — Analytics, App Functionality** (and `PrivacyInfo.xcprivacy`, done in
  1.0.27); Google Play → Diagnostics: add the **Analytics** purpose. Owner to
  apply in App Store Connect / Play Console with the 1.0.27 submission.

No account is required (the family account is optional and parent-created), no advertising ID, no ads, no IAP, no precise location,
no contacts, no third-party analytics SDK. "Delete account" in Settings deletes
the family account (`DELETE /api/auth/account`: child profiles, devices and
sessions cascade), the profile, shared artworks **and** the usage statistics of
that install (`DELETE /api/community/profile` → `usage.forgetInstall`). Web
deletion: ⚙️ → account → Delete account; request page https://lalabuba.com/delete-account.

---

## Apple — App Store Connect → App Privacy

**Do you or your third-party partners collect data from this app?** → **Yes**.

Declare these data types (**Used for tracking: No** for all; **Linked to the user: Yes** for all except Crash Data). Why linked: usage rows, subjects and country are stored under the install UUID, and `account_devices` ties that UUID to a family account's email, so they *can* be linked even though we never join them. Crashlytics never receives our UUID or account.

| Category → Type | Purposes to tick |
|---|---|
| Identifiers → **Device ID** — **Linked: Yes** | App Functionality, Analytics |
| Usage Data → **Product Interaction** — **Linked: Yes** | Analytics |
| User Content → **Other User Content** — **Linked: Yes** | App Functionality, Analytics (typed subjects; grown-ups' feedback comments) |
| Diagnostics → **Crash Data** — Linked: No | App Functionality |
| Diagnostics → **Other Diagnostic Data** — **Linked: Yes** | App Functionality, Analytics (error class + screen, 1.0.27+) |
| Location → **Coarse Location** — **Linked: Yes** | Analytics |
| Contact Info → **Email Address** — **Linked: Yes** | App Functionality (optional family account) |
| Contact Info → **Name** — **Linked: Yes** | App Functionality (child nicknames in the family account) |
| Identifiers → **User ID** — **Linked: Yes** | App Functionality (family account ID) |

- **Tracking:** No. Do not enable App Tracking Transparency.
- Matches `PrivacyInfo.xcprivacy` (same nine types (Other Diagnostic Data since 1.0.27), `NSPrivacyTracking=false`).
- Privacy Policy URL: `https://lalabuba.com/privacy`.
- **Kids Category:** compliant — no third-party analytics or ads; first-party
  analytics with no personal information (App Review Guideline 1.3 / 5.1.4).

## Google Play — Play Console → App content → Data safety

**Does your app collect or share any of the required user data types?** → **Yes**
**Is all of the user data collected by your app encrypted in transit?** → **Yes**
**Do you provide a way for users to request that their data is deleted?** → **Yes**
(in-app: Settings → Delete account; or privacy@lalabuba.com)

Data types — for each: **Collected: Yes · Shared: No · Processed ephemerally: No**:

| Category → Type | Required? | Purposes |
|---|---|---|
| Location → **Approximate location** | Required | Analytics |
| App activity → **App interactions** | Required | Analytics |
| App activity → **Other user-generated content** | Required | App functionality, Analytics, Fraud prevention/security/compliance (typed subjects; optional feedback comments) |
| App info and performance → **Crash logs** | Required | App functionality |
| App info and performance → **Diagnostics** | Required | App functionality, Analytics (error class + screen, 1.0.27+) |
| Device or other IDs → **Device or other IDs** | Required | App functionality, Analytics, Fraud prevention/security/compliance |
| Personal info → **Email address** | Optional | App functionality, Account management |
| Personal info → **Name** | Optional | App functionality, Account management (child nicknames) |
| Personal info → **User IDs** | Optional | App functionality, Account management |

**Account creation:** "Username and other authentication" (email + one-time code).
**Account deletion URL:** https://lalabuba.com/delete-account
**Delete data URL:** https://lalabuba.com/delete-account

"Shared: No" is correct for Crashlytics and the AI providers: Google treats
transfers to service providers that process data on our behalf as not sharing.

**Target audience & content / Families:** unchanged — mixed audience including
children; no ads, no IAP; external links behind the parental gate. First-party
statistics carry no AAID or other hardware identifiers (Families policy).

## Website

- `public/privacy.html` §2, §4–§7 describe the first-party statistics, the
  consent split (no identifier / no storage without consent; community ID with
  consent), retention and legal bases (Art. 6(1)(f) / 6(1)(a) GDPR, § 25 TDDDG).
- **No third-party analytics on the website** (2026-12-04): Google Analytics
  removed (`public/js/cookies.js` is now a plain first-party consent store);
  PostHog was removed earlier. The notice asks only "May we count return
  visits?" — OK = the random community ID + `lb_seen` bucket (first-party
  statistics), No = nothing stored, no identifier. Same key
  `lala_cookie_consent {analytics}`, so earlier answers stay valid.

- **Weekly coloring pack for parents** (growth plan R4, built 2026-12-30, OFF until
  switched on in /admin/stats → Parent pack; table `parent_pack_subscribers`,
  migration 022). Website only: the app neither shows the form nor collects the
  address, so the store forms do not change.
  - Stored: email, language, page of the sign-up form, time of request, time of
    confirmation, time of the 12-month question, last pack sent. Nothing else: no IP
    (rate limits use a keyed hash that expires within two days), no usage ID, no
    child data, no family-account link.
  - Legal basis: consent: a checkbox at sign-up (never pre-ticked, enforced by the server),
    then double opt-in (button press on our page). Processor: Brevo (France).
  - Deleted: at once on unsubscribe; after 72 h if never confirmed; after a hard
    bounce or complaint; 30 days after the 12-month question without an answer.
    Kept: daily totals per language and page (`parent_pack_counts`), no addresses.
  - **Opens are counted anonymously.** Brevo adds an open pixel to every mail (removable
    only on its Enterprise plan). Each mail is sent with `contactPixelTrackingConsent:
    false`. Measured 2026-12-30: the open event has an empty address, IP "anonymised" and a
    neutral ID that does not lead back to the mail. We never see who opened a mail, and we
    do not claim "no tracking pixel". Loading the pixel does show Brevo the IP address.
    The same applies to the sign-in-code mails (anonymous because of
    the tracking setting of our Brevo account; it must stay that way, the notices rely on it).
  - New usage event `pack_form` (act = shown): the form was on screen. Same
    identifiers and rules as every other website event.

## Cross-checks before submitting 1.0.24
- [x] `PrivacyInfo.xcprivacy` lists the five collected types.
- [x] `public/privacy.html` updated (first-party stats, Crashlytics, DeepInfra, 30-day prompts).
- [x] `posthog_flutter` removed from `pubspec.yaml`; no PostHog script on the web.
- [ ] App Store Connect → App Privacy updated as above (manual — no API).
- [ ] Play Console → Data safety updated as above (manual, or export CSV →
      `scripts/play-data-safety.mjs <csv>` pushes it via the Play Developer API).
- [ ] Impressum street address filled in (`public/impressum.html`). ⚠️ NEEDS OWNER
