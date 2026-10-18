// Data rights and retention: "download my data", "delete my account", and the retention sweep.
const Complaint = require('../models/Complaint'), ComplaintEvent = require('../models/ComplaintEvent'), Notification = require('../models/Notification'), EmailOutbox = require('../models/EmailOutbox'), Feedback = require('../models/Feedback');
const Appeal = require('../models/Appeal'), Support = require('../models/Support'), LoginEvent = require('../models/LoginEvent'), User = require('../models/User'), Otp = require('../models/Otp'), RefreshToken = require('../models/RefreshToken');
const vis = require('../lib/visibility'), sm = require('../lib/stateMachine'), cloud = require('../utils/cloudinary'), purge = require('./purge'), settings = require('./settings'), cfg = require('../config');
const REMOVED = '[removed at the citizen\'s request]';
exports.exportData = async user => {
  const cs = user.role === 'citizen' ? await Complaint.find({ citizen: user._id }).limit(5000) : [], ids = cs.map(c => c._id);
  const [events, feedback, appeals, supports, notes, mails, logins] = await Promise.all([
    ids.length ? ComplaintEvent.find({ complaint: { $in: ids } }).sort({ at: 1 }) : [], Feedback.find({ citizen: user._id }), Appeal.find({ citizen: user._id }), Support.find({ user: user._id }),
    Notification.find({ user: user._id }).sort('-createdAt').limit(1000), EmailOutbox.find({ user: user._id }).sort('-createdAt').limit(1000), LoginEvent.find({ user: user._id }).sort('-at').limit(500)]);
  const sc = supports.length ? await Complaint.find({ _id: { $in: supports.map(s => s.complaint) } }).select('referenceNo workType status') : [], ref = new Map(sc.map(c => [String(c._id), c]));
  const byC = new Map(); for (const e of events) { const k = String(e.complaint); (byC.get(k) || byC.set(k, []).get(k)).push(vis.citizenEvent(e, null)); }
  return { generatedAt: new Date().toISOString(), about: 'Everything this portal holds about you that is tied to your account. Internal staff notes and priority scoring are not personal data of yours and are not included.',
    profile: { name: user.name, email: user.email, role: user.role, department: user.department || null, emailVerified: !!user.emailVerified, language: user.notificationPrefs && user.notificationPrefs.language, receiveOptionalEmails: user.notificationPrefs ? user.notificationPrefs.emailOptionalUpdates !== false : true, createdAt: user.createdAt, lastLoginAt: user.lastLoginAt || null, consent: user.consent || null },
    complaints: cs.map(c => ({ referenceNo: c.referenceNo, workType: c.workType, description: c.description, address: c.address, latitude: c.latitude, longitude: c.longitude, severity: c.severity, status: c.status, filedAt: c.createdAt, expectedBy: c.dueAt || null, closedAt: c.closedAt || null, photo: c.imageUrl || null, extraPhotos: (c.attachments || []).map(a => a.url), resolution: c.resolution ? { summary: c.resolution.summary, at: c.resolution.at, photo: c.resolution.imageUrl || null } : null, supporters: c.supportCount || 0, appealStatus: c.appealStatus || null, timeline: (byC.get(String(c._id)) || []).map(e => ({ at: e.at, type: e.type, title: e.title, summary: e.summary, reason: e.reason, reply: e.reply })) })),
    ratings: feedback.map(f => ({ complaint: f.complaint, rating: f.rating, comment: f.comment, at: f.createdAt })), appeals: appeals.map(a => ({ complaint: a.complaint, reason: a.reason, status: a.status, decision: a.decisionNote || null, at: a.createdAt })),
    complaintsISupport: supports.map(s => ({ referenceNo: (ref.get(String(s.complaint)) || {}).referenceNo, type: (ref.get(String(s.complaint)) || {}).workType, since: s.createdAt })),
    notifications: notes.map(n => ({ at: n.createdAt, title: n.title, body: n.body, read: !!n.readAt })), emailsSent: mails.map(m => ({ at: m.createdAt, to: m.to, subject: m.subject, status: m.status })),
    signIns: logins.map(l => ({ at: l.at, step: l.stage, success: l.success, reason: l.reason, ip: l.ip, device: l.userAgent })) };
};
// Deleting an account: personal data goes, the municipal WORK record (type, location, outcome) stays anonymously so open work is not lost.
exports.deleteAccount = async user => {
  if (user.role !== 'citizen') throw Object.assign(new Error('Staff accounts are managed by an administrator'), { status: 403 });
  const uid = String(user._id), cs = await Complaint.find({ citizen: user._id }), ids = cs.map(c => c._id);
  for (const c of cs) {
    for (const id of [c.imagePublicId, ...(c.attachments || []).map(a => a.publicId)].filter(Boolean)) { try { await cloud.remove(id); } catch (e) { console.warn('[Privacy] could not delete a photo:', e.message); } }   // the citizen's photos only; the officer's after-photo stays
    const activity = (c.activity || []).map(a => { const o = a && a.toObject ? a.toObject() : { ...a }; if (String(o.by) === uid) o.byName = 'Removed citizen'; return o; });
    await Complaint.updateOne({ _id: c._id }, { $set: { citizen: null, citizenRemoved: true, description: REMOVED, imageUrl: null, imagePublicId: null, attachments: [], activity } });
  }
  if (ids.length) await ComplaintEvent.updateMany({ complaint: { $in: ids }, actorRole: 'citizen' }, { $set: { reason: '', 'data.reply': null } });
  const sup = await Support.find({ user: user._id }); for (const s of sup) await Complaint.updateOne({ _id: s.complaint, supportCount: { $gt: 0 } }, { $inc: { supportCount: -1 } });
  await Promise.all([Support.deleteMany({ user: user._id }), Notification.deleteMany({ user: user._id }), EmailOutbox.deleteMany({ user: user._id }), LoginEvent.deleteMany({ user: user._id }), RefreshToken.deleteMany({ user: user._id }), Otp.deleteMany({ email: user.email }),
    Feedback.updateMany({ citizen: user._id }, { $set: { citizen: null, comment: '' } }), Appeal.updateMany({ citizen: user._id }, { $set: { citizen: null, reason: REMOVED } })]);
  await User.deleteOne({ _id: user._id });
  return { complaintsKept: ids.length };
};
// Retention sweep. dryRun only counts.
exports.runRetention = async ({ dryRun = false, now = Date.now() } = {}) => {
  const r = await settings.getRetention(), cut = d => new Date(now - d * 864e5), out = { complaints: 0, notifications: 0, emailLogs: 0, dryRun };
  if (r.closedComplaintsDays) { const f = { status: { $in: sm.CLOSED_STATES }, $or: [{ closedAt: { $lt: cut(r.closedComplaintsDays) } }, { closedAt: null, updatedAt: { $lt: cut(r.closedComplaintsDays) } }] };
    out.complaints = dryRun ? await Complaint.countDocuments(f) : await purge.removeComplaints(f); }
  const nf = { createdAt: { $lt: cut(r.notificationsDays) } }, ef = { createdAt: { $lt: cut(r.emailLogDays) }, status: { $nin: ['pending', 'sending', 'not_configured'] } };
  if (dryRun) { out.notifications = await Notification.countDocuments(nf); out.emailLogs = await EmailOutbox.countDocuments(ef); }
  else { out.notifications = ((await Notification.deleteMany(nf)) || {}).deletedCount || 0; out.emailLogs = ((await EmailOutbox.deleteMany(ef)) || {}).deletedCount || 0; }
  if (!dryRun && (out.complaints || out.notifications || out.emailLogs)) console.log(`[Retention] removed ${out.complaints} closed complaint(s), ${out.notifications} notification(s), ${out.emailLogs} e-mail log(s)`);
  return { ...out, settings: r };
};
