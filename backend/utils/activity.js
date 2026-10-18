// Audit-trail helpers. Entries are appended with $push so they never clash with other writes to the complaint.
const Complaint = require('../models/Complaint');
exports.entry = (type, user, text) => ({ at: new Date(), type, by: user && user._id, byName: (user && user.name) || 'System', text: String(text).slice(0, 500) });
exports.push = (id, ...entries) => Complaint.updateOne({ _id: id }, { $push: { activity: { $each: entries, $slice: -200 } } });
