# Lalabuba — Claude Code Instructions

## Project overview
Lalabuba is a kids AI coloring web app. Vanilla JS ES modules + HTML5 Canvas.
Server: `server.js` — runs on Hetzner via Docker Swarm. `api/*.js` are LIVE route handlers, not legacy: `server.js` requires `api/generate-image.js` and routes `/api/generate-image` to it. That handler holds the bot gates (Turnstile for web, Firebase App Check for native; enforcement + limits in `lib/security-config.js`, controlled via `/api/admin/security`) — treat it as security-critical in review. Origin only accepts Cloudflare (Authenticated Origin Pulls, `deploy/nginx/lalabuba.com.conf`), which is what makes `CF-Connecting-IP` trustworthy — always derive client IPs via `lib/client-ip.js`, and rate-limit only via the durable `lib/rate-limit.js`.
Child safety: `lib/moderation.js` checks every subject (original words, then translated) and every finished picture before it is stored or returned. It fails closed and has no off switch; treat it as security-critical. Model or policy changes need `scripts/test-moderation-live.js` to meet its targets.
Mobile: Flutter → iOS (Codemagic) + Android (GitHub Actions).
Usage stats: first-party only — `lib/usage.js` (generation_log written by `api/generate-image.js`, client events via `POST /api/t` from `public/js/t.js` + Flutter `UsageService`), store imports `lib/store-import.js`, dashboard `/admin/stats` (email-OTP login, `lib/admin-auth.js`; login allowlist = Swarm secret `ADMIN_EMAILS` — never write an address into this public repo; one-time sign-in link for QA/phone: `ssh root@<server> "bash /opt/lalabuba/scripts/admin-link.sh prod"` → single-use, ≤15 min, 1-h session). No third-party analytics SDKs; privacy declarations in `docs/STORE_PRIVACY.md` must change with any new collected field.

## CSS versioning
All `<link>` tags in `public/index.html` use `?v=NNN`. Bump `NNN` by 1 on every deploy so browsers fetch fresh assets. Current version is tracked in `index.html` — grep for `?v=` to find it.

## Key state: hero vs coloring
`.app.app-hero` on the root div = landing page state.
`generate.js` removes `app-hero` before the first draw — that switches layout to coloring mode.
CSS uses `.app.app-hero` and `.app:not(.app-hero)` to show/hide sections per state.

---

## CSS change discipline (REQUIRED before writing any CSS)

Before writing or editing any CSS rule, explicitly audit:
1. All existing rules targeting the same element (class, id, tag, state variants)
2. Rules on parent containers that constrain children (overflow, flex, grid, position)
3. `.app.app-hero` and `.app:not(.app-hero)` variants — does the rule apply in both states?
4. Media queries and container queries that modify any of the above
5. Non-inheriting properties that must be set directly: `touch-action`, `pointer-events`, `z-index` stacking contexts

Edge cases to reason through before writing: 375px viewport, text wrapping at 2× expected length, 6+ flex items, keyboard-open viewport shrink, iOS safe-area-inset.

## Claim discipline (REQUIRED for every fix)

After every fix, state exactly:
1. What bug existed (specific wrong code path)
2. What changed (specific file:line)
3. Full call chain from user action to visible result
4. What is NOT verifiable without a running browser (be explicit)

Never say "tested", "working", "QA passed". Only say "code-traced" for logic you actually traced end-to-end.

---

## Deploy + QA routine (REQUIRED after every change)

### 1. Bump version
```powershell
(Get-Content "public\index.html" -Raw) -replace '\?v=NNN', '?v=NNN+1' | Set-Content "public\index.html" -NoNewline
```

### 2. Commit and push
```bash
git add <changed files> public/index.html
git commit -m "description\n\nCo-Authored-By: Claude Sonnet 4.6 <noreply@anthropic.com>"
git push origin main
```

### 3. Confirm Hetzner deployed
The deploy script already health-checks the service. Confirm with:
```bash
ssh -i ~/.ssh/id_rsa root@91.99.212.17 "docker service logs lalabuba-prod_app --since 2m 2>&1 | tail -5"
```
Look for the commit hash and no error lines.

### 4. Verify live assets
Fetch `https://lalabuba.com/css/hero.css?v=NNN` and `https://lalabuba.com/js/main.js?v=NNN` — confirm new version number and the specific lines changed.

### 4b. Visual screenshot QA (REQUIRED for any HTML/CSS/layout change)

Run Playwright screenshots and READ every image before proceeding:
```powershell
$env:NODE_PATH = "C:\Users\Alexa\lalabuba\scripts\node_modules"
node scripts/screenshot-qa.js https://lalabuba.com
```
Screenshots saved to `public/mockups/`. Read each PNG with the Read tool and inspect for:
- Overlapping or clipped elements
- Oversized or undersized components
- Misaligned layout at each viewport
- Any element that should be visible but isn't

