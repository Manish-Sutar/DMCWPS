// One place that permanently removes complaints and everything attached to them (used by delete, bulk delete and the demo-data purge).
const Complaint = require('../models/Complaint'), Prediction = require('../models/Prediction'), Work = require('../models/MunicipalWork'), Feedback = require('../models/Feedback');
const ComplaintEvent = require('../models/ComplaintEvent'), Notification = require('../models/Notification'), EmailOutbox = require('../models/EmailOutbox'), User = require('../models/User'), cloud = require('../utils/cloudinary');
const { isPlaceholder } = require('../lib/emailControl'), Support = require('../models/Support'), Appeal = require('../models/Appeal'), StaffAlert = require('../models/StaffAlert');
exports.removeComplaints = async filter => {
  const list = await Complaint.find(filter).select('_id imagePublicId resolution attachments');
  if (!list.length) return 0;
  const ids = list.map(c => c._id), pics = list.flatMap(c => [c.imagePublicId, c.resolution && c.resolution.imagePublicId, ...(c.attachments || []).map(a => a.publicId)]).filter(Boolean);
  for (const p of pics) { try { await cloud.remove(p); } catch (e) { console.warn('[Cloudinary] could not delete image', p, e.message); } }
  const f = { complaint: { $in: ids } };
  await Promise.all([Prediction.deleteMany(f), Work.deleteMany(f), Feedback.deleteMany(f), ComplaintEvent.deleteMany(f), Notification.deleteMany(f), EmailOutbox.deleteMany(f), Support.deleteMany(f), Appeal.deleteMany(f), StaffAlert.deleteMany(f)]);
  await Complaint.deleteMany({ _id: { $in: ids } });
  return ids.length;
};
// Complaints nobody really filed: demo seed data, the live simulator, and anything owned by a placeholder (demo) account.
// strict (used automatically at start-up): only the three built-in demo accounts count, so a real person who happens to use an odd address is never touched.
// Not strict (the explicit admin "purge demo data" button): any placeholder-address citizen counts too.
exports.DEMO_EMAILS = ['admin@dmwps.gov', 'officer@dmwps.gov', 'citizen@dmwps.gov'];
exports.demoFilter = async ({ strict = false } = {}) => {
  const demoUsers = (await User.find({ role: 'citizen' }).select('_id email')).filter(u => (strict ? exports.DEMO_EMAILS.includes(String(u.email).toLowerCase()) : isPlaceholder(u.email))).map(u => u._id);
  return { $or: [{ isDemo: true }, { description: 'Auto-generated live report' }, { address: 'Live report' }, ...(demoUsers.length ? [{ citizen: { $in: demoUsers } }] : [])] };
};
