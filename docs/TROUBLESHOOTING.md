# Troubleshooting

| Symptom | Cause / fix |
|---|---|
| Backend: `Could not start any database` | MongoDB is not running and the in-memory fallback could not start. Start MongoDB, or set `MONGODB_URI` (Atlas). |
| Atlas: connection timeout | Add your IP under Network Access; check user/password; URL-encode special characters in the password. |
| `[Email] NOT configured` | Set `GMAIL_USER` and `GMAIL_APP_PASSWORD` (an App password, needs 2-Step Verification) and restart. Queued e-mails are released automatically. |
| Admin -> E-mail delivery shows `failed`, error `EAUTH` / 535 | Wrong App password, or a normal password was used. Create a new App password; then press *Retry*. |
| No OTP e-mail arrives | In development without Gmail the code is printed in the **backend console**. Otherwise check spam, and the e-mail delivery screen. |
| "Please wait ... resend" | 60-second resend cooldown (`OTP_RESEND_COOLDOWN_SECONDS`). |
| Signed out repeatedly / 403 on refresh | `CLIENT_ORIGIN` must contain the exact address in the browser bar (including port). Open the app through `http://localhost:5173`, not a different host name. |
| Citizen portal says "Reconnecting (checking every 10 s)" | The WebSocket is blocked or the backend is down. Updates still arrive by polling. Behind a proxy, enable WebSocket upgrade for `/socket.io`. |
| Photos rejected: "not configured" | Fill the three `CLOUDINARY_*` values. Max 5 MB, PNG/JPG/WebP. |
| `[ML] unavailable -> using fallback scoring` | The line states the reason (connection refused, timeout, HTTP status). Start `uvicorn app:app --host 127.0.0.1 --port 8000`. Check `GET /api/health`. |
| sklearn `InconsistentVersionWarning` | Run `python train_model.py` once in `ml-service` to rebuild the model with your installed version. |
| `npm install` fails | Use Node 18+. Delete `node_modules` and `package-lock.json` and retry. |
| Login says account locked | 5 wrong passwords lock the account for 15 minutes (`LOGIN_*`). Use *Forgot password* to unlock immediately. |
| Officer cannot open a complaint (404) | It is assigned to another officer. Admins can reassign. |
| Existing data after upgrading | Run `npm run migrate` (section 5 of the README). |
| Port already in use | Change `PORT` in `.env` (and the proxy target in `frontend/vite.config.js`), or stop the other process. |


## Database unreachable (MongoDB)
**What you see.** The server prints ONE line: `[DB] MongoDB is unreachable (...)`. E-mail sending, live priority updates and the sweeper pause (they skip quietly, no error spam) and the admin **System** tab shows a red banner. Signed-in users get "database temporarily unreachable" (HTTP 503), they are NOT signed out. When the connection returns the server prints ONE line `[DB] MongoDB connection restored` and everything resumes by itself. No data is lost: waiting e-mails stay queued.

