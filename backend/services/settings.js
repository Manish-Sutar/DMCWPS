const Setting = require('../models/Setting'), cfg = require('../config');
let cache = null, at = 0;
// SLA targets (hours per priority level): admin-editable, falling back to environment defaults.
exports.getSla = async () => {
  if (cache && Date.now() - at < 30000) return cache;
  let v = null; try { const s = await Setting.findOne({ key: 'sla' }); v = s && s.value; } catch (e) { /* use defaults */ }
  cache = { ...cfg.sla, ...(v || {}) }; at = Date.now(); return cache;
};
exports.setSla = async (val, userId) => {
  const clean = {}; for (const k of ['Critical', 'High', 'Medium', 'Low']) { const n = Math.round(Number(val[k])); if (!Number.isFinite(n) || n < 1 || n > 24 * 90) throw Object.assign(new Error(`${k} must be between 1 and 2160 hours`), { status: 400 }); clean[k] = n; }
  await Setting.updateOne({ key: 'sla' }, { $set: { value: clean, updatedBy: userId } }, { upsert: true }); cache = { ...cfg.sla, ...clean }; at = Date.now(); return cache;
};
// Global e-mail switch: while paused nothing is sent (rows stay queued and are sent when an admin resumes).
let ec = null, ecAt = 0;
exports.getEmailControl = async (fresh = false) => {
  if (!fresh && ec && Date.now() - ecAt < 3000) return ec;
  let v = null; try { const s = await Setting.findOne({ key: 'email' }); v = s && s.value; } catch (e) { /* default: not paused */ }
  ec = { paused: !!(v && v.paused), reason: (v && v.reason) || '', at: (v && v.at) || null }; ecAt = Date.now(); return ec;
};
exports.setEmailControl = async ({ paused, reason }, userId) => {
  const value = { paused: !!paused, reason: String(reason || '').slice(0, 200), at: new Date() };
  await Setting.updateOne({ key: 'email' }, { $set: { value, updatedBy: userId } }, { upsert: true }); ec = value; ecAt = Date.now(); return ec;
};
// Priority engine data source: "simulator" (what-if sliders, clearly labelled SIMULATED) or "live" (cached rain forecast + traffic).
let pc = null, pcAt = 0;
const PRIORITY_DEFAULT = () => ({ dataSource: cfg.external.dataSource, drift: false, rainMm: 0, trafficIndex: 0 });
exports.getPriority = async (fresh = false) => {
  if (!fresh && pc && Date.now() - pcAt < 3000) return pc;
  let v = null; try { const s = await Setting.findOne({ key: 'priority' }); v = s && s.value; } catch (e) { /* defaults */ }
  pc = { ...PRIORITY_DEFAULT(), ...(v || {}) }; pcAt = Date.now(); return pc;
};
exports.setPriority = async (patch, userId) => {
  const cur = await exports.getPriority(true), n = { ...cur };
  if (patch.dataSource !== undefined) { if (!['simulator', 'live'].includes(patch.dataSource)) throw Object.assign(new Error('dataSource must be "simulator" or "live"'), { status: 400 }); n.dataSource = patch.dataSource; }
  if (patch.drift !== undefined) n.drift = !!patch.drift;
  if (patch.rainMm !== undefined) { const v = Number(patch.rainMm); if (!Number.isFinite(v) || v < 0 || v > 100) throw Object.assign(new Error('Rain must be 0-100 mm'), { status: 400 }); n.rainMm = Math.round(v * 10) / 10; }
  if (patch.trafficIndex !== undefined) { const v = Number(patch.trafficIndex); if (!Number.isFinite(v) || v < 0 || v > 100) throw Object.assign(new Error('Traffic must be 0-100'), { status: 400 }); n.trafficIndex = Math.round(v); }
  await Setting.updateOne({ key: 'priority' }, { $set: { value: n, updatedBy: userId } }, { upsert: true }); pc = n; pcAt = Date.now(); return n;
};

// Resolution rules (admin): require an after-photo before a complaint can be marked resolved.
let rc = null, rcAt = 0;
exports.getResolution = async (fresh = false) => {
  if (!fresh && rc && Date.now() - rcAt < 3000) return rc;
  let v = null; try { const s = await Setting.findOne({ key: 'resolution' }); v = s && s.value; } catch (e) { /* defaults */ }
  rc = { requireAfterPhoto: false, ...(v || {}) }; rcAt = Date.now(); return rc;
};
exports.setResolution = async (patch, userId) => {
  const n = { ...(await exports.getResolution(true)) }; if (patch.requireAfterPhoto !== undefined) n.requireAfterPhoto = !!patch.requireAfterPhoto;
  await Setting.updateOne({ key: 'resolution' }, { $set: { value: n, updatedBy: userId } }, { upsert: true }); rc = n; rcAt = Date.now(); return n;
};

// Retention (privacy): how long data is kept. 0 = keep (for complaints) / off.
const RET_DEFAULT = { closedComplaintsDays: 0, notificationsDays: 365, emailLogDays: 90 };
exports.getRetention = async () => { let v = null; try { const x = await Setting.findOne({ key: 'retention' }); v = x && x.value; } catch (e) { /* defaults */ } return { ...RET_DEFAULT, ...(v || {}) }; };
exports.setRetention = async (patch, userId) => {
  const n = { ...(await exports.getRetention()) };
  for (const k of Object.keys(RET_DEFAULT)) if (patch[k] !== undefined) { const v = Math.round(Number(patch[k])); if (!Number.isFinite(v) || (v !== 0 && (v < 30 || v > 3650))) throw Object.assign(new Error(`${k}: use 0 (off / keep) or 30 to 3650 days`), { status: 400 }); if (k !== 'closedComplaintsDays' && v === 0) throw Object.assign(new Error(`${k}: must be 30 to 3650 days`), { status: 400 }); n[k] = v; }
  await Setting.updateOne({ key: 'retention' }, { $set: { value: n, updatedBy: userId } }, { upsert: true }); return n;
};
