const r = require('express').Router(), mongoose = require('mongoose'), bcrypt = require('bcryptjs'), crypto = require('crypto');
const User = require('../models/User'), Otp = require('../models/Otp'), Complaint = require('../models/Complaint'), EmailOutbox = require('../models/EmailOutbox'), Feedback = require('../models/Feedback'), ComplaintEvent = require('../models/ComplaintEvent');
const { protect, role } = require('../middleware/auth'), wrap = require('../utils/wrap'), cfg = require('../config'), { toCsv } = require('../lib/csv');
const tokens = require('../services/tokens'), otpService = require('../services/otpService'), settings = require('../services/settings'), socket = require('../services/socket'), outbox = require('../services/outbox'), jobs = require('../services/jobs'), email = require('../services/emailService');
const emailControl = require('../lib/emailControl'), emailRouting = require('../services/emailRouting'), lifecycle = require('../services/lifecycle'), purge = require('../services/purge'), Notification = require('../models/Notification');
const Appeal = require('../models/Appeal'), ml = require('../utils/ml'), engine = require('../services/priorityEngine'), cache = require('../services/conditionsCache'), dbState = require('../services/dbState'), sm = require('../lib/stateMachine');
r.use(protect, role('admin'));
const esc = s => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), bad = id => !mongoose.isValidObjectId(id);
const pageOf = q => ({ page: Math.max(1, parseInt(q.page, 10) || 1), limit: Math.min(100, Math.max(1, parseInt(q.limit, 10) || 20)) });
const mask = e => String(e || '').replace(/^(.).*(@.*)$/, '$1***$2');
const s = v => (typeof v === 'string' ? v : '');
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;
const userView = u => ({ id: u._id, name: u.name, email: u.email, role: u.role, department: u.department, senior: !!u.senior, status: u.status, emailVerified: u.emailVerified, lastLoginAt: u.lastLoginAt, createdAt: u.createdAt,
  emailBlocked: !!(u.emailControl && u.emailControl.blocked), emailBlockReason: (u.emailControl && u.emailControl.reason) || '', placeholderEmail: emailControl.isPlaceholder(u.email) });

