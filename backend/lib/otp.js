const crypto = require('crypto');
// 6-digit code from a CSPRNG. Only an HMAC of the code is stored, never the code itself.
exports.generate = () => String(crypto.randomInt(0, 1000000)).padStart(6, '0');
exports.hash = (email, purpose, code, secret) => crypto.createHmac('sha256', secret).update(`${String(email).toLowerCase()}|${purpose}|${code}`).digest('hex');
exports.matches = (a, b) => { const x = Buffer.from(a || '', 'hex'), y = Buffer.from(b || '', 'hex'); return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y); };
// rec = { hash, expiresAt, attempts, lastSentAt } or null.  Returns { ok } | { ok:false, reason }
exports.check = (rec, email, purpose, code, secret, { maxAttempts = 5 } = {}, now = Date.now()) => {
  if (!rec) return { ok: false, reason: 'invalid' };
  if (new Date(rec.expiresAt).getTime() <= now) return { ok: false, reason: 'expired' };
  if (rec.attempts >= maxAttempts) return { ok: false, reason: 'locked' };
  return exports.matches(rec.hash, exports.hash(email, purpose, String(code || '').trim(), secret)) ? { ok: true } : { ok: false, reason: 'invalid', countAttempt: true };
};
exports.canResend = (rec, cooldownMs, now = Date.now()) => !rec || !rec.lastSentAt || now - new Date(rec.lastSentAt).getTime() >= cooldownMs;
exports.retryAfterSec = (rec, cooldownMs, now = Date.now()) => rec && rec.lastSentAt ? Math.max(0, Math.ceil((cooldownMs - (now - new Date(rec.lastSentAt).getTime())) / 1000)) : 0;
exports.sha256 = s => crypto.createHash('sha256').update(String(s)).digest('hex');
