# API reference (all paths start with `/api`; JSON unless noted)

Auth: `Authorization: Bearer <access token>` (15 min). The refresh token is an httpOnly cookie (`dmwps_rt`, path `/api/auth`). Errors: `{ "message": "...", "code"?: "..." }`. Lists are paginated: `{ items, total, page, pages }`. State-changing action endpoints accept an `Idempotency-Key` header.

## Public
| Method / path | Purpose |
|---|---|
| `GET /health` | `{ ok, database, ml:{available}, email:{configured} }` |
| `GET /config` | Poll interval, SLA hours, public policy flags |

## Auth (`/auth`)
| | |
|---|---|
| `POST /register` `{name,email,password}` | Always creates a **citizen**; sends an OTP. Same 202 response whether or not the address exists. |
| `POST /verify-email` `{email,otp}` | Marks verified and signs in -> `{token,user}` |
| `POST /resend-otp` `{email,purpose:'verify'|'reset'}` | 60 s cooldown; generic response |
| `POST /login` `{email,password}` | 401 generic error; 403 `EMAIL_NOT_VERIFIED` / `ACCOUNT_INACTIVE`; 429 when locked |
| `POST /refresh` | Rotates the refresh cookie -> `{token,user}` (origin-checked) |
| `POST /logout` | Revokes the refresh token |
| `POST /forgot-password` `{email}` / `POST /reset-password` `{email,otp,password}` | Reset signs out all devices |
| `GET /me`, `PATCH /me` `{name, prefs:{emailOptionalUpdates,language}}`, `POST /change-password` `{currentPassword,newPassword}` | |

## Citizen complaints (`/complaints`, role citizen)
| | |
|---|---|
| `POST /` (multipart: `workType, severity, description, address, latitude, longitude, emergencyRoute, trafficImpact, image?`) | Registers; returns `referenceNo`, `prediction`, `emailStatus` |
| `GET /mine?page&limit&q&status` | Own complaints only (whitelisted fields) |
| `GET /mine/:id` | `{complaint, timeline[], feedback, infoRequest}`; each timeline entry has `email: sent|pending|failed|not_configured|off_by_preference|portal_only` |
| `POST /mine/:id/actions/provide_info` (multipart `text`, `image?`) | Only while status is *Info Requested* |
| `POST /mine/:id/actions/reopen` `{reason}` | Within the reopen window (or *Rejected* when appeals are enabled) |
| `POST /mine/:id/actions/feedback` `{rating 1-5, comment?}` | After resolution; once per complaint |

## Notifications (`/notifications`, any signed-in user, own only)
`GET /?page&limit&unread=1` · `GET /unread-count` · `POST /read` `{ids:[...]}` or `{all:true}`

## Staff (`/complaints`, roles officer/admin)
| | |
|---|---|
| `GET /queue` | Open complaints sorted by priority. Officers: own + unassigned. Admin: all. |
| `GET /closed?page&limit` | Completed / closed / rejected |
| `GET /:id` | Full view + `timeline`, `actions` (what *you* may do now), nearby complaints. Another officer's complaint returns 404. |
| `POST /:id/actions/:action` | `start_review, accept, reject{reason}, assign{officerId?,department?,team?,reason?}, acknowledge, start_work, progress{note}, hold{reason}, resume, request_info{message}, escalate{reason}, resolve{summary,image?}, close, reopen{reason}` (multipart or form fields). 409 when the status changed meanwhile or the transition is illegal; 400 on missing/short text. |
| `POST /:id/notes` `{text}` | Internal note (never shown to citizens) |
| `DELETE /:id` | **Admin only**; removes complaint, events, notifications, e-mails, work order, feedback, images |

## Dashboard (`/dashboard`, officer/admin)
`GET /conditions` · `GET /live` · `GET /stats` · `GET /my-stats` (officer workload) · admin only: `POST /update-conditions`, `POST /live`

## Admin (`/admin`, admin only)
`GET /users`, `POST /users` (officer), `PATCH /users/:id` · `GET /notifications`, `POST /notifications/:id/retry` · `GET /audit` · `GET /analytics` · `GET /report.csv` · `GET /settings`, `PUT /settings/sla` · `GET /health` · `GET /work/officers`

