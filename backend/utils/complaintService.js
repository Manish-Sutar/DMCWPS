const Complaint = require('../models/Complaint'), Prediction = require('../models/Prediction');
const { buildFeatures } = require('./features'), act = require('./activity'), sm = require('../lib/stateMachine'), engine = require('../services/priorityEngine');
const reference = require('../services/reference'), notify = require('../services/notify'), access = require('../lib/access'), socket = require('../services/socket');
const esc = require('../lib/escalation'), settings = require('../services/settings');
const OPEN = { status: { $nin: sm.CLOSED_STATES } };
const LIST = '-activity';
exports.OPEN = OPEN;
/* The complaint, its prediction AND the "registered" event are saved before anything is announced to the citizen.
   opts.notify === false (seed data / live simulator) records the timeline entry but sends no notification or e-mail. */
exports.createComplaint = async (data, citizenId, actor, opts = {}) => {
  const c = new Complaint({ ...data, citizen: citizenId, latitude: +data.latitude, longitude: +data.longitude,
    location: { type: 'Point', coordinates: [+data.longitude, +data.latitude] } });
  c.referenceNo = await reference.next(new Date());
  c.features = buildFeatures(c);
  const sc = await engine.scoreNew(c), r = sc.r;     // ML score + rain/traffic at this spot + type rules (see services/priorityEngine.js)
  const p = Object.assign(new Prediction({ complaint: c._id }), sc.fields), born = new Date();
  c.slaBaseAt = born; c.dueAt = esc.dueAt(born, sc.level, await settings.getSla());   // the "expected by" date promised to the citizen
  c.activity = [act.entry('created', actor || { name: 'Citizen' }, `Complaint ${c.referenceNo} submitted${c.imageUrl ? ' with a photo' : ''}`),
    act.entry('scored', null, `Scored ${sc.level} (priority ${sc.comp.score}, risk ${r.riskScore}) by ${r.source === 'ml' ? 'the ML model' : 'fallback scoring'}${sc.env.simulated ? ' [SIMULATED conditions]' : ''}`)];
  c.pendingEvents = [{ dedupeKey: `${c._id}:registered`, type: 'registered', fromStatus: null, toStatus: 'Pending', ctx: {}, actorRole: 'citizen', actorId: citizenId, at: new Date().toISOString(), suppressDelivery: opts.notify === false }];
  await p.save();
  try { c.prediction = p._id; await c.save(); } catch (e) { await Prediction.deleteOne({ _id: p._id }).catch(() => {}); throw e; } // nothing is announced for a complaint that was not stored
  try { await notify.flushPending(c._id); } catch (e) { console.error('[Notify] registration event deferred to the sweeper:', e.message); }
  socket.emitToStaff('queue:changed', { id: String(c._id), status: 'Pending' });
  engine.alertIfCritical(c, sc).catch(() => {});
  return Complaint.findById(c._id).select(LIST).populate('prediction').populate('citizen', 'name email');
};
const byPriority = (a, b) => (b.prediction.priorityScore - a.prediction.priorityScore) || (b.createdAt - a.createdAt);
const full = q => q.select(LIST).populate('prediction').populate('citizen', 'name email').populate('assignedTo', 'name department');
// Officers see their own assignments + the unassigned inbox; admins see everything.
exports.getQueue = async user => (await full(Complaint.find({ ...OPEN, ...(user ? access.staffScope(user) : {}) }).limit(1000))).filter(c => c.prediction).sort(byPriority);
exports.getClosed = async (user, { page = 1, limit = 25 } = {}) => {
  const filter = { status: { $in: sm.CLOSED_STATES }, ...(user ? access.staffScope(user) : {}) };
  const [items, total] = await Promise.all([full(Complaint.find(filter).sort('-updatedAt').skip((page - 1) * limit).limit(limit)), Complaint.countDocuments(filter)]);
  return { items: items.filter(c => c.prediction), total, page, pages: Math.max(1, Math.ceil(total / limit)) };
};
