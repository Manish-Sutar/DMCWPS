const m = require('mongoose');
const s = new m.Schema({ email: { type: String, required: true }, purpose: { type: String, enum: ['verify', 'reset', 'email_change', 'login'], required: true },
  hash: String, expiresAt: { type: Date, required: true }, attempts: { type: Number, default: 0 }, lastSentAt: Date });
s.index({ email: 1, purpose: 1 }, { unique: true });
s.index({ expiresAt: 1 }, { expireAfterSeconds: 3600 }); // MongoDB removes expired codes an hour after expiry
module.exports = m.model('Otp', s);