// ----- accounts -----
r.get('/users', wrap(async (req, res) => {
  const { page, limit } = pageOf(req.query), f = {};
  if (['citizen', 'officer', 'admin'].includes(req.query.role)) f.role = req.query.role;
  if (['active', 'suspended', 'deactivated'].includes(req.query.status)) f.status = req.query.status;
  const q = s(req.query.q).trim().slice(0, 60); if (q) f.$or = [{ name: new RegExp(esc(q), 'i') }, { email: new RegExp(esc(q), 'i') }];
  const [items, total] = await Promise.all([User.find(f).select('-password').sort('-createdAt').skip((page - 1) * limit).limit(limit), User.countDocuments(f)]);
  res.json({ items: items.map(userView), total, page, pages: Math.max(1, Math.ceil(total / limit)) });
}));
r.post('/users', wrap(async (req, res) => { // only officers can be created here; administrators are never created through the API
  const name = s(req.body.name).trim(), em = s(req.body.email).trim().toLowerCase(), department = s(req.body.department).trim().slice(0, 80);
  if (name.length < 2 || name.length > 80) return res.status(400).json({ message: 'Please enter the officer\'s name' });
  if (!/^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/.test(em)) return res.status(400).json({ message: 'Please enter a valid email address' });
  if (await User.exists({ email: em })) return res.status(409).json({ message: 'An account with this email already exists' });
  const u = await User.create({ name, email: em, department, role: 'officer', emailVerified: true, password: await bcrypt.hash(crypto.randomBytes(24).toString('hex'), 10) });
  const sent = await otpService.issue(em, 'reset').catch(e => ({ error: e.message }));
  res.status(201).json({ user: userView(u), message: sent.error ? `Account created, but the setup code could not be e-mailed (${sent.error}). Ask the officer to use "Forgot password" later.` : 'Account created. A code was e-mailed so the officer can choose a password using "Forgot password".' });
}));
r.patch('/users/:id', wrap(async (req, res) => {
  if (bad(req.params.id)) return res.status(404).json({ message: 'Not found' });
  const u = await User.findById(req.params.id); if (!u) return res.status(404).json({ message: 'Not found' });
  if (req.body.status !== undefined) {
    if (!['active', 'suspended', 'deactivated'].includes(req.body.status)) return res.status(400).json({ message: 'Invalid status' });
    if (String(u._id) === String(req.user._id)) return res.status(400).json({ message: 'You cannot change your own account status' });
    u.status = req.body.status;
    if (u.status !== 'active') { await tokens.revokeAll(u._id); socket.disconnectUser(u._id).catch(() => {}); } // takes effect immediately
  }
  if (typeof req.body.senior === 'boolean') { if (u.role !== 'officer') return res.status(400).json({ message: 'Only officers can be marked as senior officers' }); u.senior = req.body.senior; }   // senior officers receive first-step escalations
  if (typeof req.body.department === 'string' && u.role === 'officer') u.department = req.body.department.trim().slice(0, 80);
  if (typeof req.body.name === 'string') { const n = req.body.name.trim(); if (n.length < 2 || n.length > 80) return res.status(400).json({ message: 'Please enter a name (2-80 characters)' }); u.name = n; }
  let retargeted = 0;
  if (typeof req.body.email === 'string' && req.body.email.trim().toLowerCase() !== u.email) {   // admin corrects the address; queued e-mails follow it
    const ne = req.body.email.trim().toLowerCase();
    if (!EMAIL_RE.test(ne) || ne.length > 254) return res.status(400).json({ message: 'Please enter a valid email address' });
    if (emailControl.isPlaceholder(ne)) return res.status(400).json({ message: 'That is a demo or placeholder address. Use the person\'s real e-mail address.' });
    if (await User.exists({ email: ne, _id: { $ne: u._id } })) return res.status(409).json({ message: 'Another account already uses this email address' });
    u.email = ne; u.emailVerified = true; await u.save(); retargeted = await emailRouting.retarget(u._id, ne);
  }
  // Manually verify an account (e.g. the person registered while e-mail delivery was down and never got their code). This does NOT need the OTP, and only an admin can do it.
  if (req.body.emailVerified === true && !u.emailVerified) {
    u.emailVerified = true; await Otp.deleteMany({ email: u.email, purpose: 'verify' });
    console.log(`[Admin] ${req.user.email} manually verified the e-mail of ${u.email}`);
  }
  if (req.body.emailBlocked !== undefined) {   // stop / allow every complaint e-mail to this person (portal notifications keep working)
    const on = req.body.emailBlocked === true || req.body.emailBlocked === 'true';
    u.emailControl = on ? { blocked: true, reason: s(req.body.reason).trim().slice(0, 200), by: req.user._id, at: new Date() } : { blocked: false };
    if (on) await EmailOutbox.updateMany({ user: u._id, status: { $in: ['pending', 'not_configured', 'failed'] } }, { $set: { status: 'blocked', statusReason: 'E-mails to this citizen were stopped by an administrator' } });
    console.log(`[Admin] ${req.user.email} ${on ? 'stopped' : 'resumed'} e-mails to user ${u._id}`);
  }
  await u.save(); res.json({ ...userView(u), retargeted });
}));

r.post('/users/:id/send-reset-code', wrap(async (req, res) => {   // helps a person who cannot sign in: a reset code goes to their CURRENT address
  if (bad(req.params.id)) return res.status(404).json({ message: 'Not found' });
  const u = await User.findById(req.params.id); if (!u) return res.status(404).json({ message: 'Not found' });
  if (emailControl.isPlaceholder(u.email)) return res.status(400).json({ message: 'This account has a demo address. Correct the e-mail address first.' });
  const sent = await otpService.issue(u.email, 'reset').catch(e => ({ error: e.message }));
  res.json({ message: sent.error ? `Could not send: ${sent.error}` : sent.sent ? 'A reset code was e-mailed.' : `Please wait ${sent.retryAfter}s before sending another code.` });
}));
r.delete('/users/:id', wrap(async (req, res) => {   // citizens and officers only; their complaints are kept (admin can delete those separately)
  if (bad(req.params.id)) return res.status(404).json({ message: 'Not found' });
  const u = await User.findById(req.params.id); if (!u) return res.status(404).json({ message: 'Not found' });
  if (u.role === 'admin') return res.status(400).json({ message: 'Administrator accounts cannot be deleted here' });
  if (u.role === 'citizen' && await Complaint.exists({ citizen: u._id }) && req.query.withComplaints !== '1') return res.status(409).json({ message: 'This citizen has complaints. Delete the account together with its complaints, or suspend it instead.', code: 'HAS_COMPLAINTS' });
  if (req.query.withComplaints === '1') await purge.removeComplaints({ citizen: u._id });
  await Complaint.updateMany({ assignedTo: u._id }, { $set: { assignedTo: null, acknowledgedAt: null } });
  await Promise.all([Notification.deleteMany({ user: u._id }), EmailOutbox.deleteMany({ user: u._id }), tokens.revokeAll(u._id)]); socket.disconnectUser(u._id).catch(() => {});
  await u.deleteOne(); console.log(`[Admin] ${req.user.email} deleted account ${u.email}`); res.json({ ok: true });
}));

