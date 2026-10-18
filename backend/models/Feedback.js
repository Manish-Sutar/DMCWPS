const m = require('mongoose');
const s = new m.Schema({
  complaint: { type: m.Schema.Types.ObjectId, ref: 'Complaint', required: true },
  citizen: { type: m.Schema.Types.ObjectId, ref: 'User' },
  rating: { type: Number, min: 1, max: 5, required: true }, comment: { type: String, maxlength: 500 },
}, { timestamps: true });
s.index({ complaint: 1, citizen: 1 }, { unique: true, partialFilterExpression: { citizen: { $exists: true } } }); // one rating per citizen per complaint
module.exports = m.model('Feedback', s);
