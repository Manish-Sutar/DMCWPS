// Priority engine. Priority = ML score (which already sees the rain + traffic conditions) + type rules + waiting time + status + repeated reports.
//  * rain forecast + traffic come from the per-cell cache (services/conditionsCache.js) or, in Simulator mode, from the what-if sliders;
//  * every 10 s the engine re-scores ONLY complaints whose inputs changed; every minute it does a full pass;
//  * a change is logged / alerted only when it is meaningful (>= PRIORITY_MIN_DELTA points or a level change);
//  * if the ML service is down the last known score is kept and flagged stale. The engine never creates complaints, changes statuses or sends e-mail.
const Complaint = require('../models/Complaint'), Prediction = require('../models/Prediction'), StaffAlert = require('../models/StaffAlert');
const cfg = require('../config'), ml = require('../utils/ml'), sim = require('../utils/conditions'), simLog = require('../utils/liveEngine'), act = require('../utils/activity');
const cache = require('./conditionsCache'), settings = require('./settings'), socket = require('./socket'), dbState = require('./dbState');
const esc = require('../lib/escalation'), pr = require('../lib/priority'), geo = require('../lib/geo'), tr = require('../lib/trafficEstimate'), sm = require('../lib/stateMachine');
const OPEN = { status: { $nin: sm.CLOSED_STATES } };
const st = { running: false, ticks: 0, lastTickAt: null, lastFullPassAt: null, lastRescored: 0, lastChanged: 0, totalRescored: 0, lastError: null, skippedDb: 0 };
let timers = [], loaded = false, lastErrAt = 0, mlRetryAt = 0;   // mlRetryAt: while the ML service is down, try it again at most every 30 s
const idOf = v => String(v && v._id ? v._id : v);
const coordsOf = c => ({ lat: c.latitude != null ? c.latitude : c.location && c.location.coordinates && c.location.coordinates[1], lng: c.longitude != null ? c.longitude : c.location && c.location.coordinates && c.location.coordinates[0] });

// ---- environment for one complaint ----
function envFor(c, s, now = Date.now()) {
  const roadType = tr.roadTypeOf(c), lp = geo.localParts(new Date(now), cfg.timezone);
  if (s.dataSource === 'simulator') return { dataSource: 'simulator', simulated: true, rainMm: sim.rainMm, rainProb: 1, rainSource: 'sim', trafficIndex: sim.trafficIndex, trafficSource: 'sim', ageSec: 0, stale: false, roadType, hour: lp.hour };
  const { lat, lng } = coordsOf(c), r = lat != null && lng != null ? cache.read(lat, lng, now) : { rain: null, traffic: null };
  const rain = r.rain ? { mm: r.rain.mm, prob: r.rain.prob, source: 'live', ageSec: r.rain.ageSec, stale: r.rain.stale } : { mm: 0, prob: 0, source: cfg.external.weatherKey ? 'pending' : 'none', ageSec: null, stale: false };
  const live = r.traffic ? { index: r.traffic.index, source: 'live', ageSec: r.traffic.ageSec, stale: r.traffic.stale } : { index: tr.estimate({ hour: lp.hour, weekend: lp.weekend, roadType }), source: 'estimate', ageSec: null, stale: false };
  const ages = [rain.ageSec, live.ageSec].filter(a => a != null);
  return { dataSource: 'live', simulated: false, rainMm: rain.mm, rainProb: rain.prob, rainSource: rain.source, trafficIndex: live.index, trafficSource: live.source,
    ageSec: ages.length ? Math.max(...ages) : null, stale: !!(rain.stale || live.stale), roadType, hour: lp.hour, trafficLevel: tr.level(live.index) };
}
const peersMap = list => { // similar open complaints (same type) within ~500 m: own fine cell + 8 neighbours
  const m = new Map(), k = (t, i, j) => `${t}|${i}|${j}`;
  for (const c of list) { const { lat, lng } = coordsOf(c); if (lat == null) continue; const [i, j] = geo.fineCell(lat, lng); m.set(k(c.workType, i, j), (m.get(k(c.workType, i, j)) || 0) + 1); }
  return c => { const { lat, lng } = coordsOf(c); if (lat == null) return 0; const [i, j] = geo.fineCell(lat, lng); let n = 0; for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) n += m.get(k(c.workType, i + a, j + b)) || 0; return Math.max(0, n - 1); };
};
const ageHoursOf = (c, now) => Math.max(0, (now - new Date(c.status === 'Reopened' && c.statusChangedAt ? c.statusChangedAt : c.createdAt).getTime()) / 36e5);
const escOf = c => c.escalationLevel || (c.escalated ? 1 : 0);