// ----- e-mail control: global pause, per-complaint mute, cancel queued mail -----
r.get('/email-settings', wrap(async (req, res) => {
  const [ec, blockedUsers, mutedComplaints] = await Promise.all([settings.getEmailControl(true), User.countDocuments({ 'emailControl.blocked': true }), Complaint.countDocuments({ emailMuted: true })]);
  res.json({ ...ec, smtpConfigured: email.enabled(), provider: email.info(), blockedUsers, mutedComplaints });
}));
// Sends ONE test message to the ADMIN'S OWN address (never to anyone else) so the e-mail setup can be verified before go-live.
r.post('/email/test', wrap(async (req, res) => {
  if (!email.enabled()) return res.status(409).json({ message: 'E-mail is not configured. Check the [Email] lines in the server log and .env.', provider: email.info() });
  try { await email.send({ to: req.user.email, subject: `${cfg.appName}: test e-mail`, text: 'This is a test message from the municipal complaint portal. If you can read it, e-mail sending works.', html: '<p>This is a test message from the municipal complaint portal. If you can read it, e-mail sending works.</p>' }); res.json({ ok: true, to: req.user.email, provider: email.info() }); }
  catch (e) { res.status(502).json({ message: 'Sending failed: ' + email.sanitizeError(e), provider: email.info() }); }
}));
r.put('/email-settings', wrap(async (req, res) => {
  const ec = await settings.setEmailControl({ paused: req.body.paused === true || req.body.paused === 'true', reason: s(req.body.reason) }, req.user._id);
  console.log(`[Admin] ${req.user.email} ${ec.paused ? 'PAUSED' : 'resumed'} all e-mails`); if (!ec.paused) outbox.kick(); res.json(ec);
}));
r.patch('/complaints/:id/email-mute', wrap(async (req, res) => {
  if (bad(req.params.id)) return res.status(404).json({ message: 'Not found' });
  const on = req.body.muted === true || req.body.muted === 'true', reason = s(req.body.reason).trim().slice(0, 200);
  const c = await Complaint.findByIdAndUpdate(req.params.id, { $set: { emailMuted: on, emailMutedReason: on ? reason : undefined }, $push: { activity: { at: new Date(), type: 'note', by: req.user._id, byName: req.user.name, text: `${on ? 'E-mails stopped' : 'E-mails resumed'} for this complaint by an administrator${on && reason ? ': ' + reason : ''}` } } }, { new: true }).select('emailMuted');
  if (!c) return res.status(404).json({ message: 'Not found' });
  if (on) await EmailOutbox.updateMany({ complaint: c._id, status: { $in: ['pending', 'not_configured', 'failed'] } }, { $set: { status: 'blocked', statusReason: 'E-mails for this complaint were stopped by an administrator' } });
  res.json({ ok: true, emailMuted: c.emailMuted });
}));
r.post('/notifications/cancel', wrap(async (req, res) => {   // cancel everything still waiting for one citizen / one complaint (or all)
  const f = { status: { $in: ['pending', 'not_configured', 'failed', 'blocked'] } };
  if (req.body.userId) { if (bad(req.body.userId)) return res.status(400).json({ message: 'Invalid user' }); f.user = req.body.userId; }
  else if (req.body.complaintId) { if (bad(req.body.complaintId)) return res.status(400).json({ message: 'Invalid complaint' }); f.complaint = req.body.complaintId; }
  else if (req.body.all !== true) return res.status(400).json({ message: 'Say what to cancel: userId, complaintId or all' });
  const out = await EmailOutbox.updateMany(f, { $set: { status: 'cancelled', statusReason: 'Cancelled by an administrator', lockedUntil: null } }); res.json({ cancelled: out.modifiedCount });
}));
r.post('/notifications/:id/cancel', wrap(async (req, res) => {
  if (bad(req.params.id)) return res.status(404).json({ message: 'Not found' });
  const x = await EmailOutbox.findOneAndUpdate({ _id: req.params.id, status: { $in: ['pending', 'not_configured', 'failed', 'blocked'] } }, { $set: { status: 'cancelled', statusReason: 'Cancelled by an administrator' } }, { new: true });
  if (!x) return res.status(409).json({ message: 'Only waiting e-mails can be cancelled (it may already have been sent)' }); res.json({ ok: true });
}));

