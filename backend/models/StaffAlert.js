const m = require('mongoose');
// In-app alert for staff (e.g. "complaint became Critical"). user = null means the shared unassigned inbox (all staff who can see the complaint).
const s = new m.Schema({
  user: { type: m.Schema.Types.ObjectId, ref: 'User', default: null }, complaint: { type: m.Schema.Types.ObjectId, ref: 'Complaint' },
  kind: { type: String, default: 'critical' }, audience: { type: String, enum: ['staff', 'admin'], default: 'staff' }, message: String, referenceNo: String, readBy: [{ type: m.Schema.Types.ObjectId, ref: 'User' }],
}, { timestamps: true });
s.index({ user: 1, createdAt: -1 }); s.index({ complaint: 1, kind: 1, createdAt: -1 });
module.exports = m.model('StaffAlert', s);
