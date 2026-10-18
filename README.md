# DMWPS v3.0 - Dynamic Municipal Work Prioritization System

React (Vite) + Node/Express + MongoDB + FastAPI/scikit-learn, with real-time complaint notifications (portal + e-mail).

```
dmwps/
  backend/      Express API, Socket.IO, background jobs, tests      (port 5000)
  frontend/     React app                                          (port 5173 in development)
  ml-service/   FastAPI + Random Forest priority model + tests     (port 8000)
  dataset/      dmwps_dataset.csv (synthetic training data), live_data.csv (simulator log)
  docs/         API.md, FEATURES.md, TEST_REPORT.md, TROUBLESHOOTING.md, BACKUP.md
```
Three separate processes must run (ML service, backend, frontend). `start-all.bat` opens the three windows on Windows; on Mac/Linux use three terminals. **There is no single command that starts everything.**

## 1. Prerequisites
Node.js 18+ (22 recommended), Python 3.10+, and either local MongoDB Community **or** a free MongoDB Atlas cluster. (In development, if MongoDB is not reachable, the backend starts a temporary in-memory database; data is lost on restart.)

## 2. One-time setup
```bash
# ML service
cd ml-service
python -m venv venv
venv\Scripts\activate            # Windows        |  source venv/bin/activate   (Mac/Linux)
pip install -r requirements.txt

# Backend
cd ../backend
npm install
copy .env.example .env           # Mac/Linux: cp .env.example .env     -> then edit .env (section 3)

# Frontend
cd ../frontend
npm install
```

## 3. Configure `backend/.env`
| Setting | What to do |
|---|---|
| **MongoDB** `MONGODB_URI` | Local: leave `mongodb://localhost:27017/dmwps`. Atlas: Database -> Connect -> Drivers, copy the `mongodb+srv://...` string, put your DB user's password in it, and add your IP under Network Access. |
| **JWT secrets** `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET` | Two *different* long random strings: `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`. Optional in development, **required in production**. |
| **Gmail** `GMAIL_USER`, `GMAIL_APP_PASSWORD`, `EMAIL_FROM` | Turn on 2-Step Verification for the Google account, then create an *App password* at https://myaccount.google.com/apppasswords (16 characters; spaces are ignored). Use that, **not** your normal password. Gmail allows roughly 500 messages/day for personal accounts. |
| **Cloudinary** `CLOUDINARY_CLOUD_NAME/API_KEY/API_SECRET` | From https://console.cloudinary.com -> Dashboard. Without them, complaints that include a photo are rejected (complaints without photos still work). |
| `CLIENT_URL`, `CLIENT_ORIGIN` | The address people open in the browser (`http://localhost:5173` in development). Links inside e-mails use `CLIENT_URL`. |
| Policy | `ALLOW_RESUBMISSION`, `APPEALS_ENABLED` (+ `APPEAL_POLICY_TEXT`), `REOPEN_WINDOW_DAYS`, `AUTO_CLOSE_DAYS`, `SLA_*_HOURS`. Nothing is promised to citizens unless switched on here (for example, rejection e-mails mention an appeal **only** when `APPEALS_ENABLED=true`). |

**If Gmail is not configured** the system still works: notifications appear in the portal, e-mails wait in the queue marked "not configured" (the citizen portal and admin screen say so honestly), and in development the OTP codes for registration / password reset are **printed in the backend console**. They are released automatically once Gmail is configured and the backend restarted.

## 4. Run
```bash
cd ml-service && uvicorn app:app --host 127.0.0.1 --port 8000
cd backend    && npm start
cd frontend   && npm run dev          # open http://localhost:5173
```
Backend start-up should show `MongoDB connected`, `[Email] Gmail SMTP configured for ...`, and `[ML] connected to http://127.0.0.1:8000`.

There are **no demo accounts and no demo complaints**: nothing is created automatically, and the live-conditions switch never creates complaints. Create your administrator with `npm run create-admin -- you@example.com "Your Name" "StrongPassword1"` (or set `ADMIN_EMAIL` / `ADMIN_PASSWORD` once in `backend/.env`), register citizens with their own e-mail addresses, and create officers from the Admin portal. Older demo data is deleted automatically at start-up (or run `npm run remove-demo`).

## 5. Upgrading an existing database (from v1.x)
```bash
cd backend && npm run migrate
```
Marks existing accounts verified/active, gives existing complaints reference numbers, creates a "registered" timeline entry for each (no e-mails are sent for historical data), and builds indexes. It is safe to run repeatedly. Take a backup first (docs/BACKUP.md).