Viewports captured: desktop (1440×900), mobile-portrait (390×844), mobile-landscape (844×390).

If any screenshot shows a layout problem: fix it, redeploy, re-run screenshots. Do NOT skip this step or report done without reviewing all three screenshots.

### 4c. Scripted checklist (REQUIRED after EVERY web deploy)

```powershell
$env:NODE_PATH = "C:\Users\Alexa\lalabuba\scripts\node_modules"
node scripts/qa-checklist.js https://lalabuba.com --shots=<temp dir>
```
Runs §5 with real clicks against the live site in under a minute, in both themes, and makes one real AI picture.
It must end with `all passed`; any `FAIL` → §7. Read the screenshots, then delete them.
It does not cover Turnstile, iOS Safari or real devices: say so in the report. When behaviour changes on
purpose, update the script and the list below in the same commit.

### 5. Functional QA checklist — check EVERY item on web before reporting done

**Hero state (landing page):**
- [ ] 4 suggestion cards visible, 1 row desktop / 2×2 mobile
- [ ] Shuffle button (🎲) deals in a new set of 4 cards with animation
- [ ] Season banner matches `/api/season` (Advent calendar, winter pictures or none; dates and override in `lib/season.js`) and opens the right place
- [ ] Daily word pill shows (if available) and fills input on click
- [ ] Draw! is never disabled: with an empty search bar it asks for a word and draws nothing; with a word it draws
- [ ] Surprise me (💡) fills a random subject
- [ ] Difficulty cards (Easy/Medium/Hard/Extreme) select correctly; Extreme is locked until Easy, Medium and Hard are finished
- [ ] Settings chips (🖍️ palette, 🔢 Numbers/Sketch/Classic, 🔊 sound, 🗣️ read aloud) cycle their values
- [ ] Help panel (❓) opens and closes
- [ ] Gallery (🖼️) opens gallery modal
- [ ] Theme toggle (🌙/☀️) switches dark/light
- [ ] Language picker opens dropdown; changing language updates all text
- [ ] Canvas area below shows empty placeholder (🖌️ hint)

**After clicking Draw! (coloring state):**
- [ ] Hero heading, sub-heading, and cards are HIDDEN; on desktop the form folds away behind ▶ so the picture gets the width, and ▶ (on screen without scrolling) brings the form back
- [ ] The picture is visible in dark AND light mode (check the screen, not the canvas data)
- [ ] Loading overlay appears with bouncing dots
- [ ] Image renders in canvas
- [ ] Coloring hint banner shows
- [ ] Palette sidebar shows color swatches (not huge boxes)
- [ ] Tapping a color swatch selects it (active ring)
- [ ] Tapping a numbered region fills it with the selected color
- [ ] Undo button works
- [ ] Tap/Paint mode toggle works
- [ ] ✏️ Draw mode activates pencil overlay
- [ ] 🖨️ Print opens print dialog
- [ ] 💾 Save downloads the image
- [ ] 🏆 Challenge generates QR/share link
- [ ] 🖼️ Share art shares the artwork
- [ ] 🎲 Again! generates a new image with same subject
- [ ] Settings chips still work to change options

**Mobile (portrait, ≤767px):**
- [ ] Hamburger ☰ opens config panel drawer on single tap
- [ ] Panel closes when tapping outside
- [ ] Drawing (pencil/paint) works — strokes register correctly

**Mobile (landscape, phones ≤500px height):**
- [ ] Config panel visible as left sidebar (not hidden)
- [ ] Canvas fills remaining width
- [ ] No layout overlap

**Config panel (sidebar, desktop):**
- [ ] ◀ collapse button hides panel; ▶ expands it
- [ ] Collapsed panel shows toggle button only

### 6. Comprehensive testing plan
Full test plan (all features, APIs, viewports, art modes, canvas options, unlocks, performance, Android beta log) is in **`TESTING_PLAN.md`** at the repo root. Every new feature must be added to it. Items marked 🔴 must be run on every change; full sweep required for major releases.

### 7. If anything is wrong
Fix the bug, increment version again, commit, push, wait for deploy, re-run the relevant QA checks. Repeat until clean. Do NOT report done until all checklist items pass.

---

## Flutter QA — verify with REAL rendering (never defer to "your device")

The Flutter app (`flutter_app/`) is the native twin of the web app and gets the
same "prove it renders" discipline. Do NOT tell the user a Flutter UI/perf change
"can only be checked on your device" — the dev box HAS the tooling. After any
Flutter change, before reporting done:

