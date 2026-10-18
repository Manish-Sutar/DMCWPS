const Otp = require('../models/Otp'), cfg = require('../config'), otp = require('../lib/otp'), tpl = require('../lib/emailTemplates'), email = require('./emailService');
const secret = () => cfg.jwt.refreshSecret + '|otp';
const http = (status, message) => Object.assign(new Error(message), { status });
async function deliver(to, purpose, code) {
  const mail = tpl.renderOtpEmail({ code, purpose, minutes: Math.round(cfg.otp.ttlMs / 60000), appName: cfg.appName });
  if (email.enabled()) { try { await email.send({ to, ...mail }); } catch (e) { console.error('[OTP] could not send the code:', email.sanitizeError(e)); throw http(503, 'We could not send the e-mail right now. Please try again in a minute.'); } return; }
  if (!cfg.prod) { console.log(`\n[DEV ONLY - e-mail is not configured] ${purpose} code for ${to}: ${code}\n`); return; } // never happens in production
  throw http(503, 'E-mail delivery is not configured on the server.');
}
// Returns { sent:boolean, retryAfter:seconds }.  A cooldown is applied per address so codes cannot be used to spam a mailbox.
exports.issue = async (to, purpose) => {
  const rec = await Otp.findOne({ email: to, purpose });
  if (!otp.canResend(rec, cfg.otp.cooldownMs)) return { sent: false, retryAfter: otp.retryAfterSec(rec, cfg.otp.cooldownMs) };
  const code = otp.generate(), now = new Date();
  await Otp.updateOne({ email: to, purpose }, { $set: { hash: otp.hash(to, purpose, code, secret()), expiresAt: new Date(now.getTime() + cfg.otp.ttlMs), attempts: 0, lastSentAt: now } }, { upsert: true });
  await deliver(to, purpose, code);
  return { sent: true, retryAfter: Math.ceil(cfg.otp.cooldownMs / 1000) };
};
exports.verify = async (to, purpose, code) => {
  const rec = await Otp.findOne({ email: to, purpose }), r = otp.check(rec, to, purpose, code, secret(), cfg.otp);
  if (!r.ok) { if (r.countAttempt) await Otp.updateOne({ _id: rec._id }, { $inc: { attempts: 1 } }); return false; }
  await Otp.deleteOne({ _id: rec._id }); return true;       // single use
};
