const r = require('express').Router(), bcrypt = require('bcryptjs'), rateLimit = require('express-rate-limit');
const User = require('../models/User'), { protect } = require('../middleware/auth'), wrap = require('../utils/wrap'), cfg = require('../config');
const emailControl = require('../lib/emailControl'), emailRouting = require('../services/emailRouting');
const history = require('../services/loginHistory'), LoginEvent = require('../models/LoginEvent'), tokens = require('../services/tokens'), otpService = require('../services/otpService'), socket = require('../services/socket');
const privacyLib = require('../lib/privacy'), privacy = require('../services/privacy');
const pub = u => ({ id: u._id, name: u.name, email: u.email, role: u.role, department: u.department, emailVerified: u.emailVerified, needsConsent: u.role === 'citizen' && !(u.consent && u.consent.version === privacyLib.VERSION), consent: u.consent || null, prefs: { emailOptionalUpdates: u.notificationPrefs ? u.notificationPrefs.emailOptionalUpdates !== false : true, language: (u.notificationPrefs && u.notificationPrefs.language) || 'en' } });
const lim = (limit, msg) => rateLimit({ windowMs: 15 * 60 * 1000, limit, standardHeaders: true, legacyHeaders: false, message: { message: msg } });
const loginLimit = lim(30, 'Too many sign-in attempts. Please try again in a few minutes.'), otpLimit = lim(20, 'Too many requests. Please try again in a few minutes.');
const s = v => (typeof v === 'string' ? v : '');                       // objects such as {"$ne": ""} become '' (NoSQL-injection guard)
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;
const normEmail = v => s(v).trim().toLowerCase();
const strongEnough = p => p.length >= 8 && p.length <= 128 && /[A-Za-z]/.test(p) && /\d/.test(p);
const DUMMY = bcrypt.hashSync('not-a-real-password', 10);              // compared when the account does not exist, so timing does not reveal it
const ghost = new Map();                                               // failed-login counters for e-mails that have no account (same lock behaviour as real ones)
const GENERIC = 'Invalid email or password';
const sameOrigin = (req, res, next) => { const o = req.headers.origin; if (o && !cfg.origins.includes(o.replace(/\/+$/, ''))) return res.status(403).json({ message: 'Forbidden' }); next(); };
async function session(res, user) { const rt = await tokens.issueRefresh(user._id); tokens.setCookie(res, rt.raw); return { token: tokens.signAccess(user), user: pub(user) }; }

