const m = require('mongoose');
const { STATUSES } = require('../lib/stateMachine');
// NOTE: a field literally called "type" must be declared as { type: { type: String } }, otherwise Mongoose
// reads the whole object as "an array of strings" and fails with a CastError.
const activitySchema = new m.Schema({
  at: { type: Date, default: Date.now }, type: { type: String }, by: { type: m.Schema.Types.ObjectId, ref: 'User' }, byName: String, text: String,
}, { _id: false });
const s = new m.Schema({
  referenceNo: { type: String },                                  // DMWPS-YYYY-NNNNNN, unique
  citizen: { type: m.Schema.Types.ObjectId, ref: 'User' },
  workType: { type: String, required: true }, description: String, address: String, imageUrl: String, imagePublicId: String,
  latitude: Number, longitude: Number,
  location: { type: { type: String, default: 'Point' }, coordinates: [Number] },
  severity: { type: String, enum: ['Low', 'Medium', 'High'], default: 'Medium' },
  emergencyRoute: { type: Boolean, default: false }, trafficImpact: { type: Boolean, default: false },
  roadType: { type: String, enum: ['main', 'collector', 'local', 'unknown'], default: 'unknown' }, // citizen-provided; used by the no-key traffic estimate and the priority rules
  status: { type: String, enum: STATUSES, default: 'Pending' },
  statusChangedAt: { type: Date, default: Date.now }, resumeStatus: String,   // where to go back to after On Hold / Info Requested
  assignedTo: { type: m.Schema.Types.ObjectId, ref: 'User' }, assignedAt: Date, acknowledgedAt: Date, assignedDepartment: String, assignedTeam: String,
  escalated: { type: Boolean, default: false }, escalatedAt: Date,
  escalationLevel: { type: Number, default: 0 }, escalatedTo: { type: m.Schema.Types.ObjectId, ref: 'User' },   // 0 none | 1 senior officer | 2 administrator
  slaBaseAt: Date, dueAt: Date,                                       // 'expected by' date (promise to the citizen); never moves later, only earlier when the priority level rises
  supportCount: { type: Number, default: 0 }, mergedInto: { type: m.Schema.Types.ObjectId, ref: 'Complaint' },
  citizenRemoved: { type: Boolean, default: false },   // the citizen deleted their account: personal details were removed, the work record stays
  appealStatus: { type: String, enum: ['Submitted', 'Upheld', 'Reopened'] },
  resolution: { summary: String, imageUrl: String, imagePublicId: String, at: Date, by: { type: m.Schema.Types.ObjectId, ref: 'User' } },
  closedAt: Date, reopenCount: { type: Number, default: 0 },
  attachments: [{ _id: false, url: String, publicId: String, note: String, at: { type: Date, default: Date.now }, by: String }], // extra photos sent by the citizen on request
  emailMuted: { type: Boolean, default: false }, emailMutedReason: String,   // admin switch: no e-mails for this complaint (portal timeline still updates)
  isDemo: { type: Boolean, default: false },                       // seed / simulator data: never e-mailed, can be purged by an admin
  rev: { type: Number, default: 0 },                              // increases with every recorded event (used for idempotent event keys)
  features: m.Schema.Types.Mixed,
  prediction: { type: m.Schema.Types.ObjectId, ref: 'Prediction' },
  // Embedded outbox: events are written ATOMICALLY with the state change, then turned into timeline + notifications + email. Hidden from every query by default.
  pendingEvents: { type: [m.Schema.Types.Mixed], default: [], select: false },
  activity: { type: [activitySchema], default: [] },              // STAFF-ONLY audit trail + internal notes (never sent to citizens)
}, { timestamps: true });
s.index({ location: '2dsphere' });
s.index({ status: 1, createdAt: -1 });
s.index({ referenceNo: 1 }, { unique: true, sparse: true });
s.index({ citizen: 1, createdAt: -1 });
s.index({ assignedTo: 1, status: 1 });
module.exports = m.model('Complaint', s);
