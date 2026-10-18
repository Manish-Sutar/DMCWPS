const r = require('express').Router(), mongoose = require('mongoose'), multer = require('multer'), rateLimit = require('express-rate-limit');
const Complaint = require('../models/Complaint'), Feedback = require('../models/Feedback'), Work = require('../models/MunicipalWork'), Prediction = require('../models/Prediction'), ComplaintEvent = require('../models/ComplaintEvent'), Notification = require('../models/Notification'), EmailOutbox = require('../models/EmailOutbox');
const { protect, role } = require('../middleware/auth'), { createComplaint, getQueue, getClosed } = require('../utils/complaintService');
const cloud = require('../utils/cloudinary'), { analyze } = require('../utils/analysis'), wrap = require('../utils/wrap'), act = require('../utils/activity');
const { WORK_TYPES } = require('../utils/features'), lifecycle = require('../services/lifecycle'), notify = require('../services/notify');
const access = require('../lib/access'), vis = require('../lib/visibility'), sm = require('../lib/stateMachine'), cfg = require('../config');
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: cloud.MAX_BYTES, files: 3, fields: 20 } });
const replyFiles = upload.fields([{ name: 'images', maxCount: 3 }, { name: 'image', maxCount: 3 }]);   // citizen reply: up to 3 photos
const oneFile = req => (req.files && req.files.image && req.files.image[0]) || req.file;
const submitLimit = rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false, message: { message: 'Too many complaints submitted. Please try again later.' } });
const actionLimit = rateLimit({ windowMs: 60 * 1000, limit: 60, standardHeaders: true, legacyHeaders: false, message: { message: 'Too many requests. Please slow down.' } });
const bool = v => v === true || v === 'true' || v === 'on' || v === '1';
const SEVERITIES = ['Low', 'Medium', 'High'], bad = id => !mongoose.isValidObjectId(id);
const esc = s => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const km = (a, b, c, d) => { const R = 6371000, t = x => x * Math.PI / 180, h = Math.sin(t(c - a) / 2) ** 2 + Math.cos(t(a)) * Math.cos(t(c)) * Math.sin(t(d - b) / 2) ** 2; return Math.round(2 * R * Math.asin(Math.sqrt(h))); };
const pageOf = q => { const page = Math.max(1, parseInt(q.page, 10) || 1), limit = Math.min(50, Math.max(1, parseInt(q.limit, 10) || 10)); return { page, limit }; };
const CITIZEN_ACTIONS = ['provide_info', 'reopen', 'feedback', 'withdraw', 'appeal'];
const dup = require('../lib/duplicates'), support = require('../services/support'), Support = require('../models/Support'), pdf = require('../lib/pdf'), Appeal = require('../models/Appeal');
const sendPdf = (res, buf, name) => res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${name}"`, 'Cache-Control': 'no-store' }).send(buf);
r.use(protect);

