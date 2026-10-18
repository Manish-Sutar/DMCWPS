# Privacy notice (template) and privacy features

> **This is a template for the municipal body to review with its legal adviser. It is not legal advice.** The portal shows the live version at `GET /api/privacy-notice`; the organisation name and contacts come from `PRIVACY_CONTROLLER_NAME`, `PRIVACY_CONTACT_EMAIL`, `GRIEVANCE_OFFICER`, and the retention figures from Admin -> Privacy & data.

## What the portal does for privacy
| Feature | Where |
|---|---|
| Privacy notice + **consent** (a checkbox at sign-up; the accepted *version* and time are stored; existing citizens must accept on their next sign-in) | Sign-up, `needsConsent` gate |
| **Download my data** (JSON: profile, complaints, timeline and replies, ratings, appeals, notifications, e-mail log, sign-ins; no staff notes, no other person's data) | Settings -> Privacy |
| **Delete my account** (password + typing DELETE). Personal details, notifications, e-mail log, sign-ins, photos and replies are removed. The complaint stays only as an **anonymous work record** (type, location, outcome) so open work is not lost | Settings -> Privacy |
| **Retention periods**, configurable: closed complaints (0 = keep), notifications, e-mail logs; sign-in history `LOGIN_HISTORY_DAYS`. A daily sweep applies them; a dry run shows what would go | Admin -> Privacy & data |
| **Photo safety**: only real JPEG/PNG/WebP up to 5 MB; hidden metadata (EXIF **GPS location**, camera/owner info, comments, text chunks, data appended after the image) is removed **before the photo is stored**, so nobody, staff included, receives it | upload pipeline |
| **Breach register** with the 6-hour and 72-hour clocks and a step-by-step checklist | Admin -> Privacy & data |
| Sign-in history (IP, device, result) for admins, and each person's own last 20 | Admin -> Login history |

## Notice text (as served)
The served notice covers: who is responsible; what is collected; why; who can see it; how long it is kept; your rights; children; what happens if something goes wrong. Edit `lib/privacy.js` if your lawyers want different wording, and **change `VERSION`** when you do: every citizen is then asked to accept the new version.

## Things the municipal body must decide (the software cannot)
* The legal basis and the exact retention period for complaint records (public records rules may require keeping them; `closedComplaintsDays=0` keeps them).
* Who the grievance officer / contact is, and how requests that are not self-service (correction by staff, nomination) are handled.
* Whether data may be stored outside India (Cloudinary, your e-mail provider and hosting are processors: sign data-processing terms with each).
* Parental consent for children's data, if minors may use the portal.
