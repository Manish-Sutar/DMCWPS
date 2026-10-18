const m = require('mongoose'), cfg = require('../config');
// One row per sign-in step (password, one-time code), successful or not. Shown to admins (all) and to each person (their own).
const s = new m.Schema({
  user: { type: m.Schema.Types.ObjectId, ref: 'User' }, email: String, role: String,
  success: { type: Boolean, default: false }, stage: { type: String, enum: ['password', 'otp'], default: 'password' },
  reason: String,   // ok | otp_sent | bad_password | no_account | locked | inactive | unverified | otp_failed
  ip: String, userAgent: String, at: { type: Date, default: Date.now },
});
s.index({ at: -1 }); s.index({ user: 1, at: -1 });
s.index({ at: 1 }, { expireAfterSeconds: cfg.loginHistoryDays * 86400 });   // old rows are removed automatically (LOGIN_HISTORY_DAYS)
module.exports = m.model('LoginEvent', s);
