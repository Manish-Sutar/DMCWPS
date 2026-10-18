// "Add my support" instead of filing a duplicate. One support per citizen per complaint; supporters are notified of resolution / closure / merge.
const mongoose = require('mongoose'), Complaint = require('../models/Complaint'), Support = require('../models/Support'), notify = require('./notify'), socket = require('./socket'), sm = require('../lib/stateMachine');
const http = (status, message) => Object.assign(new Error(message), { status });
exports.DAILY_LIMIT = 20;
exports.add = async (user, id) => {
  if (!mongoose.isValidObjectId(id)) throw http(404, 'Not found');
  const c = await Complaint.findById(id).select('citizen status workType referenceNo'); if (!c) throw http(404, 'Not found');
  if (String(c.citizen) === String(user._id)) throw http(409, 'This is your own complaint');
  if (sm.CLOSED_STATES.includes(c.status)) throw http(409, 'This complaint is no longer open. You can report the problem again as a new complaint');
  if (await Support.countDocuments({ user: user._id, createdAt: { $gte: new Date(Date.now() - 864e5) } }) >= exports.DAILY_LIMIT) throw http(429, 'You have supported many complaints today. Please try again tomorrow');
  try { await Support.create({ complaint: c._id, user: user._id, via: 'support' }); } catch (e) { if (notify.isDup(e)) throw http(409, 'You already support this complaint'); throw e; }
  await Complaint.updateOne({ _id: c._id }, { $inc: { supportCount: 1 }, $push: { activity: { $each: [{ at: new Date(), type: 'note', byName: 'System', text: 'A citizen added their support (same problem reported again)' }], $slice: -200 } } });
  socket.emitToStaff('queue:changed', { id: String(c._id), status: c.status });
  return { supported: true, supportCount: ((await Complaint.findById(c._id).select('supportCount')) || {}).supportCount };
};