**Checklist (most common first)**
1. **Atlas cluster paused or deleted.** Free (M0) clusters are paused after a period of inactivity. Open cloud.mongodb.com -> your project -> Database. If it says *Paused*, click *Resume*. If the cluster is gone, restore from a backup (`docs/BACKUP.md`) and update `MONGODB_URI`.
2. **Your IP is not allowed.** Atlas -> Network Access -> add your current IP (or the server's IP). A changed home or office IP is a very common cause.
3. **DNS or VPN problems with `mongodb+srv://`.** Errors like `querySrv ECONNREFUSED`, `querySrv ENOTFOUND _mongodb._tcp...` or `ETIMEOUT` mean the SRV/TXT DNS lookup failed (some routers, school/office networks and VPNs block it). Test: `nslookup -type=SRV _mongodb._tcp.<your-cluster-host>`.
4. **Use a non-SRV connection string.** Atlas -> Connect -> Drivers -> choose an older driver version (e.g. Node 2.2.12 or later) to get a `mongodb://host1:27017,host2:27017,host3:27017/...?ssl=true&replicaSet=...&authSource=admin` string. It needs no SRV lookup. Put it in `MONGODB_URI`.
5. **Switch DNS for a test.** Set the adapter's DNS to 1.1.1.1 / 8.8.8.8 (Windows: Network settings -> adapter -> IPv4 -> DNS; then `ipconfig /flushdns`). If it works, your normal DNS or VPN is the problem. Also try without the VPN.
6. **Password characters.** A password with `@ : / ?` must be URL-encoded in the connection string.
7. **Wrong database user / password.** Atlas -> Database Access.

In development, when MongoDB cannot be reached at start-up an in-memory database is used (data is lost on restart); the banner and pause logic only apply to a database that WAS connected.

## Weather / traffic data (live mode)
* **"unavailable ... keeping the last known value"** is printed once per outage and once on recovery. The complaint shows a *stale* badge with the data age. Check the key, the provider's status page and the daily budget (Admin -> System -> Weather and traffic data).
* **No `OPENWEATHER_API_KEY`:** rain shows "no rain data" (treated as 0). **No traffic key:** a rush-hour / road-type estimate is used and labelled as an estimate.
* **`TRAFFIC_PROVIDER=tomtom`** is not supported; the server warns and uses Mapbox (or the estimate if no token).
* Free keys can take up to a couple of hours to activate (OpenWeatherMap).


## Administrator cannot sign in (code step)
* **"We e-mailed a code" but nothing arrives:** check spam; check the server log for `[Email]` warnings; Admin -> System -> *Send a test e-mail*. In development (no e-mail configured) the code is printed in the server console.
* **503 "e-mail ... not configured / could not be sent" at sign-in:** e-mail is down or not set up. Fix `EMAIL_PROVIDER` / `SMTP_*` / `EMAIL_FROM` (see `docs/EMAIL_SETUP.md`).
* **Locked out completely:** set `ADMIN_LOGIN_OTP=false` in `.env`, restart, sign in with the password, repair e-mail, then set it back to `true` and restart. Do not leave it off.
* **"The code is invalid or has expired":** codes last 10 minutes, are single-use, and stop working after 5 wrong tries. Sign in again to get a new one.
* A suspicious sign-in? Admin -> **Login history** shows every step with IP and device.

## Photos
* "The image is damaged": the file is truncated or not a real JPEG/PNG/WebP (a renamed file, a partial upload). Re-export the photo from the phone gallery.
* A photo shows sideways: only the rotation flag of the original is kept; if a tool already stripped it, rotate the photo before uploading.


## OTP / verification codes are not sent on Render (503 errors)
* **Cause (most common):** Render's **free** web services block outbound SMTP (ports 25, 465, 587). Gmail and SMTP settings time out, the server answers **503 "We could not send the e-mail right now"** and no code is sent.
* **Check the Render log** for `[OTP] could not send the code: ETIMEDOUT` (or `ESOCKET`/`ECONNECTION`) and the startup line `[Email] Running on Render: its FREE plan blocks outbound SMTP`.
* **Fix:** use an HTTPS provider: `EMAIL_PROVIDER=brevo`, `BREVO_API_KEY`, `EMAIL_FROM` (a verified sender). See `docs/DEPLOY_FREE.md`. Then Admin -> System -> *Send a test e-mail to me*.
* **While you fix it:** `ADMIN_LOGIN_OTP=false` lets the admin sign in with the password only (turn it back on afterwards). New citizens still need e-mail to verify their address.
* **Brevo errors** are shown with the reason in the test result and the log (HTTP 400/401/403): `sender not valid` = `EMAIL_FROM` is not a verified sender; `401/403` = wrong or inactive API key.


## Map shows a big "Access blocked / App is not following the tile usage policy" picture (403)
* **Cause:** OpenStreetMap's tile servers refuse requests that do not say which website they come from (the HTTP `Referer`). The server's security header `Referrer-Policy` was `no-referrer` (the default of the `helmet` package), so the browser sent nothing and OSM answered 403. Per OSM's wiki the policy must be one of `strict-origin-when-cross-origin`, `origin`, `strict-origin` ... and **not** `no-referrer` or `same-origin`.
* **Fix (in v3.0 final):** `server.js` now sends `Referrer-Policy: strict-origin-when-cross-origin`, every map layer sets the same policy on its tile images, and the tile address is the plain `https://tile.openstreetmap.org/{z}/{x}/{y}.png` that OSM's policy asks for. After you redeploy, hard-refresh the page (Ctrl+Shift+R) so the browser does not reuse cached error tiles.
* **If it still happens:** use the map's layer button to switch to *Street (alternative)* or *Satellite* (Esri). Check in the browser (F12 -> Network -> a tile request -> Request Headers) that `Referer: https://your-site/` is present. For heavy public use, OSM's free tile servers are not meant for large traffic: use a tile provider with a key (MapTiler, Stadia, Mapbox...) instead.
