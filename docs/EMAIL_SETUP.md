# E-mail setup for production (own domain, SPF / DKIM / DMARC)

The portal sends: administrator sign-in codes, e-mail verification and password-reset codes, and complaint updates. If these land in spam or never arrive, nobody can sign in or follow a complaint, so set this up **before** go-live.

## 0. Hosting on Render's free plan? Use an HTTPS e-mail API
Render blocks outbound SMTP (ports 25, 465, 587) on free web services (since 26 Sept 2025). Gmail and every SMTP service then fail with a connection timeout, and sign-in codes cannot be sent. Use a provider's **HTTPS API** instead; the portal supports two:
```
EMAIL_PROVIDER=brevo          # or resend
BREVO_API_KEY=xkeysib-...     # RESEND_API_KEY=re_...
EMAIL_FROM="DMWPS <sender-you-verified@yourdomain.in>"
```
The sender (Brevo) or domain (Resend) must be verified in the provider's dashboard. The SPF/DKIM/DMARC steps below still apply to the domain you verify. SMTP (`EMAIL_PROVIDER=smtp`) remains available for hosts that allow it (a paid Render instance, a VPS, your own server).

## 1. Pick a transactional e-mail service
Any service that offers **SMTP** works: SendGrid, Amazon SES, Mailgun, Brevo, Postmark, Zoho ZeptoMail, your own mail server. Gmail is fine for testing only (daily limits, and the "from" address cannot be on your domain).

```
EMAIL_PROVIDER=smtp
SMTP_HOST=smtp.your-provider.example
SMTP_PORT=587                 # STARTTLS (credentials are never sent unencrypted); use 465 + SMTP_SECURE=true for implicit TLS
SMTP_USER=...                 # from the provider's SMTP page (SendGrid: the literal word "apikey")
SMTP_PASS=...
EMAIL_FROM="DMWPS Nashik <no-reply@complaints.yourdomain.in>"
EMAIL_REPLY_TO=helpdesk@yourdomain.in      # optional: where replies should go (a no-reply address is not read)
```
Use a **sub-domain just for the portal** (e.g. `complaints.yourdomain.in`) so its reputation is separate from your normal office e-mail.

## 2. Authenticate the domain (what the provider asks you to add in your DNS)
Your DNS manager (domain registrar, Cloudflare, etc.) needs these TXT/CNAME records. **Use the exact values your provider shows**; the ones below only show the shape.

| Record | Purpose | Example shape |
|---|---|---|
| **SPF** (TXT on the sending domain) | says which servers may send for your domain | `v=spf1 include:<provider-spf-domain> ~all` (one SPF record per domain: merge `include:` entries, never publish two) |
| **DKIM** (TXT or CNAME, name given by the provider, e.g. `s1._domainkey.complaints.yourdomain.in`) | a cryptographic signature proving the mail was not altered and really came from you | provider gives a CNAME or a long `v=DKIM1; k=rsa; p=...` value |
| **DMARC** (TXT on `_dmarc.complaints.yourdomain.in`) | tells receivers what to do when SPF/DKIM fail and sends you reports | start with `v=DMARC1; p=none; rua=mailto:dmarc@yourdomain.in`, check the reports for 2-4 weeks, then move to `p=quarantine` and later `p=reject` |

After adding the records, click **Verify / Authenticate domain** in the provider's dashboard. Both SPF *and* DKIM must pass **and align with the domain in `EMAIL_FROM`** for DMARC to pass. This is why `EMAIL_FROM` must be on your own domain: a `@gmail.com` "from" address sent through another provider fails DMARC and goes to spam (the server warns about it at start-up).

**Signing the mail yourself (only if your provider does not):** generate a key pair, publish the public key as the DKIM TXT record, and set `EMAIL_DKIM_DOMAIN`, `EMAIL_DKIM_SELECTOR` and `EMAIL_DKIM_PRIVATE_KEY` (or `EMAIL_DKIM_PRIVATE_KEY_FILE`). Most providers sign for you; do not do both.

## 3. Test before go-live
1. Start the server: the log shows `[Email] SMTP smtp.your-provider:587 configured; sending as ...` and any warnings.
2. Sign in as administrator -> **System -> E-mail sending -> Send a test e-mail to me**. (It only ever sends to your own address.)
3. Send one to a free mail-tester service, or open the message in Gmail -> *Show original* and check `SPF: PASS`, `DKIM: PASS`, `DMARC: PASS`.
4. Register a test citizen, request a password reset, and check the code arrives within a minute.

## 4. Keep it healthy
* Watch the provider's bounce / complaint rates. Hard bounces (non-existent addresses) should stay far below 2%.
* Citizens can switch off optional e-mails; essential ones (verification, decisions) are always sent. Admins can pause all e-mail or stop it per citizen / complaint (Admin -> Mail).
* **Locked out because e-mail is down?** Set `ADMIN_LOGIN_OTP=false`, restart, sign in, fix e-mail, set it back to `true`.
