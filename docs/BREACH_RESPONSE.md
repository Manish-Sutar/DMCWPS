# Personal-data breach response checklist (India)

> Working checklist, **not legal advice**. Rules change; confirm with your legal adviser. Dates below reflect what was published when this was written.

**What counts:** any unauthorised access, disclosure, loss, alteration or destruction of personal data (a leaked database backup, a stolen admin password, photos exposed, an e-mail sent to the wrong people).

## The clocks (start when you *become aware*)
| Within | Who | What |
|---|---|---|
| **6 hours** | CERT-In (`incident@cert-in.org.in`) | report the cyber-security incident (CERT-In directions of 2022). Keep logs for 180 days. |
| **Without delay** | Data Protection Board of India | first intimation: what happened, when, where, likely impact, what you are doing (DPDP Rules 2025, Rule 7) |
| **Without delay** | every affected person | plain-language notice: what happened, which data, likely consequences, what you did, what they should do, whom to contact |
| **72 hours** | Data Protection Board of India | the **detailed report**: nature, extent, timing and location, cause and who was behind it if known, steps taken, the notices sent to people |

As I understand the published schedule, the breach provisions of the DPDP Rules take effect in **May 2027** (18 months after the Rules were notified in November 2025); CERT-In's 6-hour rule applies already. Prepare now; verify the current dates.

## Steps (the same list is in the portal: Admin -> Privacy & data -> Personal-data breach register)
1. **Contain**: rotate `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET` (signs everyone out), database password, Cloudinary / e-mail / API keys; disable affected accounts; take the system offline if needed. Do **not** delete logs.
2. **Record**: when discovered, what data, how many people, how it happened, what is unknown.
3. **CERT-In within 6 hours.**
4. **Tell the Board without delay.**
5. **Tell affected people without delay** (the portal can e-mail them; prepare the text first).
6. **Detailed report to the Board within 72 hours.**
7. **Fix the cause and review**: patch, check other systems, update this list, brief staff.

## Quick actions in this system
* Register the incident in the portal the moment you know: it starts both clocks, shows hours left, and keeps who did what and when.
* Force sign-out of all users: change both JWT secrets (`JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`) and restart.
* Find who signed in from where: Admin -> Login history.
* See what a person's data contains: Settings -> Privacy -> Download my data (as that user), or the export service.
