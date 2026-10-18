// Background jobs: outbox sender, event sweeper (self-healing), SLA escalation, auto-close. All are idempotent and safe to run on several instances.
const Complaint = require('../models/Complaint'), cfg = require('../config'), outbox = require('./outbox'), notify = require('./notify'), settings = require('./settings'), lifecycle = require('./lifecycle'), dbState = require('./dbState');
const SYSTEM = { role: 'system', name: 'System' };
const st = {};
const wrapJob = (name, fn) => { st[name] = { runs: 0, lastRunAt: null, lastError: null, running: false };
  return async () => { const s = st[name]; if (s.running) return; if (!dbState.guard()) { s.skippedDb = (s.skippedDb || 0) + 1; return; }   // MongoDB unreachable: skip quietly (dbState prints ONE message, and one on recovery)
    s.running = true; try { await fn(); s.lastError = null; } catch (e) { s.lastError = e.message; if (dbState.isUp()) { console.error(`[Job:${name}]`, e.message); require('./errorReporter').report(e, { source: 'job', where: name }); } } finally { s.running = false; s.runs++; s.lastRunAt = new Date().toISOString(); } }; };
// Two-step escalation from the promised "expected by" date: overdue -> senior officer; still overdue ESCALATION_STEP2_HOURS later -> administrator.
async function slaSweep(now = Date.now()) {
  if (!cfg.jobs.slaEscalation) return 0;
  const sla = await settings.getSla(), esc = require('../lib/escalation'); let n = 0;
  const list = await Complaint.find({ status: { $in: ['Pending', 'Under Review', 'Reviewed', 'Assigned', 'In Progress', 'On Hold', 'Reopened'] } }).select('createdAt slaBaseAt dueAt status statusChangedAt prediction escalated escalationLevel escalatedAt').populate('prediction', 'priorityLevel').limit(500);
  for (const c of list) {
    const level = c.prediction && c.prediction.priorityLevel; if (!c.dueAt && !(level && sla[level])) continue;
    const due = c.dueAt || esc.dueAt(c.slaBaseAt || (c.status === 'Reopened' ? c.statusChangedAt : c.createdAt), level, sla);     // complaints from before v3.0 have no stored date
    const d = esc.sweepDecision({ ...c.toObject ? c.toObject() : c, dueAt: due }, now, cfg.jobs.escalationStep2Hours); if (!d) continue;
    const reason = d === 'to1' ? `The expected-by date (${new Date(due).toLocaleString('en-IN', { timeZone: cfg.timezone })}) has passed.` : `Still overdue ${cfg.jobs.escalationStep2Hours} hours after referral to a senior officer.`;
    await lifecycle.perform({ id: c._id, action: 'escalate', user: { ...SYSTEM, name: 'System (SLA monitor)' }, input: { reason } }).then(() => { n++; }).catch(e => { if (e.status !== 409) console.error('[Job:sla]', e.message); });
  }
  return n;
}
exports.slaSweep = slaSweep;
const retention = async () => require('./privacy').runRetention({});
exports.retention = retention;
async function autoClose() {
  if (!cfg.policy.autoCloseDays) return;
  const cutoff = new Date(Date.now() - cfg.policy.autoCloseDays * 864e5);
  for (const c of await Complaint.find({ status: 'Completed', 'resolution.at': { $lt: cutoff } }).select('_id').limit(100)) await lifecycle.perform({ id: c._id, action: 'close', user: { ...SYSTEM, name: 'System (auto-close)' } }).catch(e => { if (e.status !== 409) console.error('[Job:autoClose]', e.message); });
}
exports._wrap = wrapJob;
exports.state = () => JSON.parse(JSON.stringify(st));
exports.start = () => {
  if (!cfg.jobs.enabled) { console.log('Background jobs disabled (BACKGROUND_JOBS=false)'); return; }
  const every = (ms, fn) => { const t = setInterval(fn, ms); t.unref && t.unref(); return t; };
  outbox.reviveNotConfigured().then(n => n && console.log(`[Email] ${n} queued message(s) released now that e-mail is configured`)).catch(() => {});
  every(15000, wrapJob('outbox', () => outbox.runOnce()));
  every(30000, wrapJob('eventSweeper', () => notify.sweep()));
  every(5 * 60000, wrapJob('slaEscalation', slaSweep));
  every(60 * 60000, wrapJob('autoClose', autoClose));
  every(24 * 3600000, wrapJob('retention', retention));   // privacy: remove data older than the configured retention periods
  setTimeout(wrapJob('eventSweeper', () => notify.sweep()), 3000).unref();
  setTimeout(wrapJob('retention', retention), 10 * 60000).unref();
};