// ----- every complaint, with bulk actions (reject / close / delete at any time) -----
r.get('/complaints', wrap(async (req, res) => {
  const { page, limit } = pageOf(req.query), f = {}; if (sm.STATUSES.includes(req.query.status)) f.status = req.query.status;
  const q = s(req.query.q).trim().slice(0, 60);
  if (q) { const ids = (await User.find({ $or: [{ email: new RegExp(esc(q), 'i') }, { name: new RegExp(esc(q), 'i') }] }).select('_id').limit(50)).map(u => u._id);
    f.$or = [{ referenceNo: new RegExp(esc(q), 'i') }, { workType: new RegExp(esc(q), 'i') }, { address: new RegExp(esc(q), 'i') }, ...(ids.length ? [{ citizen: { $in: ids } }] : [])]; }
  const [items, total] = await Promise.all([Complaint.find(f).select('referenceNo workType status address createdAt emailMuted isDemo escalated escalationLevel appealStatus dueAt supportCount').populate('citizen', 'name email emailControl').populate('assignedTo', 'name').sort('-createdAt').skip((page - 1) * limit).limit(limit), Complaint.countDocuments(f)]);
  res.json({ items: items.map(c => ({ id: c._id, referenceNo: c.referenceNo, workType: c.workType, status: c.status, address: c.address, createdAt: c.createdAt, escalated: !!c.escalated, escalationLevel: c.escalationLevel || (c.escalated ? 1 : 0), appealStatus: c.appealStatus || null, supportCount: c.supportCount || 0, overdue: require('../lib/escalation').isOverdue(c), dueAt: c.dueAt || null, emailMuted: !!c.emailMuted, isDemo: !!c.isDemo,
    citizen: c.citizen ? { id: c.citizen._id, name: c.citizen.name, email: c.citizen.email, emailBlocked: !!(c.citizen.emailControl && c.citizen.emailControl.blocked) } : null, assignedTo: c.assignedTo ? c.assignedTo.name : null })), total, page, pages: Math.max(1, Math.ceil(total / limit)) });
}));
r.post('/complaints/bulk', wrap(async (req, res) => {
  const ids = (Array.isArray(req.body.ids) ? req.body.ids : []).filter(i => !bad(i)).slice(0, 50), action = s(req.body.action);
  if (!ids.length) return res.status(400).json({ message: 'Select at least one complaint' });
  if (!['reject', 'close', 'delete'].includes(action)) return res.status(400).json({ message: 'Unknown bulk action' });
  if (action === 'delete') { const n = await purge.removeComplaints({ _id: { $in: ids } }); console.log(`[Admin] ${req.user.email} bulk-deleted ${n} complaint(s)`); return res.json({ done: n, failed: [] }); }
  const done = [], failed = [];
  for (const id of ids) { try { await lifecycle.perform({ id, action, user: req.user, input: { reason: s(req.body.reason) } }); done.push(id); } catch (e) { failed.push({ id, message: e.message }); } }
  res.json({ done: done.length, failed });
}));

