const m = require('mongoose');
// After a Poor rating (1-2 stars) on a closed complaint the citizen may appeal once; an admin upholds the closure or reopens the complaint.
const s = new m.Schema({
  complaint: { type: m.Schema.Types.ObjectId, ref: 'Complaint', required: true, unique: true }, citizen: { type: m.Schema.Types.ObjectId, ref: 'User' }, rating: Number,
  reason: { type: String, required: true, maxlength: 500 }, status: { type: String, enum: ['Submitted', 'Upheld', 'Reopened'], default: 'Submitted' },
  decisionNote: { type: String, maxlength: 500 }, decidedBy: { type: m.Schema.Types.ObjectId, ref: 'User' }, decidedAt: Date,
}, { timestamps: true });
s.index({ status: 1, createdAt: -1 });
module.exports = m.model('Appeal', s);
