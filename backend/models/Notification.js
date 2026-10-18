const m = require('mongoose');
const s = new m.Schema({
  user: { type: m.Schema.Types.ObjectId, ref: 'User', required: true },
  complaint: { type: m.Schema.Types.ObjectId, ref: 'Complaint' }, event: { type: m.Schema.Types.ObjectId, ref: 'ComplaintEvent', required: true },
  type: String, title: String, body: String, referenceNo: String, readAt: Date,
}, { timestamps: { createdAt: true, updatedAt: false } });
s.index({ event: 1, user: 1 }, { unique: true });   // one notification per event per citizen: duplicates are impossible
s.index({ user: 1, createdAt: -1 });
s.index({ user: 1, readAt: 1 });
module.exports = m.model('Notification', s);
