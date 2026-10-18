const r = require('express').Router();
const { protect, role } = require('../middleware/auth'), sim = require('../utils/conditions'), wrap = require('../utils/wrap');
const { getQueue, OPEN } = require('../utils/complaintService'), engine = require('../services/priorityEngine'), cache = require('../services/conditionsCache'), Complaint = require('../models/Complaint'), StaffAlert = require('../models/StaffAlert');
const access = require('../lib/access'), settings = require('../services/settings'), socket = require('../services/socket'), cfg = require('../config');
r.use(protect, role('officer', 'admin'));
// What the priority engine is using right now. In Simulator mode everything is labelled SIMULATED in the UI.
const priorityView = async () => { const s = await settings.getPriority(); return { dataSource: s.dataSource, simulated: s.dataSource === 'simulator', label: s.dataSource === 'simulator' ? 'SIMULATED' : 'LIVE DATA',
  sim: { rainMm: sim.rainMm, trafficIndex: sim.trafficIndex, drift: !!s.drift }, engine: engine.status(), ttlMinutes: cfg.external.ttlMs / 60000,
  providers: { weather: cfg.external.weatherKey ? 'OpenWeatherMap' : 'not configured (rain unavailable)', traffic: cfg.external.trafficEffective === 'estimate' ? 'rush-hour estimate (no key)' : cfg.external.trafficEffective } }; };
r.get('/conditions', wrap(async (req, res) => res.json(await priorityView())));
r.get('/priority', wrap(async (req, res) => res.json(await priorityView())));
// Admin: choose Simulator or Live data (and optional drift for the simulator).
r.put('/priority-settings', role('admin'), wrap(async (req, res) => {
  const { dataSource, drift } = req.body || {}; await settings.setPriority({ dataSource, drift }, req.user._id);
  await engine.tick({ full: true }); socket.emitToStaff('queue:changed', {}); res.json(await priorityView());
}));
// Admin what-if sliders: only meaningful in Simulator mode (live data is never overwritten by hand).
r.post('/update-conditions', role('admin'), wrap(async (req, res) => {
  const s = await settings.getPriority(true); if (s.dataSource !== 'simulator') return res.status(409).json({ message: 'The what-if sliders only work in Simulator mode. Switch the data source to Simulator first.' });
  const v = await settings.setPriority({ rainMm: req.body.rainMm !== undefined ? req.body.rainMm : sim.rainMm, trafficIndex: req.body.trafficIndex !== undefined ? req.body.trafficIndex : sim.trafficIndex }, req.user._id);
  sim.rainMm = v.rainMm; sim.trafficIndex = v.trafficIndex;
  await engine.tick({ full: true }); socket.emitToStaff('queue:changed', {});
  res.json({ ...(await priorityView()), queue: await getQueue(req.user) });
}));
r.post('/recalculate', role('admin'), wrap(async (req, res) => res.json({ result: await engine.tick({ full: true }), ...(await priorityView()) })));
r.get('/data-sources', role('admin'), (req, res) => res.json(cache.status()));
// Staff alerts (a complaint became Critical). Officers see their own + the shared inbox; admins see everything.
r.get('/alerts', wrap(async (req, res) => { const f = req.user.role === 'admin' ? {} : { $or: [{ user: null, audience: { $ne: 'admin' } }, { user: req.user._id }] };
  const rows = await StaffAlert.find(f).sort('-createdAt').limit(30); res.json(rows.map(a => ({ id: a._id, complaintId: a.complaint, referenceNo: a.referenceNo, message: a.message, kind: a.kind, at: a.createdAt, read: (a.readBy || []).map(String).includes(String(req.user._id)) }))); }));
r.post('/alerts/read', wrap(async (req, res) => { await StaffAlert.updateMany(req.user.role === 'admin' ? {} : { $or: [{ user: null, audience: { $ne: 'admin' } }, { user: req.user._id }] }, { $push: { readBy: req.user._id } }); res.json({ ok: true }); }));
r.get('/stats', wrap(async (req, res) => {
  const q = await getQueue(req.user), by = f => q.reduce((a, c) => (a[f(c)] = (a[f(c)] || 0) + 1, a), {});
  res.json({ total: q.length, byType: by(c => c.workType), byPriority: by(c => c.prediction.priorityLevel) });
}));
// Officer workload: pending tasks, overdue items, work history and average resolution time (from real data only).
r.get('/my-stats', wrap(async (req, res) => {
  const sla = await settings.getSla(), me = req.user._id, since = new Date(Date.now() - 30 * 864e5);
  const open = await Complaint.find({ ...OPEN, assignedTo: me }).select('createdAt status prediction statusChangedAt dueAt').populate('prediction', 'priorityLevel');
  const overdue = open.filter(c => c.dueAt ? require('../lib/escalation').isOverdue(c) : c.prediction && Date.now() - (c.status === 'Reopened' ? c.statusChangedAt : c.createdAt) > (sla[c.prediction.priorityLevel] || 72) * 36e5).length;
  const done = await Complaint.aggregate([{ $match: { 'resolution.by': me, 'resolution.at': { $gte: since } } }, { $group: { _id: null, n: { $sum: 1 }, avgHours: { $avg: { $divide: [{ $subtract: ['$resolution.at', '$createdAt'] }, 3600000] } } } }]);
  const inbox = await Complaint.countDocuments({ ...OPEN, ...access.staffScope({ role: 'officer', _id: me }), assignedTo: null });
  res.json({ assignedOpen: open.length, awaitingAcknowledgement: await Complaint.countDocuments({ ...OPEN, assignedTo: me, status: 'Assigned', acknowledgedAt: null }), overdue, unassignedInbox: inbox,
    resolvedLast30Days: done[0] ? done[0].n : 0, avgResolutionHours: done[0] ? +done[0].avgHours.toFixed(1) : null });
}));
module.exports = r;