1. `cd flutter_app && flutter analyze` (must be clean) → `flutter test` (unit +
   widget + golden). Add a widget/golden test that pumps the actual screen for
   any rendering change (e.g. `test/scenes_screen_test.dart` asserts a placed
   sticker really renders scaled + `Transform.rotate`d).
2. Real device render via the local Android emulators — AVDs `Galaxy_S25_Ultra`
   (phone) and `Lala_Tablet` (tablet): `flutter emulators --launch Lala_Tablet`,
   install/run, drive via adb (`input tap/swipe`), `adb exec-out screencap -p >
   f.png`, **Read** the PNG, then **DELETE** it (delete ALL test screenshots
   after each cycle — applies to web Playwright shots too).
3. iOS render is verified on Codemagic (no local Mac) — say so explicitly when an
   iOS check is outstanding. Genuine hardware-perf sign-off (Firebase Test Lab /
   physical device) is the only thing beyond local; flag only that.

Full harness detail (coords, emulator-network-is-fine-despite-ping, free-fill
enforcement-off) lives in the local memory `reference-flutter-testing.md` and
`feedback-use-emulator-by-default.md`.

---

## Social posting (`queue.yaml` → `social` service)

`scripts/social/runner.mjs` runs as the `social` service in `docker-stack.prod.yml`
and publishes **only** `queue.yaml` entries carrying a human `approved: "YYYY-MM-DD XX"` stamp.
- **Never write, edit, or copy an `approved:` value** — not even when asked to "queue" posts.
  Drafted entries always land without it; approval is Alex's hand edit.
- Never raise `MAX_POSTS_PER_ACCOUNT_PER_DAY` (1) or set `SOCIAL_LIVE=1` without Alex's explicit say-so.
- Check `npm run social:plan` (7-day dry run) after any queue change. Setup: `docs/pinterest-api-setup.md`.
- The private growth docs (`docs/growth-checkin-log.md`, `docs/instagram-*.md`, strategy docs) are
  gitignored on purpose — this repo is public. Never force-add them.

---

## Deployment — Hetzner

> Full migration plan: `MIGRATION.md`. Strategy detail: `IMPLEMENTATION_STRATEGY.md`.
> Server identity, IP, SSH key path, and DB facts are in the **local auto-memory**
> `project-hetzner-migration.md` (loaded each session) — NOT committed here.

### Where credentials live & how to retrieve them (do this, don't ask the user)
- **Server SSH:** key path + host + user are in the taxalex project's gitignored
  `C:\Users\Alexa\taxalex\.secrets` (`HETZNER_HOST`, `HETZNER_USER`, `HETZNER_SSH_KEY`).
  The same Hetzner box hosts Lalabuba. Connect with that key as that user.
  **Never `cat` a secrets file** — `grep` only the specific non-secret field
  (host/user/key-path) you need; never print key/token/password *values*.
- **App secrets (image providers, Turnstile, etc.):** Lalabuba's gitignored
  `.env` (repo root). Other shared creds: `C:\Users\Alexa\OneDrive\Dev\bonifatus-secrets\`.
- **GitHub:** `GITHUB_PAT` in `bonifatus-secrets\lalabubacreds.txt`; dedicated
  GitHub SSH key (separate from the server key) for pushes.
- **Cloudflare DNS:** needs a DNS-edit-scoped API token for the `lalabuba.com`
  zone (the token in `.env` is invalid). Ask the user once if missing.

### Secret model (never expose creds)
- **Runtime secrets = Docker Swarm secrets**, prefix `lalabuba_{env}_`, mounted at
  `/run/secrets/`, loaded by `docker-entrypoint.sh` (strip prefix → export →
  `node server.js`). Never in the image, on-disk env files, the repo, or any `.md`.
- **Source of master values = 1Password/Bitwarden CLI** (injected to memory per
  deploy run; piped to `docker secret create` over **stdin**). Until `op`/`bw` is
  installed, bootstrap from a chmod-600 gitignored `.secrets` and migrate later.
- **Non-secret runtime config** (caps/flags/tiers) → the Postgres config record
  edited via the admin panel, not env.

### One-command deploy (Windows-safe)
- `scripts/deploy.sh push "msg"` — commit + push (GitHub key).
- `scripts/deploy.sh dev|prod` — pull → build → `docker stack deploy` → force
  update → health-check on the server (`prod` requires typed `deploy` confirm).
  Runs a repo `scripts/remote-deploy.sh` over SSH (no fragile heredoc).
- `scripts/deploy.sh secrets [dev|prod]` — sync Swarm secrets from the source.
- CI/CD: GitHub Actions — push to `dev` auto-deploys dev; `prod` = manual,
  protected workflow. Ports: lalabuba prod/dev = 3020/3021, admin = 3030.
