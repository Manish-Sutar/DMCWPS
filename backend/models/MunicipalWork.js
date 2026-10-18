const m = require('mongoose');
const s = new m.Schema({
  complaint: { type: m.Schema.Types.ObjectId, ref: 'Complaint', required: true },
  team: String, department: String, assignedBy: { type: m.Schema.Types.ObjectId, ref: 'User' },
  status: { type: String, enum: ['Assigned', 'In Progress', 'On Hold', 'Completed'], default: 'Assigned' }, notes: String,
}, { timestamps: true });
s.index({ complaint: 1 }, { unique: true });
module.exports = m.model('MunicipalWork', s);