r.post('/register', loginLimit, wrap(async (req, res) => {
  const name = s(req.body.name).trim(), email = normEmail(req.body.email), password = s(req.body.password);
  if (name.length < 2 || name.length > 80) return res.status(400).json({ message: 'Please enter your full name' });
  if (!EMAIL.test(email) || email.length > 254) return res.status(400).json({ message: 'Please enter a valid email address' });
  if (!strongEnough(password)) return res.status(400).json({ message: 'Password must be 8-128 characters and contain at least one letter and one number' });
  if (req.body.consent !== true) return res.status(400).json({ message: 'Please read the privacy notice and tick the box to agree before creating an account', code: 'CONSENT_REQUIRED' });
  let u = await User.findOne({ email }), needsCode = false;
  if (!u) { u = await User.create({ name, email, password: await bcrypt.hash(password, 10), role: 'citizen', emailVerified: false, consent: { version: privacyLib.VERSION, at: new Date() } }); needsCode = true; }   // public sign-up is ALWAYS a citizen
  else if (!u.emailVerified) { u.name = name; u.password = await bcrypt.hash(password, 10); u.consent = { version: privacyLib.VERSION, at: new Date() }; await u.save(); needsCode = true; }
  const sent = needsCode ? await otpService.issue(email, 'verify') : { retryAfter: Math.ceil(cfg.otp.cooldownMs / 1000) };
  res.status(202).json({ message: 'If this email can be registered, a 6-digit verification code has been sent to it.', retryAfter: sent.retryAfter }); // identical for existing verified accounts
}));
r.post('/verify-email', otpLimit, wrap(async (req, res) => {
  const email = normEmail(req.body.email), u = await User.findOne({ email });
  if (!u || u.emailVerified || !(await otpService.verify(email, 'verify', s(req.body.otp)))) return res.status(400).json({ message: 'The code is invalid or has expired' });
  u.emailVerified = true; await u.save();
  res.json(await session(res, u));
}));
r.post('/resend-otp', otpLimit, wrap(async (req, res) => {
  const email = normEmail(req.body.email), purpose = req.body.purpose === 'reset' ? 'reset' : 'verify', u = await User.findOne({ email });
  let retryAfter = Math.ceil(cfg.otp.cooldownMs / 1000);
  if (u && ((purpose === 'verify' && !u.emailVerified) || purpose === 'reset')) retryAfter = (await otpService.issue(email, purpose)).retryAfter;
  res.status(202).json({ message: 'If the address is eligible, a new code has been sent.', retryAfter });
}));
r.post('/login', loginLimit, wrap(async (req, res) => {
  const email = normEmail(req.body.email), password = s(req.body.password), now = Date.now();
  const u = await User.findOne({ email }), g = ghost.get(email);
  const locked = u ? u.lockUntil && u.lockUntil.getTime() > now : g && g.until > now;
  if (locked) { history.record(req, { user: u, email, reason: 'locked' }); return res.status(429).json({ message: 'Too many failed attempts. Please try again later or reset your password.' }); }
  const ok = await bcrypt.compare(password, u ? u.password : DUMMY);
  if (!u || !ok) {
    if (u) { u.failedLogins = (u.failedLogins || 0) + 1; if (u.failedLogins >= cfg.lockout.maxFailures) { u.lockUntil = new Date(now + cfg.lockout.lockMs); u.failedLogins = 0; } await u.save(); }
    else { const n = ((g && g.until <= now ? 0 : g && g.n) || 0) + 1; ghost.set(email, { n: n >= cfg.lockout.maxFailures ? 0 : n, until: n >= cfg.lockout.maxFailures ? now + cfg.lockout.lockMs : 0 }); if (ghost.size > 5000) ghost.clear(); }
    history.record(req, { user: u, email, reason: u ? 'bad_password' : 'no_account' });
    return res.status(401).json({ message: GENERIC });
  }
  if (u.status !== 'active') { history.record(req, { user: u, reason: 'inactive' }); return res.status(403).json({ message: 'This account is not active. Please contact the municipal office.', code: 'ACCOUNT_INACTIVE' }); }
  if (!u.emailVerified) { history.record(req, { user: u, reason: 'unverified' }); await otpService.issue(email, 'verify').catch(() => {}); return res.status(403).json({ message: 'Please verify your email address. We have sent you a new code.', code: 'EMAIL_NOT_VERIFIED' }); }
  // Administrators: the password is only step 1. A one-time code is e-mailed to the account address; no session is created until it is entered.
  if (u.role === 'admin' && cfg.adminOtp) {
    const sent = await otpService.issue(email, 'login');   // throws 503 (and nothing is created) if the e-mail cannot be sent
    history.record(req, { user: u, success: true, stage: 'password', reason: 'otp_sent' });
    return res.status(202).json({ otpRequired: true, email, retryAfter: sent.retryAfter, message: sent.sent ? 'We e-mailed a 6-digit sign-in code to your administrator address.' : 'A code was already sent a moment ago. Please check your e-mail, or wait to request another.' });
  }
  u.failedLogins = 0; u.lockUntil = undefined; u.lastLoginAt = new Date(); await u.save();
  history.record(req, { user: u, success: true, reason: 'ok' });
  res.json(await session(res, u));
}));
// Step 2 for administrators. The code exists only if the password was correct a moment ago; wrong codes are limited (OTP_MAX_ATTEMPTS) and the code is single-use.
r.post('/login/verify', loginLimit, wrap(async (req, res) => {
  const email = normEmail(req.body.email), u = await User.findOne({ email });
  const good = u && u.role === 'admin' && u.status === 'active' && await otpService.verify(email, 'login', s(req.body.otp));
  if (!good) { history.record(req, { user: u, email, stage: 'otp', reason: 'otp_failed' }); return res.status(400).json({ message: 'The code is invalid or has expired. Sign in again to get a new one.' }); }
  u.failedLogins = 0; u.lockUntil = undefined; u.lastLoginAt = new Date(); await u.save();
  history.record(req, { user: u, success: true, stage: 'otp', reason: 'ok' });
  res.json(await session(res, u));
}));
// A person's own recent sign-ins (so they can spot a stranger).
r.get('/login-history', protect, wrap(async (req, res) => { const rows = await LoginEvent.find({ user: req.user._id }).sort('-at').limit(20); res.json(rows.map(history.view)); }));
r.post('/refresh', sameOrigin, wrap(async (req, res) => {
  const rot = await tokens.rotate(tokens.readCookie(req));
  const u = rot && await User.findById(rot.userId).select('-password');
  if (!u || u.status !== 'active') { tokens.clearCookie(res); return res.status(401).json({ message: 'Session expired. Please sign in again.', code: 'TOKEN_EXPIRED' }); }
  tokens.setCookie(res, rot.raw); res.json({ token: tokens.signAccess(u), user: pub(u) });
}));
r.post('/logout', sameOrigin, wrap(async (req, res) => { await tokens.revokeRaw(tokens.readCookie(req)); tokens.clearCookie(res); res.json({ ok: true }); }));
r.post('/forgot-password', otpLimit, wrap(async (req, res) => {
  const email = normEmail(req.body.email), u = EMAIL.test(email) && await User.findOne({ email });
  let retryAfter = Math.ceil(cfg.otp.cooldownMs / 1000);
  if (u && u.status === 'active') retryAfter = (await otpService.issue(email, 'reset')).retryAfter;
  res.status(202).json({ message: 'If an account exists for this email, a reset code has been sent.', retryAfter });
}));
r.post('/reset-password', otpLimit, wrap(async (req, res) => {
  const email = normEmail(req.body.email), password = s(req.body.password);
  if (!strongEnough(password)) return res.status(400).json({ message: 'Password must be 8-128 characters and contain at least one letter and one number' });
  const u = await User.findOne({ email });
  if (!u || !(await otpService.verify(email, 'reset', s(req.body.otp)))) return res.status(400).json({ message: 'The code is invalid or has expired' });
  Object.assign(u, { password: await bcrypt.hash(password, 10), emailVerified: true, failedLogins: 0, lockUntil: undefined, passwordChangedAt: new Date() }); await u.save();
  await tokens.revokeAll(u._id); ghost.delete(email);                      // every device is signed out
  res.json({ message: 'Password updated. Please sign in.' });
}));
r.get('/me', protect, (req, res) => res.json(pub(req.user)));
r.patch('/me', protect, wrap(async (req, res) => {
  const u = req.user, b = req.body || {};
  if (typeof b.name === 'string') { const n = b.name.trim(); if (n.length < 2 || n.length > 80) return res.status(400).json({ message: 'Please enter your full name' }); u.name = n; }
  if (b.prefs && typeof b.prefs === 'object') {
    u.notificationPrefs = u.notificationPrefs || {};
    if (typeof b.prefs.emailOptionalUpdates === 'boolean') u.notificationPrefs.emailOptionalUpdates = b.prefs.emailOptionalUpdates;
    if (['en', 'hi', 'mr'].includes(b.prefs.language)) u.notificationPrefs.language = b.prefs.language;
  }
  await u.save(); res.json(pub(u));
}));
// Change the address that complaint e-mails go to. The new address must be proven with a code sent to it; queued e-mails then follow the new address.
r.post('/change-email', protect, otpLimit, wrap(async (req, res) => {
  const ne = normEmail(req.body.newEmail), u = await User.findById(req.user._id);
  if (!(await bcrypt.compare(s(req.body.password), u.password))) return res.status(400).json({ message: 'Your password is not correct' });
  if (!EMAIL.test(ne) || ne.length > 254) return res.status(400).json({ message: 'Please enter a valid email address' });
  if (ne === u.email) return res.status(400).json({ message: 'This is already your email address' });
  if (emailControl.isPlaceholder(ne)) return res.status(400).json({ message: 'Please use your own, real email address (demo and example addresses cannot receive e-mail)' });
  if (await User.exists({ email: ne })) return res.status(409).json({ message: 'This email address cannot be used' });
  const sent = await otpService.issue(ne, 'email_change');
  res.status(202).json({ message: sent.sent ? 'A 6-digit code was sent to the new address.' : `Please wait ${sent.retryAfter}s before asking for another code.`, retryAfter: sent.retryAfter });
}));
r.post('/change-email/confirm', protect, otpLimit, wrap(async (req, res) => {
  const ne = normEmail(req.body.newEmail), u = await User.findById(req.user._id);
  if (!EMAIL.test(ne) || !(await otpService.verify(ne, 'email_change', s(req.body.otp)))) return res.status(400).json({ message: 'The code is invalid or has expired' });
  if (await User.exists({ email: ne, _id: { $ne: u._id } })) return res.status(409).json({ message: 'This email address cannot be used' });
  u.email = ne; u.emailVerified = true; await u.save();
  const moved = await emailRouting.retarget(u._id, ne);
  res.json({ user: pub(u), queuedEmailsMoved: moved });
}));
r.post('/change-password', protect, loginLimit, wrap(async (req, res) => {
  const cur = s(req.body.currentPassword), next = s(req.body.newPassword), u = await User.findById(req.user._id);
  if (!(await bcrypt.compare(cur, u.password))) return res.status(400).json({ message: 'Your current password is not correct' });
  if (!strongEnough(next)) return res.status(400).json({ message: 'Password must be 8-128 characters and contain at least one letter and one number' });
  u.password = await bcrypt.hash(next, 10); u.passwordChangedAt = new Date(); await u.save();
  await tokens.revokeAll(u._id); socket.disconnectUser(u._id).catch(() => {});
  res.json(await session(res, u));                                          // this device continues with a fresh session
}));
module.exports = r;