## 6. Production notes
- Set `NODE_ENV=production`, both JWT secrets, `MONGODB_URI`, `CLIENT_URL`, `CLIENT_ORIGIN`. Demo data is **never** created in any mode; make the first administrator with `npm run create-admin -- you@example.com "Your Name" "StrongPassword1"`.
- Build the frontend (`npm run build`) and serve it **from the same origin as the API** (reverse proxy `/api` and `/socket.io` to the backend, including WebSocket upgrade). The refresh-token cookie and Socket.IO assume same-origin.
- Use HTTPS (cookies are `Secure` in production). Run one backend instance, or several behind a proxy; the outbox, sweeper and jobs are safe on multiple instances, but Socket.IO would then need the Redis adapter (not included).
- `LIVE_UPDATES` is off by default. Even when on, it only changes rain/traffic and re-scores; it never creates complaints.

## 7. Tests
```bash
cd backend && npm test                                  # 54 tests, no database or network needed
cd ml-service && python -m unittest discover -s tests   # 5 tests
```
See docs/TEST_REPORT.md for exactly what was and was not verified.


## 8. v3.0 quick test (Phase 1)
1. `backend/.env`: add `OPENWEATHER_API_KEY`, `MAPBOX_TOKEN` (see `.env.example`). Without keys everything still works (simulator, estimate).
2. Sign in as admin -> **Queue**: the bar shows **SIMULATED**. Move the what-if sliders and press *Apply*: scores change within seconds; open a complaint -> **Why this priority**.
3. Press **Live data**: the bar shows **LIVE DATA**; Admin -> System -> *Weather and traffic data* lists the cached map cells.
4. Stop the ML service: scores stay, "ML service down" badge, one log line. Start it again: scores refresh.
5. Open a Completed complaint as admin: there is no *Reject* button; *Reopen* (reason) first.
6. Citizen: *Provide information* -> add up to 3 photos -> *Preview* -> *Send*: one card in the timeline for the citizen and the officer.
7. Stop MongoDB (or pause Atlas): one console message, red banner on Admin -> System; restore: one message, jobs resume.

Tests: `cd backend && npm test` (works on Node 18-22+, no `npm install` needed for the tests).

### v3.0 quick test (Phase 2)
1. Citizen A files "Road Damage" at a spot. Citizen B starts a Road Damage report at the same spot: the blue **Already reported nearby?** box appears -> *Add my support*. A's complaint shows "+1 supporter".
2. Admin -> Accounts: *Make senior* on an officer. Officer opens a complaint -> **Escalate** twice (senior, then admin); watch the alerts. Or wait: an overdue complaint escalates by itself.
3. Officer: open the duplicate -> **Merge as a duplicate** into the other one. B gets a notification/e-mail; B's list shows it under "Complaints I support".
4. Admin -> System: tick **Require an after-photo**; try *Mark resolved* without a photo (refused). With a photo, the citizen sees **Before / After** side by side.
5. Citizen rates a closed complaint 1-2 stars -> **Appeal this closure**; Admin -> **Appeals** -> Uphold or Reopen. Citizen sees the appeal status.
6. Citizen: **Withdraw complaint** (before work starts, reason required). **Download acknowledgment slip / closure note (PDF)**.
7. Admin -> **Officer performance**.

### v3.0 quick test (Phase 3)
1. **Admin code:** sign in as admin: after the password a code screen appears. In development with no e-mail the code is printed in the server console. Then Admin -> **Login history** shows both steps.
2. **E-mail:** configure `SMTP_*` / `EMAIL_FROM` (`docs/EMAIL_SETUP.md`), then Admin -> System -> **Send a test e-mail to me**.
3. **Privacy:** sign up as a citizen (consent box); Settings -> Privacy -> *Download my data*, *My recent sign-ins*, *Delete my account*. Admin -> **Privacy & data**: retention dry run, record a test breach incident (clocks start).
4. **Photos:** upload a phone photo; the stored copy has no GPS (check with an EXIF viewer).
5. **Monitoring:** open `/api/health/ready`; set `ERROR_WEBHOOK_URL` and trigger an error.

### Deployment documents
`docs/EMAIL_SETUP.md` (SPF/DKIM/DMARC) · `docs/STAGING_CHECKLIST.md` · `docs/PRIVACY_NOTICE.md` · `docs/BREACH_RESPONSE.md` · `docs/TROUBLESHOOTING.md` · `docs/TEST_REPORT.md` (what was and was not run) · `docs/CHANGES_v3.0.md`

### Free deployment
See **`docs/DEPLOY_FREE.md`** (Render + Atlas + Cloudinary + free SMTP, one service, `render.yaml` included) and `docs/STAGING_CHECKLIST.md`.