// ---- build everything needed to score a complaint ----
function inputs(c, s, now, peers) {
  const env = envFor(c, s, now), cond = pr.toConditions(env), supports = c.supportCount || 0, age = ageHoursOf(c, now);
  return { env, cond, supports, peers, age, esc: escOf(c), mlKey: `${cond.rainfall}|${cond.traffic}` };
}
const sigOf = (c, i, p) => pr.signature([i.env.dataSource, i.mlKey, Math.round(i.env.rainMm), Math.round((i.env.rainProb || 0) * 10), i.env.trafficIndex, i.env.stale ? 1 : 0, c.status, i.esc, Math.floor(i.age), i.supports, i.peers, p && p.scoredBy, p && p.mlStale ? 1 : 0, i.env.roadType, c.workType === 'Streetlight Failure' ? i.env.hour : 0]);
function compose(c, i, mlBase, hour) { return pr.compose({ mlBase, env: i.env, workType: c.workType, status: c.status, ageHours: i.age, escLevel: i.esc, supports: i.supports, peers: i.peers, roadBusy: tr.roadBusy(i.env.roadType), hour }); }
const topReason = (parts, env) => { const p = [...parts].sort((a, b) => Math.abs(b.points) - Math.abs(a.points))[0]; return p ? p.label.toLowerCase() : env.rainMm >= 10 ? `rain forecast ${Math.round(env.rainMm)} mm` : env.trafficIndex >= 65 ? 'heavy traffic' : 'conditions changed'; };
function fieldsFor({ p, r, i, comp, level, mlBase, mlStale, now }) { // the $set for a Prediction document
  const f = { priorityScore: comp.score, priorityLevel: level, mlBase, mlStale, rulesTotal: comp.rulesTotal, breakdown: comp.parts, scoredAt: new Date(now),
    env: { dataSource: i.env.dataSource, simulated: i.env.simulated, rainMm: i.env.rainMm, rainProb: i.env.rainProb, rainSource: i.env.rainSource, trafficIndex: i.env.trafficIndex, trafficLevel: tr.level(i.env.trafficIndex), trafficSource: i.env.trafficSource, roadType: i.env.roadType, ageSec: i.env.ageSec, stale: !!i.env.stale, mlKey: i.mlKey, at: new Date(now) } };
  if (r) { const x = r.features || {}; Object.assign(f, { riskScore: r.riskScore, explanation: r.explanation, scoredBy: r.source, mlAt: new Date(now), infrastructureCondition: x.infrastructure_condition, trafficScore: x.traffic_score, weatherScore: x.weather_severity, emergencyRouteScore: x.emergency_route }); }
  return f;
}

// ---- alerts ----
async function alertCritical(c, comp, env) {
  const simulated = !!env.simulated, payload = { complaintId: idOf(c._id), referenceNo: c.referenceNo, workType: c.workType, score: comp.score, assigned: !!c.assignedTo, simulated, at: new Date().toISOString(), message: `${c.referenceNo || 'A complaint'} (${c.workType}) is now Critical (priority ${comp.score})${simulated ? ' - SIMULATED' : ''}` };
  try {
    if (!simulated) { // simulator alerts are on-screen only: they must never look like a real emergency in the saved alert list
      const recent = await StaffAlert.findOne({ complaint: c._id, kind: 'critical', createdAt: { $gte: new Date(Date.now() - 6 * 36e5) } });
      if (recent) return false;
      await StaffAlert.create({ user: c.assignedTo || null, complaint: c._id, kind: 'critical', message: payload.message, referenceNo: c.referenceNo });
    }
    if (c.assignedTo) socket.emitToUser(idOf(c.assignedTo), 'priority:critical', payload); else socket.emitToStaff('priority:critical', payload);   // assigned officer, or the unassigned inbox (all staff)
    return true;
  } catch (e) { console.warn('[Priority] could not save critical alert:', e.message); return false; }
}