// ----- privacy: retention settings (with a dry run that only counts) and the personal-data breach register -----
r.get('/retention', wrap(async (req, res) => res.json({ settings: await settings.getRetention(), preview: await require('../services/privacy').runRetention({ dryRun: true }), loginHistoryDays: cfg.loginHistoryDays })));
r.put('/retention', wrap(async (req, res) => { const v = await settings.setRetention(req.body || {}, req.user._id); res.json({ settings: v, preview: await require('../services/privacy').runRetention({ dryRun: true }) }); }));
r.post('/retention/run', wrap(async (req, res) => res.json(await require('../services/privacy').runRetention({ dryRun: req.body && req.body.dryRun === true }))));
const Breach = require('../models/BreachIncident'), breach = require('../lib/privacy');
const breachView = b => ({ id: b._id, title: b.title, description: b.description, awareAt: b.awareAt, affectedCount: b.affectedCount, dataTypes: b.dataTypes || [], status: b.status, steps: b.steps || {}, createdAt: b.createdAt, ...breach.progress(b) });
r.get('/breaches', wrap(async (req, res) => res.json({ steps: breach.STEPS, items: (await Breach.find({}).sort('-awareAt').limit(100)).map(breachView) })));
r.post('/breaches', wrap(async (req, res) => {
  const title = s(req.body.title).trim().slice(0, 120), at = req.body.awareAt ? new Date(req.body.awareAt) : new Date(); if (title.length < 3) return res.status(400).json({ message: 'Give the incident a short title' }); if (isNaN(at) || at > new Date(Date.now() + 6e4)) return res.status(400).json({ message: 'The time you became aware cannot be in the future' });
  const b = await Breach.create({ title, description: s(req.body.description).slice(0, 2000), awareAt: at, affectedCount: Number.isFinite(+req.body.affectedCount) ? Math.max(0, Math.round(+req.body.affectedCount)) : undefined, dataTypes: Array.isArray(req.body.dataTypes) ? req.body.dataTypes.map(x => s(x).slice(0, 40)).slice(0, 10) : [], status: 'open', steps: {}, createdBy: req.user._id });
  console.warn(`[Privacy] breach incident registered: "${title}". CERT-In report due by ${breach.deadlines(at).certIn.toISOString()}; Board detailed report by ${breach.deadlines(at).boardDetailed.toISOString()}`);
  res.status(201).json(breachView(b));
}));
r.patch('/breaches/:id', wrap(async (req, res) => {
  if (bad(req.params.id)) return res.status(404).json({ message: 'Not found' }); const b = await Breach.findById(req.params.id); if (!b) return res.status(404).json({ message: 'Not found' });
  const steps = { ...(b.steps || {}) };
  if (req.body.step) { const key = s(req.body.step); if (!breach.STEPS.some(x => x.key === key)) return res.status(400).json({ message: 'Unknown step' }); steps[key] = req.body.done === false ? { done: false } : { done: true, at: new Date(), by: req.user.name, note: s(req.body.note).slice(0, 500) }; b.steps = steps; if (b.markModified) b.markModified('steps'); }
  if (['open', 'contained', 'closed'].includes(req.body.status)) b.status = req.body.status; if (typeof req.body.description === 'string') b.description = req.body.description.slice(0, 2000);
  if (Number.isFinite(+req.body.affectedCount) && req.body.affectedCount !== '') b.affectedCount = Math.max(0, Math.round(+req.body.affectedCount));
  await b.save(); res.json(breachView(b));
}));
// ----- login history: every sign-in step of every account (admins only) -----
r.get('/login-history', wrap(async (req, res) => {
  const { page, limit } = pageOf(req.query), f = {};
  if (req.query.success === 'true' || req.query.success === 'false') f.success = req.query.success === 'true';
  if (['citizen', 'officer', 'admin'].includes(req.query.role)) f.role = req.query.role;
  const q = s(req.query.q).trim().slice(0, 60); if (q) f.email = new RegExp(esc(q), 'i');
  const [items, total] = await Promise.all([require('../models/LoginEvent').find(f).sort('-at').skip((page - 1) * limit).limit(limit), require('../models/LoginEvent').countDocuments(f)]);
  res.json({ items: items.map(require('../services/loginHistory').view), total, page, pages: Math.max(1, Math.ceil(total / limit)), retentionDays: cfg.loginHistoryDays });
}));
// ----- appeals (Poor rating after closure): review, then uphold the closure or reopen the complaint -----
r.get('/appeals', wrap(async (req, res) => {
  const { page, limit } = pageOf(req.query), f = ['Submitted', 'Upheld', 'Reopened'].includes(req.query.status) ? { status: req.query.status } : {};
  const [items, total] = await Promise.all([Appeal.find(f).sort('-createdAt').skip((page - 1) * limit).limit(limit).populate('citizen', 'name email').populate('complaint', 'referenceNo workType address status'), Appeal.countDocuments(f)]);
  res.json({ items: items.map(a => ({ id: a._id, complaintId: a.complaint && a.complaint._id, referenceNo: a.complaint && a.complaint.referenceNo, workType: a.complaint && a.complaint.workType, complaintStatus: a.complaint && a.complaint.status, citizen: a.citizen ? { name: a.citizen.name, email: a.citizen.email } : null,
    rating: a.rating, reason: a.reason, status: a.status, decisionNote: a.decisionNote || null, createdAt: a.createdAt, decidedAt: a.decidedAt || null })), total, page, pages: Math.max(1, Math.ceil(total / limit)), open: await Appeal.countDocuments({ status: 'Submitted' }) });
}));
// ----- officer performance: average resolution time, on-time %, average rating, reopen rate -----
r.get('/officer-performance', wrap(async (req, res) => {
  const days = Math.min(730, Math.max(7, parseInt(req.query.days, 10) || 90)), since = new Date(Date.now() - days * 864e5);
  const cs = await Complaint.find({ 'resolution.at': { $gte: since }, 'resolution.by': { $ne: null } }).select('createdAt dueAt reopenCount resolution assignedTo').limit(5000);
  const ids = [...new Set(cs.map(c => String(c.resolution.by)))], users = await User.find({ _id: { $in: ids } }).select('name department'), uname = new Map(users.map(u => [String(u._id), u]));
  const fbs = await Feedback.find({ complaint: { $in: cs.map(c => c._id) } }).select('complaint rating'), fb = new Map(fbs.map(f => [String(f.complaint), f.rating]));
  const rows = cs.map(c => { const u = uname.get(String(c.resolution.by)); return { officerId: c.resolution.by, officerName: u ? u.name : 'Former officer', department: u && u.department, createdAt: c.createdAt, resolvedAt: c.resolution.at, dueAt: c.dueAt, reopenCount: c.reopenCount || 0, rating: fb.has(String(c._id)) ? fb.get(String(c._id)) : null }; });
  res.json({ days, officers: require('../lib/performance').summarize(rows), note: 'Counted by the officer who marked the complaint resolved. On-time % only includes complaints that had an expected-by date.' });
}));

