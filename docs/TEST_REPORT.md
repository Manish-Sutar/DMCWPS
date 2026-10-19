# Test report (v3.0)

**Final status (after Phase 3): backend 162 tests, 162 pass; ML service 6 pass (with stand-ins for FastAPI/pydantic); frontend: all 20 `.jsx` files parse and a second TypeScript pass finds no undefined names or missing imports.** What was NOT run is listed per phase below and in "Before you deploy".

Written to be honest: only things that were actually executed are listed as executed.

## Phase 1 (priority engine, reject rule, reply card, database outage)

### Executed and PASSED (in this build environment)
* **Backend unit + integration tests: 112 tests, 112 pass** (`cd backend && npm test`; was 68 before v3.0). New in Phase 1: 44 tests in `priority.test.js` (pure rules, parsers, config), `engine.test.js` (engine, cache, outages, decision 3, reply card) and `dashboard.test.js` (HTTP + role checks + every module loads).
* **ML service: 6 tests pass** (`python -m unittest`), including the new per-complaint-conditions test. FastAPI and pydantic are NOT installed here, so these ran against two tiny throw-away stand-ins for `fastapi` and `pydantic` (kept outside the project). Real FastAPI request validation was therefore not exercised.
* **Frontend: all 16 `.jsx` files parse** (esbuild syntax check, `esbuild --loader:.jsx=jsx`). This is a SYNTAX check only.

### What the new tests prove
* Rain and traffic are fetched **once per ~3 km cell per interval**, however many complaints are in the cell; reading the cache is free; refresh happens only after the interval.
* A failing provider keeps the **last known value**, marks it **stale**, logs **once per outage and once on recovery**; the API key never appears in logs. A daily call budget stops further calls.
* No traffic key -> the rush-hour / road-type estimate is used (always a value). TomTom is not supported.
* Re-scoring touches **only complaints whose inputs changed** (verified by counting ML calls), full pass re-checks all; changes are **logged only when meaningful** (>= 5 points or a level change); Critical alerts reach the assigned officer or the unassigned inbox, are saved once (live) or on-screen only (simulator); hysteresis stops flip-flopping.
* ML service down: last known score kept, flagged stale, one log line; retried every 30 s and refreshed when it returns (a real bug of mine, found by the test, is fixed: stale scores were never retried).
* The engine **never creates complaints, changes a status, writes an event or sends e-mail** (state snapshot compared before/after, plus a static source check).
* Decision 3: admin reject is refused for Completed/Closed (409 with a "reopen first" message); reopen needs a reason and is audit-logged; then reject works; bulk reject reports the refused ones.
* Reply card: text + up to 3 photos produce **one** timeline event with author/time/text/images, identical data for citizen and officer views; a 4th photo, a bad file or empty text is rejected **before anything is uploaded**.
* Database down: engine tick and jobs skip, **one** message when it drops and **one** on recovery; protected routes answer 503 `DB_DOWN` instead of a misleading 401.

### NOT run (needs things that are unavailable here): please verify on your machine
* **Real MongoDB** (all DB tests use an in-memory fake; real Mongoose/index/`$push $slice` behaviour is not exercised). **Real Express, Socket.IO, Mongoose, Cloudinary, Nodemailer, Vite build, a browser.** No UI was rendered or clicked.
* **OpenWeatherMap, Mapbox, HERE were never called.** The parsers follow the providers' documentation (Mapbox `driving-traffic` `congestion_numeric`, OpenWeather 5-day/3-hour forecast, HERE flow v7 `jamFactor`) and are tested against hand-written fixtures only. Run with real keys and look at Admin -> System -> "Weather and traffic data".
* The traffic measure is a ~1.3 km probe route through each cell centre, i.e. "traffic around the area", not exactly at the complaint's spot.
* Gmail / e-mail delivery; the ML model with real data under the new per-item conditions.

