# Staging / go-live checklist

Do this on a **staging copy** (own database, own keys, own domain such as `staging.yourdomain.in`) first. Tick every line; write down anything that fails.

## Secrets and configuration
- [ ] `NODE_ENV=production`; `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET` are two different random values of 32+ characters (the server refuses to start in production otherwise)
- [ ] `MONGODB_URI` points to a real Atlas cluster (not the in-memory fallback); network access limited; automatic backups on (`docs/BACKUP.md`)
- [ ] `CLIENT_URL` (and `CLIENT_ORIGIN` if you list several) are exactly the site address, HTTPS only, no trailing slash
- [ ] `ADMIN_LOGIN_OTP=true`, `BACKGROUND_JOBS=true`
- [ ] E-mail: `EMAIL_PROVIDER=smtp`, `EMAIL_FROM` on your domain, SPF/DKIM/DMARC pass (`docs/EMAIL_SETUP.md`); **test e-mail from the System page arrives**
- [ ] `OPENWEATHER_API_KEY` and `MAPBOX_TOKEN` set (or you accept the estimate / "no rain data"); `DATA_SOURCE` chosen
- [ ] Cloudinary keys set; ML service reachable (`ML_URL`), or `ML_DISABLED=true` if you run without it (scores are then labelled "fallback")
- [ ] `PRIVACY_CONTROLLER_NAME`, `PRIVACY_CONTACT_EMAIL`, `GRIEVANCE_OFFICER` set; the privacy notice reviewed by your legal adviser
- [ ] No demo accounts: the System page shows 0 demo accounts and 0 demo complaints; change/remove any seed admin password

## Monitoring
- [ ] Uptime monitor on `https://<site>/api/health/ready` (alert on non-200) and, optionally, `/api/health/live`
- [ ] `ERROR_WEBHOOK_URL` (or `SENTRY_DSN`) set; trigger a test error and confirm the message arrives with no e-mail addresses or tokens in it
- [ ] Logs are kept somewhere (process manager / host) and someone is responsible for reading them
- [ ] Atlas alerts on; billing/quota alerts on for Cloudinary, e-mail provider, weather and traffic APIs

## Functional walk-through (use real phones too)
- [ ] Citizen: register (consent box), verify e-mail, file a complaint with a photo, see the acknowledgment PDF
- [ ] Administrator: password **then e-mailed code**; wrong code is refused; Login history shows both steps
- [ ] Officer flow: assign, work, resolve (after-photo if required), citizen sees before/after and rates; closure PDF
- [ ] Duplicate: second citizen sees the nearby box and adds support; merge notifies supporters
- [ ] Appeal after a 1-2 star rating; admin upholds or reopens
- [ ] Priority: Simulator labelled SIMULATED; Live data shows cells with ages; stop the ML service -> "stale" badge and one log line; start it again
- [ ] Database outage drill: pause the Atlas cluster -> red banner, one log line, no sign-outs; resume -> recovery line
- [ ] Privacy: download my data; delete a test account; retention dry run; breach register entry starts the clocks
- [ ] Photo with GPS (a phone photo) uploaded: the stored copy has no location (check with an EXIF viewer on the downloaded file)

## Security
- [ ] HTTPS everywhere (HSTS from your proxy), only ports 80/443 open; MongoDB and the ML service are NOT public
- [ ] Rate limits are on (default); the server trusts exactly ONE reverse-proxy hop in production (`trust proxy = 1`); if you have two (CDN + proxy) adjust it in `server.js`, otherwise Login history shows the proxy's IP and rate limits are shared
- [ ] Admin accounts: few, each with a unique e-mail only that person can read
- [ ] Dependency check: `npm audit` in backend and frontend; update anything high/critical
- [ ] A backup restore was actually tried once

## Go / no-go
Go live only when every box is ticked, one person has signed off, and you have a rollback plan (previous build + database backup).