// ----- demo / simulated data -----
r.get('/demo-data', wrap(async (req, res) => res.json({ complaints: await Complaint.countDocuments(await purge.demoFilter()), accounts: await User.countDocuments({ email: { $in: require('../services/demoCleanup').DEMO_EMAILS } }) })));
r.post('/demo-data/purge', wrap(async (req, res) => { if (req.body.confirm !== true) return res.status(400).json({ message: 'Confirmation required' }); res.json(await require('../services/demoCleanup').run({ log: () => {}, broad: true })); }));

// ----- notification delivery monitoring -----
r.get('/notifications', wrap(async (req, res) => {
  const { page, limit } = pageOf(req.query), f = {}; if (['pending', 'sending', 'sent', 'failed', 'not_configured', 'blocked', 'skipped', 'cancelled'].includes(req.query.status)) f.status = req.query.status;
  const qq = s(req.query.q).trim().slice(0, 80); if (qq) f.to = new RegExp(esc(qq), 'i');
  const [items, total] = await Promise.all([EmailOutbox.find(f).select('-html -text').populate('complaint', 'referenceNo').sort('-createdAt').skip((page - 1) * limit).limit(limit), EmailOutbox.countDocuments(f)]);
  res.json({ stats: await outbox.stats(), items: items.map(x => ({ id: x._id, userId: x.user, to: x.to, statusReason: x.statusReason, type: x.type, subject: x.subject, status: x.status, attempts: x.attempts, nextAttemptAt: x.nextAttemptAt, lastError: x.lastError, sentAt: x.sentAt, createdAt: x.createdAt, referenceNo: x.complaint && x.complaint.referenceNo })), total, page, pages: Math.max(1, Math.ceil(total / limit)) });
}));
r.post('/notifications/:id/retry', wrap(async (req, res) => {
  if (bad(req.params.id)) return res.status(404).json({ message: 'Not found' });
  const x = await EmailOutbox.findOneAndUpdate({ _id: req.params.id, status: { $in: ['failed', 'not_configured', 'cancelled', 'skipped'] } }, { $set: { status: email.enabled() ? 'pending' : 'not_configured', attempts: 0, nextAttemptAt: new Date(), lastError: null } }, { new: true });
  if (!x) return res.status(409).json({ message: 'Only failed, cancelled or unconfigured emails can be retried (blocked ones: resume e-mails for that citizen first)' }); outbox.kick(); res.json({ ok: true, status: x.status });
}));