// ---- score a brand-new complaint (called by createComplaint) ----
exports.scoreNew = async c => {
  const s = await settings.getPriority(), now = Date.now(), i = inputs(c, s, now, 0), r = await ml.predict(c.features, i.cond);
  const comp = compose(c, i, r.priorityScore, i.env.hour), level = pr.level(comp.score);
  if (s.dataSource === 'live') { const { lat, lng } = coordsOf(c); if (lat != null) cache.touch(lat, lng); exports.refreshCache().catch(() => {}); }   // first complaint in a new cell: fetch its values soon (not per complaint afterwards)
  return { r, comp, level, fields: fieldsFor({ r, i, comp, level, mlBase: r.priorityScore, mlStale: r.source !== ml.expectedSource(), now }), env: i.env };
};
exports.alertIfCritical = async (c, sc) => (sc.level === 'Critical' ? alertCritical(c, sc.comp, sc.env) : false);

// ---- the tick ----
async function loadSim(s) { if (!loaded) { sim.rainMm = s.rainMm || 0; sim.trafficIndex = s.trafficIndex || 0; sim.drift = !!s.drift; loaded = true; } }
exports.tick = async ({ full = false } = {}) => {
  if (st.running) return { skipped: 'busy' };
  if (!dbState.guard()) { st.skippedDb++; return { skipped: 'db' }; }
  st.running = true;
  try {
    const now = Date.now(), s = await settings.getPriority(); await loadSim(s); sim.drift = !!s.drift;
    if (s.dataSource === 'simulator' && s.drift) simLog.drift(geo.localParts(new Date(now), cfg.timezone).hour);
    st.ticks++; const doFull = full || st.ticks % cfg.priority.fullPassEvery === 1 || !st.lastFullPassAt;
    const list = await Complaint.find(OPEN).select('workType status features latitude longitude location roadType emergencyRoute trafficImpact assignedTo createdAt statusChangedAt escalated escalationLevel supportCount referenceNo prediction dueAt slaBaseAt');
    const preds = new Map((await Prediction.find({ complaint: { $in: list.map(c => c._id) } })).map(p => [idOf(p.complaint), p]));
    const sla = await settings.getSla(), peers = peersMap(list), todo = [], items = new Map();
    for (const c of list) { const p = preds.get(idOf(c._id)); if (!p || !c.features) continue;
      const i = inputs(c, s, now, peers(c)), sig = sigOf(c, i, p); items.set(idOf(c._id), { c, p, i, sig });
      if (doFull || p.inputsHash !== sig || ((p.mlStale || p.scoredBy !== ml.expectedSource()) && now >= mlRetryAt)) todo.push(idOf(c._id)); }   // stale / fallback-scored complaints are retried as soon as ML may be back
    // which of those need the ML service (rain/traffic scale changed, never ML-scored, or last known value is stale)?
    const mlAllowed = now >= mlRetryAt;
    const needMl = !mlAllowed ? [] : todo.filter(id => { const { p, i } = items.get(id); return !p.mlBase && p.mlBase !== 0 || p.mlStale || p.scoredBy !== ml.expectedSource() || !p.env || p.env.mlKey !== i.mlKey; });
    let mlRes = new Map(), mlDown = false;
    if (needMl.length) { try { const { results } = await ml.recalc(needMl.map(id => ({ id, features: items.get(id).c.features, conditions: items.get(id).i.cond })), {}, { strict: !ml.disabled() }); results.forEach(r => mlRes.set(r.id, r)); mlRetryAt = 0; } catch (e) { mlDown = !!e.mlDown; if (!e.mlDown) throw e; mlRetryAt = now + 30000; } }
    else if (!mlAllowed) mlDown = true;
    let changed = [], logged = [], rows = [];
    for (const id of todo) {
      const { c, p, i, sig } = items.get(id), r = mlRes.get(id), wasNeeded = needMl.includes(id);
      const prevScore = p.priorityScore, prevLevel = p.priorityLevel;
      const mlBase = r ? r.priorityScore : (p.mlBase != null ? p.mlBase : Math.max(0, (p.priorityScore || 0) - (p.rulesTotal || 0))), mlStale = (wasNeeded || (!mlAllowed && (p.mlStale || p.scoredBy !== ml.expectedSource()))) && !r;
      const comp = compose(c, i, mlBase, i.env.hour), level = pr.levelWithHysteresis(prevLevel, comp.score, cfg.priority.hysteresis);
      const f = fieldsFor({ p, r, i, comp, level, mlBase, mlStale, now }); f.inputsHash = sigOf(c, i, { scoredBy: r ? r.source : p.scoredBy, mlStale }); f.previousPriorityScore = prevScore;   // signature of the state AFTER this scoring, so an unchanged complaint is not re-scored next tick
      const moved = prevLevel !== level || Math.abs(comp.score - (prevScore || 0)) >= 0.5, meaningful = pr.meaningful(p.loggedScore, comp.score, prevLevel, level, cfg.priority.minDelta);
      const upd = { $set: f };
      if (meaningful && prevLevel) { f.loggedScore = comp.score; upd.$push = { history: { $each: [{ at: new Date(now), score: comp.score, level, note: topReason(comp.parts, i.env) }], $slice: -30 } }; }
      else if (!p.loggedScore && p.loggedScore !== 0) f.loggedScore = comp.score;
      await Prediction.updateOne({ _id: p._id }, upd);
      if (prevLevel && prevLevel !== level) { const nd = esc.tighten(c.dueAt, c.slaBaseAt || c.createdAt, level, sla); if (!c.dueAt || nd < new Date(c.dueAt)) await Complaint.updateOne({ _id: c._id }, { $set: { dueAt: nd } }); }   // a higher level can only bring the promised date EARLIER
      if (moved) changed.push(id);
      if (r && r.source === 'ml') rows.push({ ...r, id, priorityScore: comp.score, priorityLevel: level, conditions: i.cond });
      if (meaningful && prevLevel) {
        logged.push(act.push(c._id, act.entry('priority', null, `Priority ${prevLevel === level ? 'moved' : `${prevLevel} -> ${level}`}: score ${prevScore} -> ${comp.score} (${topReason(comp.parts, i.env)})${i.env.simulated ? ' [SIMULATED]' : ''}`)));
        if (level === 'Critical' && prevLevel !== 'Critical') logged.push(alertCritical(c, comp, i.env));
      }
    }
    await Promise.all(logged);
    simLog.logRows(rows, pr.toConditions({ rainMm: sim.rainMm, trafficIndex: sim.trafficIndex }));
    Object.assign(st, { lastTickAt: new Date(now).toISOString(), lastRescored: todo.length, lastChanged: changed.length, lastError: null, mlDown }); st.totalRescored += todo.length;
    if (doFull) st.lastFullPassAt = st.lastTickAt;
    if (changed.length) socket.emitToStaff('priority:update', { at: st.lastTickAt, dataSource: s.dataSource, simulated: s.dataSource === 'simulator', count: changed.length, ids: changed.slice(0, 300) });
    return { rescored: todo.length, changed: changed.length, full: doFull, mlDown };
  } catch (e) {
    st.lastError = e.message;
    if (dbState.isUp() && Date.now() - lastErrAt > 60000) { lastErrAt = Date.now(); console.error('[Priority] tick failed:', e.message); }   // at most once a minute; DB outages are reported by dbState
    return { error: e.message };
  } finally { st.running = false; }
};
// Slow loop: refresh due cells from the weather / traffic APIs (cache decides what is due; normally one call per cell per ~12 min).
exports.refreshCache = async () => {
  if (!dbState.isUp()) return null; const s = await settings.getPriority(); if (s.dataSource !== 'live') return null;
  return cache.refreshDue();
};
exports.start = () => {
  if (!cfg.jobs.enabled) return;
  const ev = (ms, fn) => { const t = setInterval(() => fn().catch(() => {}), ms); t.unref && t.unref(); timers.push(t); };
  cfg.external.warnings.forEach(w => console.warn('[Config]', w));
  ev(cfg.priority.tickMs, () => exports.tick()); ev(60000, exports.refreshCache);
  const t = setTimeout(() => exports.refreshCache().catch(() => {}), 4000); t.unref && t.unref();
  console.log(`[Priority] engine running: re-score every ${cfg.priority.tickMs / 1000}s (full pass every ${cfg.priority.fullPassEvery} ticks); data source: ${cfg.external.dataSource} (admin can change it); traffic: ${cfg.external.trafficEffective}; rain: ${cfg.external.weatherKey ? 'OpenWeatherMap' : 'no key (rain treated as unavailable)'}`);
};
exports.stop = () => { timers.forEach(clearInterval); timers = []; };
exports.status = () => ({ ...st, mlDisabled: ml.disabled(), tickMs: cfg.priority.tickMs, simulator: { rainMm: sim.rainMm, trafficIndex: sim.trafficIndex, drift: sim.drift } });
exports._resetBackoff = () => { mlRetryAt = 0; };
exports._internals = { envFor, inputs, sigOf, peersMap, compose };
exports._reset = () => { loaded = false; mlRetryAt = 0; Object.assign(st, { running: false, ticks: 0, lastTickAt: null, lastFullPassAt: null, lastRescored: 0, lastChanged: 0, totalRescored: 0, lastError: null, skippedDb: 0 }); };