// ---------- citizen: is this problem already reported nearby? (same type, still open, within ~200 m). No reporter details are shared. ----------
r.get('/nearby', role('citizen', 'admin'), wrap(async (req, res) => {
  const lat = Number(req.query.lat), lng = Number(req.query.lng), workType = String(req.query.workType || '');
  if (!WORK_TYPES.includes(workType) || !Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return res.status(400).json({ message: 'A valid location and problem type are required' });
  const list = await Complaint.find({ workType, status: { $nin: sm.CLOSED_STATES }, location: { $geoWithin: { $centerSphere: [[lng, lat], dup.RADIUS_M / 6378100] } } }).select('workType status address latitude longitude imageUrl createdAt supportCount referenceNo citizen').limit(30);
  const mine = new Set((await Support.find({ user: req.user._id, complaint: { $in: list.map(c => c._id) } })).map(x => String(x.complaint)));
  res.set('Cache-Control', 'no-store'); res.json({ radiusM: dup.RADIUS_M, items: dup.rank(list, { lat, lng, workType, userId: req.user._id }).map(x => ({ ...x, supported: mine.has(x.id) })).slice(0, 5) });
}));
r.post('/support/:id', role('citizen'), actionLimit, wrap(async (req, res) => res.json(await support.add(req.user, req.params.id))));
// complaints this citizen supports: status only, nothing about the reporter or their replies
const supportedView = (c, sup) => ({ id: String(c._id), referenceNo: c.referenceNo, workType: c.workType, address: c.address || '', status: c.status, updatedAt: c.updatedAt, expectedBy: c.dueAt && !sm.CLOSED_STATES.includes(c.status) ? c.dueAt : null, supportedAt: sup.createdAt, viaMerge: sup.via === 'merged' });
r.get('/supported', role('citizen'), wrap(async (req, res) => {
  const sup = await Support.find({ user: req.user._id }).sort('-createdAt').limit(50), cs = await Complaint.find({ _id: { $in: sup.map(s => s.complaint) } }).select('referenceNo workType address status updatedAt dueAt');
  const by = new Map(cs.map(c => [String(c._id), c])); res.set('Cache-Control', 'no-store'); res.json(sup.filter(s => by.get(String(s.complaint))).map(s => supportedView(by.get(String(s.complaint)), s)));
}));
const MILESTONES = ['assigned', 'reassigned', 'work_started', 'on_hold', 'resumed', 'escalated', 'resolved', 'closed', 'rejected', 'merged', 'withdrawn', 'reopened', 'duplicate_merged'];
r.get('/supported/:id', role('citizen'), wrap(async (req, res) => {
  if (bad(req.params.id)) return res.status(404).json({ message: 'Not found' });
  const sup = await Support.findOne({ complaint: req.params.id, user: req.user._id }); if (!sup) return res.status(404).json({ message: 'Not found' });
  const c = await Complaint.findById(req.params.id).select('referenceNo workType address status updatedAt dueAt'); if (!c) return res.status(404).json({ message: 'Not found' });
  const events = await ComplaintEvent.find({ complaint: c._id, type: { $in: MILESTONES } }).sort({ at: 1 }).limit(100);
  res.set('Cache-Control', 'no-store'); res.json({ complaint: supportedView(c, sup), timeline: events.map(e => ({ id: String(e._id), type: e.type, title: e.title, at: e.at })) });   // titles only: no reasons, replies or names
}));

// ---------- citizen: register a complaint (multipart/form-data: text fields + optional "image") ----------
r.post('/', role('citizen', 'admin'), submitLimit, upload.single('image'), wrap(async (req, res) => {
  const b = req.body || {}, lat = Number(b.latitude), lng = Number(b.longitude);
  if (!WORK_TYPES.includes(b.workType)) return res.status(400).json({ message: 'Please choose a valid problem type' });
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return res.status(400).json({ message: 'A valid location is required' });
  const body = { workType: b.workType, severity: SEVERITIES.includes(b.severity) ? b.severity : 'Medium', description: String(b.description || '').slice(0, 1000), address: String(b.address || '').slice(0, 200),
    latitude: lat, longitude: lng, emergencyRoute: bool(b.emergencyRoute), trafficImpact: bool(b.trafficImpact), roadType: ['main', 'collector', 'local'].includes(b.roadType) ? b.roadType : 'unknown' };   // whitelist: clients cannot set status, citizen, image fields...
  if (req.file) { const up = await cloud.upload(req.file); body.imageUrl = up.url; body.imagePublicId = up.publicId; }
  let c; try { c = await createComplaint(body, req.user._id, req.user); }
  catch (e) { if (body.imagePublicId) cloud.remove(body.imagePublicId).catch(() => {}); throw e; }
  const ev = await ComplaintEvent.findOne({ dedupeKey: `${c._id}:registered` }), d = ev ? (await notify.deliveryStates([ev], req.user)).get(String(ev._id)) : { state: 'pending' };
  res.status(201).json({ ...vis.citizenComplaint(c, cfg.policy), prediction: { priorityLevel: c.prediction.priorityLevel, priorityScore: c.prediction.priorityScore, explanation: c.prediction.explanation }, emailStatus: d.state, registered: !!ev });
}));

// ---------- citizen: own complaints only (whitelisted fields, never staff notes) ----------
r.get('/mine', role('citizen'), wrap(async (req, res) => {
  const { page, limit } = pageOf(req.query), f = { citizen: req.user._id };
  if (sm.STATUSES.includes(req.query.status)) f.status = req.query.status;
  const q = String(req.query.q || '').trim().slice(0, 60); if (q) f.$or = [{ referenceNo: new RegExp(esc(q), 'i') }, { workType: new RegExp(esc(q), 'i') }, { address: new RegExp(esc(q), 'i') }];
  const [items, total] = await Promise.all([Complaint.find(f).select('-activity -features').populate('prediction', 'priorityLevel').populate('assignedTo', 'name department').sort('-createdAt').skip((page - 1) * limit).limit(limit), Complaint.countDocuments(f)]);
  res.set('Cache-Control', 'no-store'); res.json({ items: items.map(c => vis.citizenComplaint(c, cfg.policy)), total, page, pages: Math.max(1, Math.ceil(total / limit)) });
}));
r.get('/mine/:id', role('citizen'), wrap(async (req, res) => {
  if (bad(req.params.id)) return res.status(404).json({ message: 'Not found' });
  const c = await Complaint.findOne({ _id: req.params.id, citizen: req.user._id }).select('-activity -features').populate('prediction', 'priorityLevel').populate('assignedTo', 'name department');
  if (!c) return res.status(404).json({ message: 'Not found' });
  const events = await ComplaintEvent.find({ complaint: c._id }).sort({ at: 1 }).limit(300), del = await notify.deliveryStates(events, req.user);
  const fb = await Feedback.findOne({ complaint: c._id, citizen: req.user._id }).select('rating comment createdAt');
  const lastReq = c.status === 'Info Requested' ? [...events].reverse().find(e => e.type === 'info_requested') : null;
  res.set('Cache-Control', 'no-store');
  res.json({ complaint: vis.citizenComplaint(c, cfg.policy, Date.now(), { feedback: fb }), timeline: events.map(e => vis.citizenEvent(e, del.get(String(e._id)))), appeal: await Appeal.findOne({ complaint: c._id, citizen: req.user._id }).select('status reason decisionNote createdAt decidedAt').then(a => a ? { status: a.status, reason: a.reason, decisionNote: a.status === 'Submitted' ? null : a.decisionNote, at: a.createdAt, decidedAt: a.decidedAt || null } : null), feedback: fb ? { rating: fb.rating, comment: fb.comment } : null, infoRequest: lastReq ? { message: lastReq.reason, at: lastReq.at } : null });
}));
r.get('/mine/:id/slip.pdf', role('citizen'), wrap(async (req, res) => {
  if (bad(req.params.id)) return res.status(404).json({ message: 'Not found' });
  const c = await Complaint.findOne({ _id: req.params.id, citizen: req.user._id }); if (!c) return res.status(404).json({ message: 'Not found' });
  sendPdf(res, pdf.slip({ c, citizenName: req.user.name, appName: cfg.appName, clientUrl: cfg.clientUrl, tz: cfg.timezone, expectedBy: c.dueAt }), `acknowledgment-${c.referenceNo || c._id}.pdf`);
}));
const closureFor = async (c, who, res) => { const fb = await Feedback.findOne({ complaint: c._id }), off = c.assignedTo && cfg.policy.showOfficerName !== false ? (c.assignedTo.name || '') : '';
  sendPdf(res, pdf.closure({ c, citizenName: who, officerName: off, rating: fb ? fb.rating : null, appName: cfg.appName, tz: cfg.timezone, reopenDays: cfg.policy.reopenWindowDays }), `closure-${c.referenceNo || c._id}.pdf`); };
r.get('/mine/:id/closure.pdf', role('citizen'), wrap(async (req, res) => {
  if (bad(req.params.id)) return res.status(404).json({ message: 'Not found' });
  const c = await Complaint.findOne({ _id: req.params.id, citizen: req.user._id }).populate('assignedTo', 'name'); if (!c) return res.status(404).json({ message: 'Not found' });
  if (!['Completed', 'Closed', 'Rejected', 'Withdrawn', 'Merged'].includes(c.status)) return res.status(409).json({ message: 'A closure note is available once the complaint is resolved or closed' });
  await closureFor(c, req.user.name, res);
}));
r.post('/mine/:id/actions/:action', role('citizen'), actionLimit, replyFiles, wrap(async (req, res) => {
  if (!CITIZEN_ACTIONS.includes(req.params.action)) return res.status(403).json({ message: 'Forbidden' });
  const c = await lifecycle.perform({ id: req.params.id, action: req.params.action, user: req.user, input: req.body || {}, files: req.params.action === 'provide_info' ? [...((req.files && req.files.images) || []), ...((req.files && req.files.image) || [])] : undefined, idempotencyKey: req.get('Idempotency-Key') });
  res.json(vis.citizenComplaint(c, cfg.policy));
}));

// ---------- staff ----------
r.get('/queue', role('officer', 'admin'), wrap(async (req, res) => { res.set('Cache-Control', 'no-store'); res.json(await getQueue(req.user)); }));
r.get('/closed', role('officer', 'admin'), wrap(async (req, res) => { res.set('Cache-Control', 'no-store'); res.json(await getClosed(req.user, pageOf(req.query))); }));
r.get('/:id', role('officer', 'admin'), wrap(async (req, res) => {
  if (bad(req.params.id)) return res.status(404).json({ message: 'Not found' });
  const c = await Complaint.findById(req.params.id).populate('prediction').populate('citizen', 'name email').populate('assignedTo', 'name department');
  if (!c || !c.prediction || !access.canView(req.user, c)) return res.status(404).json({ message: 'Not found' }); // another officer's complaint looks like a missing one
  const coords = c.location && c.location.coordinates;
  // $geoWithin (not $nearSphere) because it can be combined with the officer scope's $or; distances are computed below
  const nearbyQ = coords && coords.length === 2 ? Complaint.find({ _id: { $ne: c._id }, ...access.staffScope(req.user), location: { $geoWithin: { $centerSphere: [coords, 500 / 6378100] } } })
    .select('workType status address latitude longitude imageUrl prediction createdAt').populate('prediction', 'priorityScore priorityLevel riskScore').limit(20).catch(e => { console.error('[Complaints] nearby search failed:', e.message); return []; }) : [];
  const [work, feedback, analysis, near, events] = await Promise.all([Work.findOne({ complaint: c._id }), Feedback.find({ complaint: c._id }), analyze(c), nearbyQ, ComplaintEvent.find({ complaint: c._id }).sort({ at: 1 }).limit(300)]);
  const del = await notify.deliveryStates(events, c.citizen);
  const nearby = near.filter(n => n.prediction).sort((x, y) => km(c.latitude, c.longitude, x.latitude, x.longitude) - km(c.latitude, c.longitude, y.latitude, y.longitude)).slice(0, 8).map(n => ({ _id: n._id, workType: n.workType, status: n.status, address: n.address, latitude: n.latitude, longitude: n.longitude, imageUrl: n.imageUrl, createdAt: n.createdAt,
    distance: km(c.latitude, c.longitude, n.latitude, n.longitude), prediction: { priorityScore: n.prediction.priorityScore, priorityLevel: n.prediction.priorityLevel, riskScore: n.prediction.riskScore, explanation: [] } }));
  res.set('Cache-Control', 'no-store');
  res.json({ complaint: c, work, feedback, analysis, nearby, timeline: events.map(e => vis.citizenEvent(e, del.get(String(e._id)), true)), actions: sm.availableActions({ status: c.status, role: req.user.role, appealsEnabled: cfg.policy.appealsEnabled, resumeStatus: c.resumeStatus }).filter(a => a !== 'uphold_appeal' || c.appealStatus === 'Submitted'), appeal: await Appeal.findOne({ complaint: c._id }).select('status reason rating decisionNote createdAt decidedAt'), supporters: c.supportCount || 0, policy: { appealsEnabled: cfg.policy.appealsEnabled } });
}));
r.get('/:id/closure.pdf', role('officer', 'admin'), wrap(async (req, res) => {
  if (bad(req.params.id)) return res.status(404).json({ message: 'Not found' });
  const c = await Complaint.findById(req.params.id).populate('citizen', 'name').populate('assignedTo', 'name'); if (!c || !access.canView(req.user, c)) return res.status(404).json({ message: 'Not found' });
  await closureFor(c, c.citizen && c.citizen.name, res);
}));
// every status change: /api/complaints/:id/actions/<start_review|accept|reject|assign|acknowledge|start_work|progress|hold|resume|request_info|escalate|resolve|close|reopen|merge|uphold_appeal>
r.post('/:id/actions/:action', role('officer', 'admin'), actionLimit, replyFiles, wrap(async (req, res) => {
  if (['provide_info', 'feedback', 'withdraw', 'appeal'].includes(req.params.action)) return res.status(403).json({ message: 'Forbidden' });
  const c = await lifecycle.perform({ id: req.params.id, action: req.params.action, user: req.user, input: req.body || {}, file: req.params.action === 'resolve' ? oneFile(req) : undefined, idempotencyKey: req.get('Idempotency-Key') });
  res.json(c);
}));
r.post('/:id/notes', role('officer', 'admin'), actionLimit, wrap(async (req, res) => { // INTERNAL note: staff only, never shown to the citizen
  if (bad(req.params.id)) return res.status(404).json({ message: 'Not found' });
  const c = await Complaint.findById(req.params.id).select('assignedTo');
  if (!c || !access.canMutateAsStaff(req.user, c)) return res.status(404).json({ message: 'Not found' });
  const text = String(req.body.text || '').trim();
  if (!text) return res.status(400).json({ message: 'Note cannot be empty' });
  if (text.length > 500) return res.status(400).json({ message: 'Note is too long (500 characters max)' });
  await act.push(c._id, act.entry('note', req.user, text)); res.status(201).json({ ok: true });
}));
// ADMIN ONLY: permanently remove the complaint and everything attached to it
r.delete('/:id', role('admin'), wrap(async (req, res) => {
  if (bad(req.params.id)) return res.status(404).json({ message: 'Not found' });
  const c = await Complaint.findById(req.params.id);
  if (!c) return res.status(404).json({ message: 'Not found' });
  await require('../services/purge').removeComplaints({ _id: c._id });
  console.log(`[Admin] ${req.user.email} deleted complaint ${c.referenceNo || c._id}`);
  res.json({ ok: true, id: c._id });
}));
module.exports = r;
