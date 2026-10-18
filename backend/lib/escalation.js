// Pure rules for due dates and the two-step escalation: level 1 = senior officer, level 2 = administrator.
const CLOSED = ['Completed', 'Closed', 'Rejected', 'Merged', 'Withdrawn'], PAUSED = ['Info Requested'];   // waiting for the citizen: the clock does not count against the team
exports.slaHours = (sla, level) => Number((sla || {})[level]) || 72;
exports.dueAt = (baseAt, level, sla) => new Date(new Date(baseAt).getTime() + exports.slaHours(sla, level) * 3600e3);
// A higher priority can only bring the promised date EARLIER, never push it later.
exports.tighten = (current, baseAt, level, sla) => { const n = exports.dueAt(baseAt, level, sla); return !current || n < new Date(current) ? n : new Date(current); };
exports.isOverdue = (c, now = Date.now()) => !!(c && c.dueAt && !CLOSED.includes(c.status) && !PAUSED.includes(c.status) && now > new Date(c.dueAt).getTime());
exports.levelOf = c => (c && (c.escalationLevel || (c.escalated ? 1 : 0))) || 0;
// Who may take the next escalation step?  -> { ok, to } | { ok:false, message }
exports.nextStep = ({ level = 0, role, isCurrentSenior = false }) => {
  if (level >= 2) return { ok: false, message: 'This complaint has already been escalated to the administrator' };
  if (role === 'officer' && level === 1 && !isCurrentSenior) return { ok: false, message: 'This complaint is already with a senior officer. Only that senior officer or an administrator can escalate it further' };
  return { ok: true, to: level + 1 };
};
// Least-loaded senior officer, preferring the complaint's department and never the officer who is already on the case.
exports.pickSenior = (seniors, { dept, loads = {}, exclude } = {}) => {
  const pool = seniors.filter(s => String(s._id) !== String(exclude)); if (!pool.length) return null;
  const same = pool.filter(s => dept && s.department && s.department === dept), list = same.length ? same : pool;
  return [...list].sort((a, b) => (loads[String(a._id)] || 0) - (loads[String(b._id)] || 0) || String(a._id).localeCompare(String(b._id)))[0];
};
// What should the automatic sweeper do with this complaint right now?  'to1' | 'to2' | null
exports.sweepDecision = (c, now = Date.now(), step2Hours = 24) => {
  const lvl = exports.levelOf(c); if (CLOSED.includes(c.status) || PAUSED.includes(c.status)) return null;
  if (lvl === 0 && exports.isOverdue(c, now)) return 'to1';
  if (lvl === 1 && c.escalatedAt && now - new Date(c.escalatedAt).getTime() > step2Hours * 3600e3 && exports.isOverdue(c, now)) return 'to2';
  return null;
};
