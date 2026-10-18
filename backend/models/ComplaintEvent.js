const m = require('mongoose');
// PERMANENT, CITIZEN-VISIBLE timeline. One document per meaningful complaint event. Internal staff notes live elsewhere (Complaint.activity).
const s = new m.Schema({
  complaint: { type: m.Schema.Types.ObjectId, ref: 'Complaint', required: true },
  type: { type: String, required: true }, fromStatus: String, toStatus: String,
  title: String, summary: String, reason: String, note: String, nextSteps: [String],
  data: m.Schema.Types.Mixed,                       // citizen-safe extras: assignment {department, officerName}, resolution {summary, imageUrl}
  actorRole: String, actorId: { type: m.Schema.Types.ObjectId, ref: 'User' }, // never sent to citizens
  at: { type: Date, default: Date.now },
  dedupeKey: { type: String, required: true },
  notifiedAt: Date,                                 // set once the portal notification + email row exist; the sweeper retries events where this is empty
  suppressDelivery: { type: Boolean, default: false },
}, { timestamps: false });
s.index({ dedupeKey: 1 }, { unique: true });
s.index({ complaint: 1, at: 1 });
s.index({ notifiedAt: 1, at: 1 });
module.exports = m.model('ComplaintEvent', s);