### Found after the first Render deploy (reported by the project owner)
* **No OTP / e-mail on Render free (HTTP 503).** My deployment guide told you to use Gmail/SMTP, but Render's free plan blocks outbound SMTP (ports 25/465/587; confirmed in Render's changelog and support answers). That was my mistake. Fix: new HTTPS providers `EMAIL_PROVIDER=brevo` / `resend` (tests check URL, headers, body, and that the API key never appears in errors), a start-up warning when running on Render with SMTP/Gmail, `render.yaml` and the guides updated. **Not verified:** a real send through Brevo (no network here); the request format follows Brevo's published API.
* **Map showed OpenStreetMap's "Access blocked (403)" tile after deploy.** Cause confirmed against OSM's wiki and forum: my security header sent `Referrer-Policy: no-referrer`, and OSM blocks tile requests without a Referer. Fixed (policy `strict-origin-when-cross-origin` on the server and on every tile layer, the plain tile URL, CSP entry, an alternative street layer) and covered by a test that checks the configuration. **Not verified in a browser:** whether tiles now load on your deployed site.
* **Mobile layout.** Reworked for phones: 16px inputs (no iPhone zoom), 44px touch targets, scrolling tab bars, tables shown as cards (10 tables), full-width filters, sticky Close bar in detail dialogs, toasts and dropdowns that fit small screens, safe-area padding. **Verified:** CSS parses, all JSX parses with no undefined names, the table-label logic runs on a fake DOM. **NOT verified: no browser or phone was available, so nothing was seen on a real screen.** Please test on a phone and send me screenshots of anything that looks wrong.

### Found and fixed while testing
* **My own tests were appending rows to your research file `dataset/live_data.csv`** (the fake ML service counted as real ML). I restored the file from your original upload (identical checksum), made the path configurable (`LIVE_DATA_FILE`), pointed all tests at a temp file, and added a test that fails if the real file changes size. Your copy should have exactly 32,383 lines (the original). I also replaced the file inside the earlier `dmwps-v3.0-phase1.zip` and `-phase2.zip` with the original, but if you extracted either of them **before** this correction, restore `dataset/live_data.csv` from your own original upload (about 800 test rows were appended).
* Stale ML scores were never retried (signature unchanged) -> fixed with a 30 s back-off retry.
* `node --test tests/` fails on Node 22 (a directory is no longer accepted) -> `npm test` now uses `tests/run-all.js`.
* The automatic start-up demo cleanup also deleted complaints of ANY placeholder-address citizen (e.g. a developer using `x@example.com`); it is now limited to the three built-in demo accounts and flagged/simulated data. The admin's explicit "purge demo data" button keeps the broader filter.

## Phase 2 (appeals, duplicates, escalation, withdraw, after-photo, performance, PDFs)

### Executed and PASSED
* **Backend: 128 tests, 128 pass** (Phase 2 adds 16 in `phase2.test.js`; 2 older expectations were updated on purpose: senior officers now see what is escalated to them, and staff now have a `merge` action).
* **ML service: 6 pass** (same stand-in caveat as Phase 1). **Frontend: all 18 `.jsx` files parse** (syntax check only).
* Proven by tests: withdraw only before work starts (and from Info Requested only if work had not started); appeal needs a Poor rating, a Closed complaint, the window, one appeal, the owner; admin uphold/reopen updates the appeal record, the complaint, the timeline and notifies the citizen; reopening restarts the clock and resets escalation.
* Merge: duplicate -> Merged, reporter + all supporters moved to the survivor without duplicates, **all notified (portal + queued e-mail)**, cannot merge into a closed/merged complaint; supporters do NOT receive progress notes or anyone's reply text.
* Escalation: overdue -> senior (least-loaded, department first, alerted, can see it) -> after the wait -> administrator; nothing beyond; waiting for the citizen pauses the clock; no senior configured -> administrator; an officer cannot skip the senior.
* After-photo: refused without a photo for officers **and admins** when the setting is on; works with one; before and after are both available.
* Officer performance maths, duplicate ranking (no reporter identity leaked), due-date rules (never later).
* **PDFs**: generated files pass `qpdf --check`, and `pdftotext` finds the reference number, expected-by date and names.

### NOT run / known limits
* Same as Phase 1: no real MongoDB (the `$geoWithin` duplicate search and unique indexes were exercised only on the in-memory fake; make sure the `location` 2dsphere index exists on your database, the staff "nearby" feature already depends on it), no browser, no Express, no real e-mail.
* **PDF text is Latin-1 only.** Marathi/Hindi text (for example in an address) prints as `?`, or as "(text in another script - see the portal)" when most of a field is non-Latin. The portal shows every language correctly. If you need Devanagari in PDFs, a font-embedding library is required (I did not add one because I could not install or test it here).
* Supporter e-mails link to the portal; a supporter opens a limited status view, not the full complaint.
* UI for Phase 2 (duplicate panel, appeals tab, merge form, before/after, withdraw/appeal forms) is syntax-checked only; please click through it.

## Phase 3 (admin OTP, privacy, photo safety, e-mail provider, monitoring)

