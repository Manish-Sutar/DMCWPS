const m = require('mongoose');
const s = new m.Schema({ user: { type: m.Schema.Types.ObjectId, ref: 'User', required: true }, family: { type: String, required: true }, tokenHash: { type: String, required: true },
  expiresAt: { type: Date, required: true }, revokedAt: Date, replacedBy: String }, { timestamps: { createdAt: true, updatedAt: false } });
s.index({ tokenHash: 1 }, { unique: true });
s.index({ user: 1 });
s.index({ family: 1 });
s.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
module.exports = m.model('RefreshToken', s);
