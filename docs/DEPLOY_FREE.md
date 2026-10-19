# Deploying for free (Render + MongoDB Atlas + Cloudinary + a free SMTP service)

**Honest summary first**
* This works as a **demo / pilot** on free services. It is **not** a good home for a real city service: a free Render service **sleeps after 15 minutes without visitors** and wakes in about a minute, and the background jobs (e-mails, priority re-scoring, automatic escalation) **only run while it is awake**. Render's own pages describe free instances as for previews and personal projects. Paying about **$7/month** for an always-on instance removes the sleeping.
* **You do not need Vercel.** The website and the API must share one address (login cookies are `SameSite=Lax`, the live updates use the same origin). Splitting the site onto Vercel and the API onto Render would need code changes (cookies, CORS, socket address) that I have **not** made or tested. This guide uses **one Render service** that serves both. Vercel Hobby is also meant for non-commercial use.
* I could not run `npm install`, a build, or a real deployment where I built this. Expect to fix small things on the first deploy and use `docs/STAGING_CHECKLIST.md`.

## What you need (all have free plans; check each site for current limits)
| Service | For | Notes |
|---|---|---|
| **MongoDB Atlas** M0 | database | free cluster (512 MB). It pauses after a long period of inactivity (see `TROUBLESHOOTING.md`). Allow access from anywhere (`0.0.0.0/0`) because Render's IP changes. |
| **Cloudinary** | photos | free plan |
| **Brevo** (or Resend) **HTTPS e-mail API** | admin codes + notifications | **Render's free plan blocks SMTP (ports 25/465/587), so Gmail/SMTP cannot work there.** Brevo's API uses HTTPS and is not blocked. **Without working e-mail administrators cannot sign in.** |
| **OpenWeatherMap** key, **Mapbox** token | rain / traffic (optional) | free; the system works without them (simulator / estimates) |
| **Render** | runs the app | free web service, 750 free hours a month for the whole workspace |
| **UptimeRobot** (optional) | keeps it awake | free monitor every 5 minutes on `/api/health/live` |

## E-mail on Render free: use the Brevo API (not Gmail/SMTP)
1. Sign up at brevo.com (free plan; check its current daily limit).
2. **Add and verify a sender:** Senders, Domains & Dedicated IPs -> Senders -> Add a sender (name + e-mail) -> open the verification message Brevo sends to that address and confirm. (Menu names may differ slightly.)
3. **Create an API key:** your name (top right) -> SMTP & API -> API Keys -> Generate a new API key. It starts with `xkeysib-`. Copy it once.
4. In Render -> Environment set: `EMAIL_PROVIDER=brevo`, `BREVO_API_KEY=<the key>`, `EMAIL_FROM=DMWPS <the-address-you-verified>`. The address **must** be the verified sender, otherwise Brevo refuses the mail.
5. Redeploy, open **System -> Send a test e-mail to me**. If it fails, the message names the reason (for example "sender not valid").
A Gmail address as sender can work for a test, but Brevo may ask you to authenticate a domain and such mail often lands in spam. For real use, verify your own domain in Brevo (`docs/EMAIL_SETUP.md`). Resend works the same way (`EMAIL_PROVIDER=resend`, `RESEND_API_KEY`, a verified domain).

## Steps
1. **Put the project on GitHub** (private repository is fine). Do **not** commit a `.env` file.
2. **Atlas:** create an M0 cluster -> Database Access: create a user -> Network Access: allow `0.0.0.0/0` -> Connect -> Drivers: copy the connection string (replace `<password>`; URL-encode special characters).
3. **Create the first administrator** from **your own computer** (Render's free plan has no shell):
   ```
   cd backend
   npm install
   set MONGODB_URI=<your Atlas string>        (Windows)   |   export MONGODB_URI=...   (Mac/Linux)
   npm run create-admin -- you@yourdomain.in "Your Name" "StrongPassword1"
   ```
   The admin must use an e-mail address **only they can read**: the sign-in code goes there.
4. **Render:** New -> **Blueprint** -> select the repository (it reads `render.yaml`). Fill the secret values it asks for (`MONGODB_URI`, Cloudinary, `BREVO_API_KEY`, `EMAIL_FROM`, keys). Leave `CLIENT_URL` empty for now. Deploy.
5. When the first deploy finishes, copy the service address (`https://dmwps-xxxx.onrender.com`), set **`CLIENT_URL`** to exactly that (no trailing slash), save: Render redeploys.
6. **Open the address.** Sign in as the administrator: password, then the code from your e-mail. Then **System -> Send a test e-mail to me**.
7. **Optional keep-alive:** UptimeRobot -> new HTTP monitor -> `https://<your service>/api/health/live`, every 5 minutes. A free service that is always awake uses about 744 of the 750 free hours, so **do not add a second always-on free service** (all your free services are suspended until next month if the hours run out).
8. **Rain / traffic:** set `OPENWEATHER_API_KEY` and `MAPBOX_TOKEN`, then in the portal choose **Live data** (Queue page, admin). Check Admin -> System -> "Weather and traffic data".

## About the ML service
The Python ML service is **not** deployed on the free plan (a second always-on service would burn the shared 750 hours, and every retry would wake it). `ML_DISABLED=true` makes the **documented fallback formula** the normal scorer: it uses the same inputs (severity, location, rain, traffic...) and complaints show "fallback scoring". You lose the trained model's judgement, not the priority engine, the rules, escalation or alerts. If you later pay for hosting, deploy `ml-service/` as a second service, set `ML_URL=<its address>` and remove `ML_DISABLED`.

## Things that behave differently on free hosting
* **First visit after sleep takes about a minute.** E-mails queue and are sent when it wakes (nothing is lost). Escalation / re-scoring pause while asleep.
* **No disk:** nothing important is stored on the server (photos are on Cloudinary, data in Atlas). `dataset/live_data.csv` (the research log) is lost on restart; that is harmless.
* **Live updates (Socket.IO)** use WebSockets with a fallback to polling, and the screens also refresh by polling every few seconds, so they keep working if WebSockets are unavailable.
* Render may restart a free service at any time; the app recovers by itself.

## After it is up
Work through `docs/STAGING_CHECKLIST.md` (e-mail test, admin code, photo upload, privacy pages, a database-outage drill). For real public use, move to a paid instance and set up the uptime monitor and error webhook.