## Socket.IO
Connect with `auth: { token: <access token> }`. Server -> client: `notification:new {id,eventId,complaintId,referenceNo,type,title,body,at}`, `complaint:update {complaintId,status,eventId,at}` (citizens); `queue:changed`, `priority:update {at,dataSource,simulated,count,ids}`, `priority:critical {complaintId,referenceNo,score,simulated,message}` (staff; ids only, no complaint data; Critical alerts go to the assigned officer's room, or to all staff when unassigned). Clients cannot join rooms; reconnect and re-fetch from REST.

## Complaint statuses
`Pending -> Under Review -> Reviewed -> Assigned -> In Progress -> Completed -> Closed`; side states `On Hold`, `Info Requested` (both return to the previous status), `Rejected`, `Reopened` (goes back to assignment). Defined once in `backend/lib/stateMachine.js`.


## v3.0 Phase 1 additions
| Method | Path | Who | Notes |
|---|---|---|---|
| GET | `/api/dashboard/priority` (alias `/conditions`) | staff | data source, SIMULATED/LIVE label, simulator values, engine status |
| PUT | `/api/dashboard/priority-settings` | admin | `{dataSource: "simulator"\|"live", drift?: bool}` |
| POST | `/api/dashboard/update-conditions` | admin | `{rainMm 0-100, trafficIndex 0-100}`; 409 unless the data source is Simulator |
| POST | `/api/dashboard/recalculate` | admin | full re-score pass now |
| GET | `/api/dashboard/data-sources` | admin | cached cells, provider health, daily API budget |
| GET/POST | `/api/dashboard/alerts`, `/alerts/read` | staff | Critical alerts (officer's own + the unassigned inbox) |
| GET | `/api/complaints/:id` | staff | `analysis.priority` = why-this-priority panel (risk, rain, traffic, data age, stale, components, recent changes) |
| POST | `/api/complaints/mine/:id/actions/provide_info` | citizen | multipart: `text` + up to 3 `images`; becomes ONE timeline card (`event.reply`) |
| POST | `/api/complaints` | citizen | new optional field `roadType` = main / collector / local |
| GET | `/api/health` | public | 503 + `database:"disconnected"` while MongoDB is down; every authenticated route answers 503 `DB_DOWN` meanwhile (not 401) |

Rule change: `reject` by an admin is refused (409) for Completed and Closed complaints. Reopen first (`reopen`, reason >= 10 chars), then reject.

## v3.0 Phase 2 additions
| Method | Path | Who | Notes |
|---|---|---|---|
| GET | `/api/complaints/nearby?lat&lng&workType` | citizen | open complaints of the same type within 200 m (no reporter details), with `supportCount`, `mine`, `supported` |
| POST | `/api/complaints/support/:id` | citizen | add support instead of filing again (409 own / already / closed; max 20 per day) |
| GET | `/api/complaints/supported`, `/supported/:id` | citizen | complaints I support: status + milestone titles only |
| POST | `/api/complaints/mine/:id/actions/withdraw` | citizen | `{reason}` >= 10 chars, only before work starts |
| POST | `/api/complaints/mine/:id/actions/appeal` | citizen | `{reason}`; needs a rating of 1-2 on a Closed complaint, once, within `APPEAL_WINDOW_DAYS` |
| POST | `/api/complaints/:id/actions/merge` | staff | `{targetId}` (open complaint); duplicate -> Merged, supporters move + are notified |
| POST | `/api/complaints/:id/actions/uphold_appeal` | admin | `{note}`; to accept an appeal use `reopen` |
| POST | `/api/complaints/:id/actions/escalate` | staff | now two steps: 1 senior officer, 2 administrator (`escalationLevel`) |
| GET | `/api/complaints/mine/:id/slip.pdf`, `/mine/:id/closure.pdf`, `/:id/closure.pdf` | owner / staff | PDF downloads |
| GET | `/api/admin/appeals?status=` | admin | appeal queue |
| GET | `/api/admin/officer-performance?days=` | admin | avg resolution hours, on-time %, avg rating, reopen rate |
| PUT | `/api/admin/settings/resolution` | admin | `{requireAfterPhoto}`; `resolve` then needs an `image` (400 otherwise) |
| PATCH | `/api/admin/users/:id` | admin | `{senior: true/false}` for officers |

New statuses: `Merged`, `Withdrawn` (both closed). New citizen fields: `expectedBy`, `overdue`, `escalationLevel`, `appealStatus`, `supportCount`, `merged`. Socket: `escalation:alert` (staff).

## v3.0 Phase 3 additions
| Method | Path | Who | Notes |
|---|---|---|---|
| POST | `/api/auth/login` | all | for **administrators** returns `202 {otpRequired:true}` (no token); everyone else unchanged |
| POST | `/api/auth/login/verify` | admin | `{email, otp}` -> the normal session; 400 on a wrong / expired / reused code |
| GET | `/api/auth/login-history` | any | the caller's own last 20 sign-in steps |
| POST | `/api/auth/register` | public | now requires `consent: true`; stores the accepted notice version |
| POST | `/api/auth/consent` | any | `{accept:true}` records acceptance of the current notice |
| GET | `/api/auth/my-data` | any | JSON download of the caller's data |
| POST | `/api/auth/delete-account` | citizen | `{password, confirm:"DELETE"}` |
| GET | `/api/privacy-notice` | public | versioned notice |
| GET | `/api/health/live`, `/api/health/ready` | public | liveness / readiness (503 when the database is down) |
| POST | `/api/client-errors` | public | browser error reports (10/min per IP, tiny, redacted) |
| GET | `/api/admin/login-history?page&success&role&q` | admin | all sign-in steps |
| GET/PUT | `/api/admin/retention` | admin | settings + dry-run counts; `POST /retention/run` |
| GET/POST/PATCH | `/api/admin/breaches` | admin | breach register with clocks; `PATCH {step, done, note}` |
| POST | `/api/admin/email/test` | admin | one test e-mail to the caller's own address |
