// Short-lived access JWT (sent as Authorization: Bearer) + rotating refresh token (httpOnly cookie, stored hashed, reuse detection).
const jwt = require('jsonwebtoken'), crypto = require('crypto'), RefreshToken = require('../models/RefreshToken'), cfg = require('../config'), { sha256 } = require('../lib/otp');
const COOKIE = 'dmwps_rt', PATH = '/api/auth';
exports.signAccess = user => jwt.sign({ id: String(user._id) }, cfg.jwt.accessSecret, { expiresIn: cfg.jwt.accessTtl });
exports.verifyAccess = token => jwt.verify(String(token || ''), cfg.jwt.accessSecret);
exports.issueRefresh = async (userId, family) => {
  const raw = crypto.randomBytes(48).toString('base64url'), fam = family || crypto.randomUUID();
  await RefreshToken.create({ user: userId, family: fam, tokenHash: sha256(raw), expiresAt: new Date(Date.now() + cfg.jwt.refreshDays * 86400000) });
  return { raw, family: fam };
};
// Rotation: every refresh token works once. Presenting an already-used token means theft or a replay, so the whole token family is revoked.
exports.rotate = async raw => {
  if (!raw) return null;
  const rec = await RefreshToken.findOne({ tokenHash: sha256(raw) });
  if (!rec) return null;
  if (rec.revokedAt) { await RefreshToken.updateMany({ family: rec.family, revokedAt: null }, { $set: { revokedAt: new Date() } }); return null; }
  if (rec.expiresAt.getTime() <= Date.now()) return null;
  const claimed = await RefreshToken.findOneAndUpdate({ _id: rec._id, revokedAt: null }, { $set: { revokedAt: new Date() } });
  if (!claimed) return null;                                   // lost a race with a parallel refresh
  return { userId: rec.user, ...(await exports.issueRefresh(rec.user, rec.family)) };
};
exports.revokeRaw = async raw => { if (raw) await RefreshToken.updateOne({ tokenHash: sha256(raw), revokedAt: null }, { $set: { revokedAt: new Date() } }); };
exports.revokeAll = userId => RefreshToken.updateMany({ user: userId, revokedAt: null }, { $set: { revokedAt: new Date() } });
const opts = () => ({ httpOnly: true, sameSite: 'lax', secure: cfg.prod, path: PATH });
exports.setCookie = (res, raw) => res.cookie(COOKIE, raw, { ...opts(), maxAge: cfg.jwt.refreshDays * 86400000 });
exports.clearCookie = res => res.clearCookie(COOKIE, opts());
exports.readCookie = req => { const m = String(req.headers.cookie || '').split(';').map(s => s.trim()).find(s => s.startsWith(COOKIE + '=')); return m ? decodeURIComponent(m.slice(COOKIE.length + 1)) : ''; };
