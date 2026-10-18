# v2.1 changes

## Fake complaints and demo accounts (fixed)
- **Cause:** the "Live" switch ran a simulator that created random complaints in the name of the demo citizen, and an empty database was filled with demo accounts and 15 demo complaints.
- **Now:** nothing creates complaints except a real person submitting the form. The live switch only changes simulated rain/traffic and re-scores priorities.
- **No demo accounts are ever created.** The demo sign-in buttons are gone. Old demo accounts (`admin@`, `officer@`, `citizen@dmwps.gov` that still use the public demo password) and every demo/simulated complaint are deleted automatically at start-up. A real account is never touched, and the demo admin is only kept if no other administrator exists yet.
- First administrator: `npm run create-admin -- you@example.com "Your Name" "StrongPassword1"` or `ADMIN_EMAIL`/`ADMIN_PASSWORD` in `backend/.env`. Manual clean-up: `npm run remove-demo`, or Admin > System & settings > Remove all demo data.

## E-mail goes to the right address (fixed)
- The address is read from the citizen's current account when the e-mail is queued **and again just before it is sent**.
- Demo/placeholder addresses (`@dmwps.gov`, `example.*`, `.test`, `.invalid`, ...) never receive mail; the row is kept as "skipped".
- Citizens can change their address in Settings (a code is sent to the new address). Admins can correct it in Accounts. Waiting e-mails follow the new address.

## Admin control over e-mail (new)
- Pause / resume ALL e-mails. Stop / allow e-mails per citizen (Accounts) or per complaint (complaint window, All complaints). Cancel one or all waiting e-mails; retry cancelled ones. Portal notifications are never affected. Citizens are not shown these decisions.

## Admin rights (extended)
- Reject at any stage (any status except already rejected); reopen a rejected complaint; assign, resolve, close, hold, request information, accept and resume from any sensible state.
- New "All complaints" tab: search by reference, type, address, citizen name or e-mail; bulk reject, close or delete.
- Accounts: edit e-mail, stop e-mails, send reset code, delete account (with or without its complaints).

## Not run here
Only the logic tests (68, all pass) and syntax checks were run. The front end was not built or opened in a browser, and nothing was run against a real MongoDB or Gmail. Please try it once before relying on it.