// ---------- privacy rights ----------
const rightsLimit = lim(10, 'Too many requests. Please try again later.');
r.post('/consent', protect, wrap(async (req, res) => { if (req.body.accept !== true) return res.status(400).json({ message: 'Consent is required to keep using the portal' }); req.user.consent = { version: privacyLib.VERSION, at: new Date() }; await req.user.save(); res.json({ user: pub(req.user) }); }));
r.get('/my-data', protect, rightsLimit, wrap(async (req, res) => { const d = await privacy.exportData(req.user); res.set({ 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': 'attachment; filename="my-data.json"', 'Cache-Control': 'no-store' }).send(JSON.stringify(d, null, 2)); }));
r.post('/delete-account', protect, rightsLimit, wrap(async (req, res) => {
  if (req.user.role !== 'citizen') return res.status(403).json({ message: 'Staff accounts are removed by an administrator' });
  if (s(req.body.confirm) !== 'DELETE') return res.status(400).json({ message: 'Type DELETE to confirm' });
  const u = await User.findById(req.user._id); if (!u || !(await bcrypt.compare(s(req.body.password), u.password))) return res.status(401).json({ message: 'Your password is not correct' });
  const to = u.email, name = u.name, out = await privacy.deleteAccount(u); tokens.clearCookie(res);
  try { const mailer = require('../services/emailService'); if (mailer.enabled() && !require('../lib/emailControl').isPlaceholder(to)) await mailer.send({ to, subject: `${cfg.appName}: your account was deleted`, text: `Hello ${name},\n\nYour account and personal data were deleted from the complaint portal as you asked. Complaints you filed remain only as anonymous municipal work records.\n\nIf you did not do this, contact the municipal office immediately.`, html: `<p>Hello ${name.replace(/[<>&]/g, '')},</p><p>Your account and personal data were deleted from the complaint portal as you asked. Complaints you filed remain only as anonymous municipal work records.</p><p>If you did not do this, contact the municipal office immediately.</p>` }); } catch (e) { /* best effort */ }
  res.json({ ok: true, complaintsKept: out.complaintsKept });
}));
