const m = require('mongoose');
// Register of personal-data incidents with the 6-hour (CERT-In) and 72-hour (Data Protection Board detailed report) clocks.
const s = new m.Schema({
  awareAt: { type: Date, required: true }, title: { type: String, required: true, maxlength: 120 }, description: { type: String, maxlength: 2000 }, affectedCount: Number, dataTypes: [String],
  status: { type: String, enum: ['open', 'contained', 'closed'], default: 'open' },
  steps: { type: m.Schema.Types.Mixed, default: {} },   // { key: { done, at, by, note } }
  createdBy: { type: m.Schema.Types.ObjectId, ref: 'User' },
}, { timestamps: true });
s.index({ awareAt: -1 });
module.exports = m.model('BreachIncident', s);
