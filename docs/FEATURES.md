# Feature summary (v2.0)

## Complaint notifications (citizen portal + e-mail)
Every state change goes through one service (`backend/services/lifecycle.js`) which, in one atomic database update, saves the new status, the staff audit entry and an *embedded outbox event*. The event is then turned into (1) a permanent timeline entry, (2) a portal notification, (3) a durable e-mail row, (4) a Socket.IO push. If any later step fails, the sweeper finishes it; the complaint update is never rolled back or lost.

| Event | Portal | E-mail | Notes |
|---|---|---|---|
| Registered | yes | **always** | Reference number `DMWPS-YYYY-NNNNNN`, track link, confirmation e-mail status shown to the citizen. Only sent after the complaint is saved. |
| Review started / completed | yes | optional | |
| **Rejected** | yes | **always** | Reason mandatory (10-500 chars, validated on the server). E-mail shows the reason, date/time, resubmission / appeal options *only if enabled in policy*, track link. |
| Assigned / reassigned | yes | **always** | Department, officer name (switch off with `SHOW_OFFICER_NAME=false`), date, next steps. |
| Assignment acknowledged | yes | no | |
| Work started, progress note, hold (reason), resumed | yes | optional | Progress notes are always citizen-visible; internal notes are separate and never shown. |
| Information requested | yes | **always** | Citizen replies (text + optional photo) from the portal. |
| Information provided | yes | no | |
| Escalated (manual or automatic SLA breach) | yes | optional | |
| Resolved | yes | **always** | Summary and optional photo evidence. |
| Closed (manual or auto after `AUTO_CLOSE_DAYS`) | yes | **always** | |
| Reopened | yes | **always** | Citizen within `REOPEN_WINDOW_DAYS`; rejected complaints only if appeals are enabled. |
| Feedback | yes | no | One 1-5 rating per citizen per complaint. |

"Always" e-mails cannot be switched off; "optional" ones follow the citizen's preference (Settings). E-mails are HTML + plain text, contain no passwords, OTPs or internal notes, and link to the portal (sign-in required, ownership checked).

**Delivery honesty:** each timeline entry shows `E-mail sent / queued / could not be sent / not set up / off by preference / portal only`. "Sent" means the mail server accepted it (SMTP cannot prove inbox delivery). Failures are retried with exponential back-off (30 s, 1 m, 2 m ... up to `EMAIL_MAX_ATTEMPTS`), then marked failed; admins can retry.

## Real-time citizen portal
Socket.IO with server-side authentication; rooms are assigned by the server from the signed-in user (`user:<id>`, `staff`), clients cannot subscribe to anything else. Live status, notification bell with unread count and history, read/unread, timeline, reconnect handling (every reconnect reloads from the database) and a polling fallback (`CLIENT_POLL_MS`, default 10 s) while the socket is down. The database is always the source of truth; duplicate pushes are de-duplicated by notification id.

## Authentication and authorization
Registration with e-mail OTP verification (6 digits, HMAC-hashed at rest, 10-minute expiry, 5 attempts, 60 s resend cooldown), login, logout, forgot/reset password, change password. Access token (15 min, kept in memory) + rotating refresh token (httpOnly cookie, stored hashed, reuse detection revokes the family). Generic responses prevent e-mail enumeration; constant-time password check; account lock after repeated failures; rate limits; suspension/deactivation take effect on the next request and drop sockets. Public sign-up always creates a citizen. Admin creates officers; administrators are created only with `npm run create-admin`.
Every API call checks ownership/role on the server: citizens see only their own complaints (404 for others), officers see their own assignments plus the unassigned inbox, admins everything.

## Officer portal
Priority queue with live updates, workload cards (assigned, awaiting acknowledgement, overdue, resolved in 30 days, average resolution time), filters/search/sort/CSV export, map, complaint view with server-validated workflow buttons (review, accept, reject with reason, assign-to-me, acknowledge, start work, progress note, hold, request information, escalate, resolve with photo, reopen), internal notes, nearby-complaint duplicate check, SLA countdown, "what the citizen has been told" with e-mail status.

## Admin portal
Everything above plus: assign/reassign to any officer, delete complaints (removes everything incl. Cloudinary images), accounts (search, filter, suspend/activate, create officers), e-mail delivery monitor with retry, audit log (paginated), analytics from real data (volume per day, status, type, workload, resolution time, ratings, overdue, busiest ~1 km grid cells), formula-safe CSV report, SLA targets editor, system health (database, ML, e-mail queue, sockets, background jobs).

## ML
The FastAPI/scikit-learn service is retained. Scoring now passes a DataFrame with the exact trained feature names/order (no scikit-learn warning), clips inputs to the training range, scores whole batches in one call, and fails start-up if the scaler and `FEATURES` ever disagree. If the ML service is down the backend uses a documented fallback formula, labels every prediction `scoredBy: ml | fallback`, and shows it in the UI. **ML priority only orders the queue; it never causes a rejection** (rejections always need a human-entered reason).

## Additional features beyond the brief
- Embedded-outbox + sweeper (no lost notifications after a crash) - tested by simulating a failed event write.
- Idempotency keys on every action and optimistic concurrency (two people acting at once: one wins, the other gets a clear 409).
- Duplicate-complaint hint (reports within 500 m), automatic SLA escalation, auto-close, reopen window.
- Admin-editable SLA targets; officer workload dashboard; audit log; CSV with formula-injection protection.
- Citizen profile/security settings, Hindi/Marathi/English labels (needs native-speaker review).
- Migration script, `create-admin`, production seed guard.

Not done (honest list): Redis adapter for multi-instance Socket.IO, SMS/push channels, document (non-image) uploads, full translation of staff screens, load testing, a browser end-to-end test suite.