// ----- audit trail (every staff action, newest first) -----
r.get('/audit', wrap(async (req, res) => {
  const { page, limit } = pageOf(req.query), match = {}; const q = s(req.query.q).trim().slice(0, 40); if (q) match.referenceNo = new RegExp(esc(q), 'i');
  const base = [{ $match: match }, { $unwind: '$activity' }];
  const [rows, cnt] = await Promise.all([Complaint.aggregate([...base, { $sort: { 'activity.at': -1 } }, { $skip: (page - 1) * limit }, { $limit: limit }, { $project: { _id: 0, complaintId: '$_id', referenceNo: 1, workType: 1, at: '$activity.at', type: '$activity.type', by: '$activity.byName', text: '$activity.text' } }]), Complaint.aggregate([...base, { $count: 'n' }])]);
  const total = cnt[0] ? cnt[0].n : 0; res.json({ items: rows, total, page, pages: Math.max(1, Math.ceil(total / limit)) });
}));

// ----- analytics: everything is computed from the database -----
r.get('/analytics', wrap(async (req, res) => {
  const since = new Date(Date.now() - 30 * 864e5), CLOSED = sm.CLOSED_STATES, sla = await settings.getSla();
  const [byStatus, byType, perDay, resolved, workload, hot, fb, openRows] = await Promise.all([
    Complaint.aggregate([{ $group: { _id: '$status', n: { $sum: 1 } } }]), Complaint.aggregate([{ $group: { _id: '$workType', n: { $sum: 1 } } }, { $sort: { n: -1 } }]),
    Complaint.aggregate([{ $match: { createdAt: { $gte: since } } }, { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt', timezone: cfg.timezone } }, n: { $sum: 1 } } }, { $sort: { _id: 1 } }]),
    Complaint.aggregate([{ $match: { 'resolution.at': { $exists: true } } }, { $group: { _id: null, n: { $sum: 1 }, avgHours: { $avg: { $divide: [{ $subtract: ['$resolution.at', '$createdAt'] }, 3600000] } } } }]),
    Complaint.aggregate([{ $match: { assignedTo: { $ne: null }, status: { $nin: CLOSED } } }, { $group: { _id: '$assignedTo', open: { $sum: 1 } } }, { $lookup: { from: 'users', localField: '_id', foreignField: '_id', as: 'u' } }, { $project: { open: 1, name: { $arrayElemAt: ['$u.name', 0] } } }, { $sort: { open: -1 } }]),
    Complaint.aggregate([{ $match: { latitude: { $ne: null } } }, { $group: { _id: { lat: { $round: ['$latitude', 2] }, lng: { $round: ['$longitude', 2] } }, n: { $sum: 1 } } }, { $sort: { n: -1 } }, { $limit: 5 }]),
    Feedback.aggregate([{ $group: { _id: null, avg: { $avg: '$rating' }, n: { $sum: 1 } } }]),
    Complaint.aggregate([{ $match: { status: { $nin: CLOSED } } }, { $lookup: { from: 'predictions', localField: 'prediction', foreignField: '_id', as: 'p' } }, { $project: { createdAt: 1, status: 1, statusChangedAt: 1, escalated: 1, dueAt: 1, level: { $arrayElemAt: ['$p.priorityLevel', 0] } } }]),
  ]);
  const overdue = openRows.filter(c => c.dueAt ? require('../lib/escalation').isOverdue(c) : Date.now() - (c.status === 'Reopened' ? c.statusChangedAt : c.createdAt) > (sla[c.level] || 72) * 36e5).length;
  res.json({ total: byStatus.reduce((a, b) => a + b.n, 0), byStatus: byStatus.map(x => ({ name: x._id, n: x.n })), byType: byType.map(x => ({ name: x._id, n: x.n })), perDay: perDay.map(x => ({ day: x._id, n: x.n })),
    resolution: { count: resolved[0] ? resolved[0].n : 0, avgHours: resolved[0] ? +resolved[0].avgHours.toFixed(1) : null }, workload: workload.map(w => ({ officer: w.name || 'Unknown', open: w.open })),
    hotspots: hot.map(h => ({ lat: h._id.lat, lng: h._id.lng, n: h.n })), feedback: { average: fb[0] ? +fb[0].avg.toFixed(2) : null, count: fb[0] ? fb[0].n : 0 }, overdue, escalated: openRows.filter(c => c.escalated).length, sla });
}));
// ----- secure CSV report (formula-safe, capped) -----
r.get('/report.csv', wrap(async (req, res) => {
  const f = {}; if (sm.STATUSES.includes(req.query.status)) f.status = req.query.status;
  const from = new Date(s(req.query.from)), to = new Date(s(req.query.to)); if (!isNaN(from)) f.createdAt = { ...f.createdAt, $gte: from }; if (!isNaN(to)) f.createdAt = { ...f.createdAt, $lte: to };
  const rows = await Complaint.find(f).select('-activity -features').populate('prediction', 'priorityLevel priorityScore riskScore').populate('assignedTo', 'name').sort('-createdAt').limit(5000);
  const head = ['reference', 'type', 'status', 'priority_level', 'priority_score', 'risk_score', 'severity', 'address', 'latitude', 'longitude', 'assigned_to', 'department', 'escalated', 'created', 'resolved', 'hours_to_resolve'];
  const body = rows.map(c => [c.referenceNo, c.workType, c.status, c.prediction && c.prediction.priorityLevel, c.prediction && c.prediction.priorityScore, c.prediction && c.prediction.riskScore, c.severity, c.address, c.latitude, c.longitude,
    c.assignedTo && c.assignedTo.name, c.assignedDepartment, c.escalated ? 'yes' : 'no', c.createdAt, c.resolution && c.resolution.at, c.resolution && c.resolution.at ? ((c.resolution.at - c.createdAt) / 36e5).toFixed(1) : '']);
  res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="dmwps-report-${new Date().toISOString().slice(0, 10)}.csv"`, 'Cache-Control': 'no-store' }); res.send('\ufeff' + toCsv(head, body));
}));
// ----- configuration + health -----
r.get('/settings', wrap(async (req, res) => res.json({ sla: await settings.getSla(), policy: cfg.policy, resolution: await settings.getResolution(), priority: await settings.getPriority() })));
r.put('/settings/resolution', wrap(async (req, res) => res.json({ resolution: await settings.setResolution(req.body || {}, req.user._id) })));
r.put('/settings/sla', wrap(async (req, res) => res.json({ sla: await settings.setSla(req.body || {}, req.user._id) })));
r.get('/health', wrap(async (req, res) => {
  const [ob, pendingEvents] = await Promise.all([outbox.stats(), ComplaintEvent.countDocuments({ notifiedAt: { $exists: false } })]);
  res.json({ uptimeSeconds: Math.round(process.uptime()), database: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected', databaseState: dbState.status(), ml: { available: ml.state.available, url: ml.state.url, lastError: ml.state.lastError, lastOkAt: ml.state.lastOkAt },
    email: { configured: email.enabled(), provider: email.info(), paused: (await settings.getEmailControl()).paused, ...ob }, eventsWaitingForDelivery: pendingEvents, sockets: socket.connections(), jobs: jobs.state(), priority: { ...engine.status(), dataSource: (await settings.getPriority()).dataSource }, externalData: cache.status(), node: process.version });
}));
module.exports = r;