### Executed and PASSED
* **Backend: 162 tests, 162 pass** (Phase 3 adds 34: `adminLogin` 8, `emailProvider` 5, `photoSafety` 7, `monitoring` 4, `privacy` 8, plus a JWT-secret config test).
* **Admin OTP:** a correct password alone returns 202 with **no token and no refresh session**; the right code signs in once; a wrong code fails, the right code stops working after 5 wrong guesses, nothing works without the password step; a wrong password never sends a code; citizens/officers still sign in with the password only; if the mail cannot be sent the answer is 503 and no token; the emergency switch parses. Login history records every step with reason/IP/device, admins read all, others get 403, a person sees only their own.
* **Privacy:** consent is required to register (no account is created without it) and the accepted version is stored; old citizens get `needsConsent`; the data export contains the person's own data and none of another person's, no staff notes, no password hash; account deletion needs the password and `DELETE`, staff cannot self-delete, and after deletion the user, notifications, e-mail log, sign-ins, tokens, supports, photos (storage delete called), replies and names in the audit trail are gone while the work record stays anonymised and open work continues; retention dry run deletes nothing, the real sweep removes only closed complaints older than the limit with everything attached, keeps open/recent ones and waiting e-mails, and is off by default; breach clocks (6 h / 72 h, overdue flags) and the admin-only register.
* **Photo safety on real images** (generated with Pillow; they genuinely contain EXIF GPS + rotation, PNG text/EXIF chunks, WebP EXIF + XMP): GPS and metadata are gone after sanitising, the JPEG image data is byte-for-byte identical, only the rotation flag stays, progressive JPEGs work, data appended after the image is cut off, truncated/corrupt/renamed/SVG files are refused, and the bytes handed to the storage service are the cleaned ones.
* **E-mail provider:** defaults, required settings and warnings (missing `EMAIL_FROM`, free-mail sender), port 465 vs 587 + STARTTLS, DKIM completeness, Reply-To, and the test e-mail goes only to the admin's own address.
* **Monitoring:** reports are redacted (e-mails, tokens, database URLs), de-duplicated (5 min), capped (30/hour) and can never throw.
* A stricter frontend check (TypeScript compiler, undefined names) was added after I noticed that my syntax check could not catch a **missing import**: it found one real bug I had introduced in `Profile.jsx` (the Settings dialog would have crashed). Fixed.

