const m = require('mongoose');
// A citizen who "adds support" to an existing complaint instead of filing a duplicate (or whose duplicate was merged into it).
const s = new m.Schema({ complaint: { type: m.Schema.Types.ObjectId, ref: 'Complaint', required: true }, user: { type: m.Schema.Types.ObjectId, ref: 'User', required: true }, via: { type: String, enum: ['support', 'merged'], default: 'support' }, fromComplaint: { type: m.Schema.Types.ObjectId, ref: 'Complaint' } }, { timestamps: true });
s.index({ complaint: 1, user: 1 }, { unique: true }); s.index({ user: 1, createdAt: -1 });
module.exports = m.model('Support', s);
