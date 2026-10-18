// The ONLY place where a complaint changes state. Every call: authorise -> validate -> atomic update (state + staff audit + embedded event) -> timeline/notification/email.
const crypto = require('crypto'), mongoose = require('mongoose');
const Complaint = require('../models/Complaint'), Work = require('../models/MunicipalWork'), User = require('../models/User'), Feedback = require('../models/Feedback'), ComplaintEvent = require('../models/ComplaintEvent');
const sm = require('../lib/stateMachine'), access = require('../lib/access'), cfg = require('../config'), cloud = require('../utils/cloudinary'), notify = require('./notify'), socket = require('./socket');
const esc = require('../lib/escalation'), Support = require('../models/Support'), Appeal = require('../models/Appeal'), Prediction = require('../models/Prediction'), StaffAlert = require('../models/StaffAlert'), settings = require('./settings');
const DEPT = { 'Road Damage': 'Roads', 'Drainage Overflow': 'Drainage', 'Water Supply Leak': 'Water', 'Streetlight Failure': 'Electrical', 'Garbage Overflow': 'Sanitation', 'Fallen Tree': 'Parks' };
const http = (status, message) => Object.assign(new Error(message), { status });
const MAX_REPLY_PHOTOS = 3;
const WORK_STATUS = { assign: 'Assigned', start_work: 'In Progress', hold: 'On Hold', resolve: 'Completed' };

function staffText(action, from, to, o) {
  const tail = o.reason || o.note || o.message || o.summary || o.text || '';
  const base = { start_review: 'Review started', accept: 'Review completed: accepted', reject: 'Complaint rejected', assign: `${o.reassigned ? 'Reassigned' : 'Assigned'} to ${o.assigneeName}${o.team ? ' (' + o.team + ')' : ''}`,
    acknowledge: 'Assignment acknowledged', start_work: 'Work started', progress: 'Progress update sent to citizen', hold: 'Put on hold', resume: 'Work resumed', request_info: 'More information requested from citizen',
    provide_info: 'Citizen provided information', escalate: o.level === 2 ? 'Escalated to the administrator' : `Escalated to senior officer${o.seniorName ? ' ' + o.seniorName : ''}`, withdraw: 'Citizen withdrew the complaint', merge: 'Merged as a duplicate', appeal: 'Citizen appealed a Poor rating', uphold_appeal: 'Appeal not upheld: closure confirmed', resolve: 'Marked resolved', close: 'Closed', reopen: 'Reopened', feedback: 'Citizen feedback recorded' }[action] || action;
  return `${base}${from !== to ? ` (${from} -> ${to})` : ''}${tail ? ': ' + String(tail).slice(0, 300) : ''}`;
}