### NOT run / limits (please read before deploying)
* **Real e-mail delivery, real SMTP, DKIM signing, Sentry** were never exercised (no network; `@sentry/node` not installed). The transport options are unit-tested; nothing was sent. Do the steps in `docs/EMAIL_SETUP.md` and `docs/STAGING_CHECKLIST.md`.
* **Health endpoints and `/api/client-errors`** live in `server.js`, which cannot be started here (no Express). They are checked by reading the source and by testing the pieces they call, not by an HTTP request.
* **Photos:** the fixtures are tiny. Real phone photos (embedded thumbnails, multi-picture MPF data, CMYK/arithmetic JPEG, animated WebP) were not tested; unusual files may be refused as "damaged" rather than cleaned. Test with a few real photos from your own phones.
* **Real MongoDB** semantics (account deletion's multi-collection updates, TTL index for login history, `updateMany` on nested fields) ran only on the in-memory fake.
* **Legal:** the privacy notice and breach checklist are templates. Dates (DPDP Rules breach provisions expected to apply from May 2027; CERT-In 6-hour rule) come from public sources I read while building; confirm with your legal adviser.
* No browser or UI was run.

## Hosting changes (after Phase 3) and what is unverified
* Added: the server serves `frontend/dist` (single service), a Content-Security-Policy that allows Cloudinary photos and OSM/Esri map tiles (the default helmet policy would have blocked them once the page is served by Express), `ML_DISABLED` (fallback scoring as the normal mode: tested, no ML calls, no "down" state, stable), `render.yaml`, `docs/DEPLOY_FREE.md`. Backend tests: **164 pass**.
* **Not verified:** a real `npm run build`, a real Render deploy, the CSP in a real browser (if a map or photo does not load, the browser console names the blocked address: add it in `server.js`), Atlas from Render, Render free-tier behaviour (read from Render's documentation, not tried).

## Before you deploy (short list)
1. Run `npm install` in `backend/` and `frontend/` (I could not), then `npm test` and `npm run build`; fix anything that appears.
2. Set up e-mail first (administrators cannot sign in without it): `docs/EMAIL_SETUP.md`.
3. Work through `docs/STAGING_CHECKLIST.md` on a staging copy.

---
# Earlier reports (v2.x)

Produced in a sandbox with **no internet access**: `npm install` and `pip install` could not download anything, so there was no MongoDB, no Express/Mongoose/Socket.IO/Nodemailer packages, no SMTP, no Cloudinary and no browser. The results below say exactly what that did and did not allow. Node v22, Python 3 with scikit-learn.

## Executed and PASSED
| Check | Result |
|---|---|
| Backend automated tests (`cd backend && npm test`, Node's built-in runner) | **54 / 54 passed** |
| ML scoring tests (`ml-service`, real scikit-learn model, FastAPI stubbed) | **5 / 5 passed**, warnings treated as errors (no StandardScaler feature-name warning) |
| Syntax check of every backend `.js` and every frontend `.jsx` | all files parse |
| Static analysis (TypeScript in `checkJs` mode) of backend and frontend | no undefined identifiers, no unused imports/variables; remaining output was only JavaScript prop-typing noise. A deliberately planted bug was detected, so the checker was really running |
| Mutation checks (rejection reason requirement removed; notification creation removed) | tests failed as they should (2 and 8 failures), then passed again once restored |

What the 54 backend tests cover (against in-memory fakes of the database models, `nodemailer` and Cloudinary, running the **real** service and route code):
- `stateMachine` (9): every legal and illegal transition, role rules, mandatory reasons, hold/info-request resume, reopen and appeal policy, escalation.
- `pure` (13): notification policy for all 18 event types, rejection e-mail content (reason, policy-driven options, no invented appeal), officer-name privacy, e-mail preferences, HTML escaping, no secrets in e-mails, back-off maths, OTP (hash, expiry, attempts, cooldown), access rules, socket rooms, citizen-view leak test, CSV formula safety.
- `pipeline` (14): reference numbers; registration creates one timeline entry, one notification, one e-mail row even if processed twice; full life-cycle; rejection blocked without a reason and notified with one; hold/resume and information request/reply; escalation once; reopening; authorization (citizens, other officers, admins); simultaneous conflicting actions (one wins, one gets 409); idempotency keys; **crash safety** (event write fails -> state kept -> sweeper delivers exactly once); reprocessing never duplicates; optional-e-mail preference; feedback rules.
- `outbox` (6): successful send, retries with back-off then "failed" after the maximum, stored errors contain no credentials/tokens/addresses, recovery after transient failure sends exactly once, rows stuck in "sending" are recovered, "not configured" is never reported as sent.
- `routes` (12): all route modules load; the real `protect`/`role` middleware: no/bad token, suspended account, citizens blocked from staff endpoints, 404 for other people's complaints, officers limited to own + unassigned, rejection without reason -> HTTP 400, admin-only delete (removes events/notifications/e-mails), notification scoping and mark-read, admin areas closed to officers, self-suspension blocked and suspension immediate, CSV formula neutralisation.

## NOT run (needs things that were unavailable) - please verify on your machine
- `npm install`, `vite build`, the React UI in a browser (no rendering, no clicking was possible; the frontend was only parsed and statically checked).
- Real MongoDB / Atlas: Mongoose schema casting, unique and 2dsphere indexes, aggregation pipelines (analytics, audit), the `$geoWithin` nearby search, `syncIndexes`, `npm run migrate`, `npm run create-admin`.
- Real Gmail SMTP delivery and App-password authentication; real Cloudinary uploads.
- Real Socket.IO handshake, rooms, token-expiry disconnect and reconnection; WebSocket proxying through Vite.
- Registration/OTP/login/refresh/logout/password-reset **route handlers** (the OTP, token and rate-limit logic is unit-tested, the HTTP flow with real `bcryptjs`/`jsonwebtoken`/cookies was not run).
- FastAPI/uvicorn serving (scoring code was tested directly), load/performance testing, penetration testing, accessibility audit with assistive technology, Hindi/Marathi language review.

## Things found and fixed while testing (for transparency)
Mongoose "type" field cast error in the activity log (reported by you earlier); fake-store bugs in my own test harness (date cloning, missing `save()/deleteOne()`, middleware not awaited); `$nearSphere` + `$or` incompatibility replaced by `$geoWithin`; Socket.IO does not auto-reconnect after a server-initiated disconnect (explicit reconnect added); demo accounts with a known password would have been created in production (now blocked; use `create-admin`).

## Honest risk statement
The most likely first-run problems are integration details that only a real database/browser reveals (for example an index option or a UI layout glitch), not the business rules, which are covered above. If something fails, send the backend console output or browser console message and it can be fixed quickly.


## v2.1 addendum
Logic tests: 68 pass (14 new: placeholder addresses, admin block/mute/pause, address change, send-time checks, admin reject from every status, no demo seeding or simulator complaints). JSX and backend files pass syntax checks. NOT run: front-end build, browser, real MongoDB, real Gmail, `npm install`.