/* perform({ id, action, user, input, file (one photo, resolve), files (up to 3 photos, provide_info), idempotencyKey }) -> updated complaint document (populated for staff) */
async function perform({ id, action, user, input = {}, file, files, idempotencyKey }) {
  if (!sm.ACTIONS[action]) throw http(400, 'Unknown action');
  if (!mongoose.isValidObjectId(id)) throw http(404, 'Not found');
  const c = await Complaint.findById(id).populate('assignedTo', 'name department');
  if (!c) throw http(404, 'Not found');
  const A = sm.ACTIONS[action];
  if (user.role === 'citizen') { if (!access.isOwner(user, c)) throw http(404, 'Not found'); }                       // never reveal that someone else's complaint exists
  else if (user.role !== 'system' && !access.canMutateAsStaff(user, c)) throw http(403, 'This complaint is assigned to another officer');
  const dedupe = idempotencyKey ? `${c._id}:${A.event}:idem:${String(idempotencyKey).slice(0, 80)}` : null;
  if (dedupe && await ComplaintEvent.exists({ dedupeKey: dedupe })) return Complaint.findById(c._id).populate('prediction').populate('assignedTo', 'name department'); // safe replay

  const ev = sm.evaluate({ action, status: c.status, role: user.role, resumeStatus: c.resumeStatus, policy: cfg.policy });
  if (!ev.ok) throw http(ev.code === 'FORBIDDEN' ? 403 : ev.code === 'BAD_TRANSITION' ? 409 : 400, ev.message);
  const v = sm.validateInput(action, input); if (!v.ok) throw http(400, v.message);
  if (action === 'reopen' && user.role === 'citizen' && !require('../lib/visibility').reopenAllowed(c, cfg.policy)) throw http(403, c.status === 'Rejected' ? 'Appeals are not available for this complaint' : 'The period for reopening this complaint has ended');

  const now = new Date(), set = {}, inc = { rev: 1 }, extraPush = {}, post = {}; let appealDoc = null; let type = ev.event, ctx = {}, uploaded = null, o = {}, wt = null; const uploadedAll = [];   // every uploaded photo, so a failed save can remove them all
  switch (action) {
    case 'reject': ctx.reason = o.reason = v.value; break;
    case 'assign': {
      let target = user;
      if (input.officerId) {
        if (user.role === 'officer' && String(input.officerId) !== String(user._id)) throw http(403, 'Only an admin can assign a complaint to another officer');
        target = mongoose.isValidObjectId(input.officerId) ? await User.findOne({ _id: input.officerId, role: { $in: ['officer', 'admin'] }, status: 'active' }) : null;
      }
      if (!target) throw http(400, 'Officer not found or not active');
      const dept = String(input.department || target.department || DEPT[c.workType] || '').slice(0, 80), team = String(input.team || (DEPT[c.workType] ? DEPT[c.workType] + ' Team' : '')).slice(0, 80);
      Object.assign(set, { assignedTo: target._id, assignedAt: now, acknowledgedAt: null, assignedDepartment: dept, assignedTeam: team });
      o = { assigneeName: target.name, team, reassigned: !!c.assignedTo };
      if (c.assignedTo) type = 'reassigned';
      ctx = { assignment: { department: dept, officerName: target.name, assignedAt: now.toISOString() }, reason: String(input.reason || '').trim().slice(0, 300) };
      wt = { team, department: dept, assignedBy: user._id }; break; }
    case 'acknowledge':
      if (user.role === 'officer' && access.idOf(c.assignedTo) !== String(user._id)) throw http(403, 'Only the assigned officer can acknowledge this assignment');
      set.acknowledgedAt = now; break;
    case 'progress': ctx.note = o.note = v.value; break;
    case 'hold': set.resumeStatus = c.status; ctx.reason = o.reason = v.value; break;
    case 'request_info': set.resumeStatus = c.status; ctx.message = o.message = v.value; break;
    case 'resume': case 'start_work': break;
    case 'provide_info': {   // ONE reply = text + up to 3 photos; it becomes ONE card in the timeline
      o.text = v.value;
      const pics = (files && files.length ? files : file ? [file] : []);
      if (pics.length > MAX_REPLY_PHOTOS) throw http(400, `You can attach up to ${MAX_REPLY_PHOTOS} photos`);
      pics.forEach(f => cloud.validate(f));                      // validate ALL before uploading ANY
      try { for (const f of pics) uploadedAll.push(await cloud.upload(f)); } catch (e) { uploadedAll.forEach(u => cloud.remove(u.publicId).catch(() => {})); throw e; }
      if (uploadedAll.length) extraPush.attachments = { $each: uploadedAll.map(u => ({ url: u.url, publicId: u.publicId, note: v.value.slice(0, 200), at: now, by: 'citizen' })) };
      ctx.reply = { authorName: user.name || 'Citizen', text: v.value, images: uploadedAll.map(u => u.url) };
      break; }
    case 'escalate': {   // two steps: 1 = a senior officer, 2 = the administrator
      const step = esc.nextStep({ level: esc.levelOf(c), role: user.role, isCurrentSenior: access.idOf(c.escalatedTo) === String(user._id) });
      if (!step.ok) throw http(409, step.message);
      let to = step.to, senior = null;
      if (to === 1) {
        const seniors = await User.find({ role: 'officer', senior: true, status: 'active' }), loads = {};
        for (const sn of seniors) loads[String(sn._id)] = await Complaint.countDocuments({ escalatedTo: sn._id, status: { $nin: sm.CLOSED_STATES } });
        senior = esc.pickSenior(seniors, { dept: c.assignedDepartment || DEPT[c.workType], loads, exclude: access.idOf(c.assignedTo) });
        if (!senior) to = 2;                                              // nobody senior is configured: straight to the administrator
      }
      Object.assign(set, { escalated: true, escalatedAt: now, escalationLevel: to, escalatedTo: to === 1 ? senior._id : null });
      ctx = { reason: v.value, level: to }; Object.assign(o, { reason: v.value, level: to, seniorName: senior && senior.name }); post.escalation = { to, senior }; break; }
    case 'withdraw': set.closedAt = now; ctx.reason = o.reason = v.value; break;
    case 'appeal': {
      if (c.appealStatus) throw http(409, 'An appeal has already been made for this complaint');
      const fb = await Feedback.findOne({ complaint: c._id, citizen: user._id });
      if (!fb || fb.rating > 2) throw http(403, 'An appeal is only possible after a Poor rating (1 or 2 stars)');
      if (c.closedAt && Date.now() - new Date(c.closedAt).getTime() > cfg.policy.appealWindowDays * 864e5) throw http(403, 'The period for appealing has ended');
      try { appealDoc = await Appeal.create({ complaint: c._id, citizen: user._id, rating: fb.rating, reason: v.value, status: 'Submitted' }); } catch (e) { if (notify.isDup(e)) throw http(409, 'An appeal has already been made for this complaint'); throw e; }
      set.appealStatus = 'Submitted'; ctx.reason = o.reason = v.value; break; }
    case 'uphold_appeal':
      if (c.appealStatus !== 'Submitted') throw http(409, 'There is no open appeal on this complaint');
      set.appealStatus = 'Upheld'; ctx.reason = o.reason = v.value; post.appeal = { status: 'Upheld', note: v.value }; break;
    case 'merge': {
      const tid = input.targetId; if (!mongoose.isValidObjectId(tid) || String(tid) === String(c._id)) throw http(400, 'Choose another complaint to merge into');
      const target = await Complaint.findById(tid); if (!target) throw http(404, 'The complaint to merge into was not found');
      if (sm.CLOSED_STATES.includes(target.status)) throw http(409, 'You can only merge into a complaint that is still open');
      if (user.role !== 'admin' && !access.canView(user, target)) throw http(403, 'You cannot merge into a complaint assigned to another officer');
      set.mergedInto = target._id; ctx.mergedInto = { referenceNo: target.referenceNo }; o.text = `into ${target.referenceNo}`; post.merge = target; break; }
    case 'resolve':
      if ((await settings.getResolution()).requireAfterPhoto && !file) throw http(400, 'An after-photo is required to mark this complaint as resolved');
      if (file) uploaded = await cloud.upload(file);
      set.resolution = { summary: v.value, imageUrl: uploaded ? uploaded.url : undefined, imagePublicId: uploaded ? uploaded.publicId : undefined, at: now, by: user._id };
      ctx.resolution = { summary: v.value, imageUrl: uploaded ? uploaded.url : '' }; o.summary = v.value; break;
    case 'close': set.closedAt = now; break;
    case 'reopen': {
      Object.assign(set, { closedAt: null, escalated: false, escalationLevel: 0, escalatedTo: null, acknowledgedAt: null, slaBaseAt: now }); inc.reopenCount = 1; ctx.reason = o.reason = v.value;
      const pr = c.prediction ? await Prediction.findById(c.prediction) : null; set.dueAt = esc.dueAt(now, (pr && pr.priorityLevel) || 'Medium', await settings.getSla());   // the clock restarts on reopen
      if (user.role === 'admin' && c.appealStatus === 'Submitted') { set.appealStatus = 'Reopened'; post.appeal = { status: 'Reopened', note: v.value }; }
      break; }
    case 'feedback': {
      const rating = Number(input.rating); if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw http(400, 'Please choose a rating from 1 to 5');
      try { await Feedback.create({ complaint: c._id, citizen: user._id, rating, comment: String(input.comment || '').trim().slice(0, 500) }); }
      catch (e) { if (notify.isDup(e)) throw http(409, 'You have already rated this complaint'); throw e; }
      o.note = `Rating ${rating}/5`; break; }
  }
  if (ev.changesStatus) Object.assign(set, { status: ev.to, statusChangedAt: now });
  if (ev.changesStatus && action !== 'hold' && action !== 'request_info') set.resumeStatus = null;   // any other move (including an admin override) forgets where to resume
  const dedupeKey = dedupe || `${c._id}:${type}:${crypto.randomUUID()}`;
  const pending = { dedupeKey, type, fromStatus: c.status, toStatus: ev.to, ctx, actorRole: user.role, actorId: user._id || null, at: now.toISOString(), suppressDelivery: false };
  const entry = { at: now, type: action === 'feedback' ? 'feedback' : 'status', by: user._id, byName: user.name || 'System', text: staffText(action, c.status, ev.to, o) };
  const filter = { _id: c._id, status: c.status };                     // optimistic concurrency: fails if somebody else changed the status meanwhile
  const update = { $set: set, $inc: inc, $push: { activity: { $each: [entry], $slice: -200 }, pendingEvents: pending, ...extraPush } };
  let nc;
  try { nc = await Complaint.findOneAndUpdate(filter, update, { new: true }); }
  catch (e) { if (appealDoc) Appeal.deleteOne({ _id: appealDoc._id }).catch(() => {}); if (uploaded) cloud.remove(uploaded.publicId).catch(() => {}); uploadedAll.forEach(u => cloud.remove(u.publicId).catch(() => {})); throw e; }
  if (!nc) { if (appealDoc) Appeal.deleteOne({ _id: appealDoc._id }).catch(() => {}); if (uploaded) cloud.remove(uploaded.publicId).catch(() => {}); uploadedAll.forEach(u => cloud.remove(u.publicId).catch(() => {})); throw http(409, 'This complaint was just changed by someone else. Please refresh and try again.'); }
  if (wt) await Work.findOneAndUpdate({ complaint: c._id }, { ...wt, status: 'Assigned' }, { upsert: true }).catch(e => console.error('[Work] sync failed:', e.message));
  else if (WORK_STATUS[action] || action === 'resume') await Work.updateOne({ complaint: c._id }, { status: WORK_STATUS[action] || 'In Progress' }).catch(() => {});
  await afterCommit(nc, c, user, post, now);
  try { await notify.flushPending(nc._id); } catch (e) { console.error('[Lifecycle] event delivery deferred to the sweeper:', e.message); } // the state change is already safe in the database
  socket.emitToStaff('queue:changed', { id: String(nc._id), status: nc.status });
  return Complaint.findById(nc._id).populate('prediction').populate('citizen', 'name email').populate('assignedTo', 'name department');
}
// Follow-up work that is safe to repeat: appeal records, escalation alerts, moving supporters on a merge.
async function afterCommit(nc, before, user, post, now) {
  try {
    if (post.appeal) await Appeal.updateOne({ complaint: nc._id }, { $set: { status: post.appeal.status, decisionNote: String(post.appeal.note || '').slice(0, 500), decidedBy: user._id, decidedAt: now } });
    if (post.escalation) {
      const { to, senior } = post.escalation, msg = `${nc.referenceNo || 'A complaint'} (${nc.workType}) was escalated to ${to === 2 ? 'the administrator' : 'you as senior officer'}`;
      await StaffAlert.create({ user: to === 1 ? senior._id : null, audience: to === 2 ? 'admin' : 'staff', complaint: nc._id, kind: 'escalated', message: msg, referenceNo: nc.referenceNo });
      const payload = { complaintId: String(nc._id), referenceNo: nc.referenceNo, level: to, message: msg, at: now.toISOString() };
      if (to === 1) socket.emitToUser(String(senior._id), 'escalation:alert', payload); else socket.emitToStaff('escalation:alert', payload);
    }
    if (post.merge) {
      const target = post.merge, dups = await Support.find({ complaint: nc._id }); let added = 0;
      for (const uid of [before.citizen, ...dups.map(d => d.user)].filter(Boolean)) {
        if (String(uid) === String(target.citizen)) continue;
        const r = await Support.updateOne({ complaint: target._id, user: uid }, { $setOnInsert: { via: 'merged', fromComplaint: nc._id } }, { upsert: true }); if (r.upsertedCount > 0) added++;
      }
      await Complaint.updateOne({ _id: target._id }, { $inc: { supportCount: added, rev: 1 }, $push: { activity: { $each: [{ at: now, type: 'status', by: user._id, byName: user.name || 'System', text: `Duplicate ${nc.referenceNo} merged into this complaint (${added} supporter(s) added)` }], $slice: -200 },
        pendingEvents: { dedupeKey: `${target._id}:duplicate_merged:${nc._id}`, type: 'duplicate_merged', fromStatus: target.status, toStatus: target.status, ctx: {}, actorRole: user.role, actorId: user._id || null, at: now.toISOString(), suppressDelivery: false } } });
      await notify.flushPending(target._id); socket.emitToStaff('queue:changed', { id: String(target._id), status: target.status });
    }
  } catch (e) { console.error('[Lifecycle] follow-up step failed (the main change is saved):', e.message); }
}
module.exports = { perform, DEPT };
