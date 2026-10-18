// Builds the "full analysis" shown to officers/admins for one complaint.
const fs = require('fs'), path = require('path');
const ml = require('./ml'), pr = require('../lib/priority'), tr = require('../lib/trafficEstimate');
const FILE = path.join(__dirname, '..', '..', 'dataset', 'live_data.csv');
const DEPT = { 'Road Damage': 'Roads', 'Drainage Overflow': 'Drainage', 'Water Supply Leak': 'Water', 'Streetlight Failure': 'Electrical', 'Garbage Overflow': 'Sanitation', 'Fallen Tree': 'Parks' };
const SLA = { Critical: '4 hours', High: '24 hours', Medium: '3 days', Low: '7 days' };
const ACT = { 'Road Damage': 'Dispatch a road crew and cone off the damaged section', 'Drainage Overflow': 'Send a drain-clearing unit and check for standing water',
  'Water Supply Leak': 'Isolate the valve and send a plumbing team', 'Streetlight Failure': 'Schedule an electrician for the pole',
  'Garbage Overflow': 'Add a collection run for this location', 'Fallen Tree': 'Send a tree-removal crew and clear the carriageway' };
function history(id) { // last readings for this complaint from the continuously growing dataset
  try {
    const fd = fs.openSync(FILE, 'r'), size = fs.fstatSync(fd).size, n = Math.min(size, 2_000_000), b = Buffer.alloc(n);
    fs.readSync(fd, b, 0, n, size - n); fs.closeSync(fd);
    return b.toString().split('\n').filter(l => l.includes(id)).map(l => l.split(',')).filter(a => a.length >= 15)
      .slice(-60).map(a => ({ t: a[0], rainfall: +a[10], traffic: +a[11], risk: +a[12], priority: +a[13] }));
  } catch { return []; }
}
const r1 = n => Math.round(n * 10) / 10;
exports.analyze = async c => {
  const p = c.prediction, env = p.env || {}, cond = pr.toConditions({ rainMm: env.rainMm || 0, rainProb: env.rainProb == null ? 1 : env.rainProb, trafficIndex: env.trafficIndex || 0 });
  const eff = ml.adjust(c.features, cond);
  const factors = Object.keys(ml.W).map(k => ({ key: k, label: ml.LBL[k], base: Math.round(c.features[k]), value: Math.round(Math.min(100, eff[k])), weight: ml.W[k], points: +(ml.W[k] * Math.min(100, eff[k])).toFixed(1) }));
  const tot = factors.reduce((a, f) => a + f.points, 0) || 1;
  factors.forEach(f => { f.share = +(f.points / tot * 100).toFixed(1); });
  factors.sort((a, b) => b.points - a.points);
  // What did rain and traffic add on their own? (three quick what-if scorings of the same complaint)
  const [base0, rainOnly, trafOnly] = await Promise.all([ml.predict(c.features, {}), ml.predict(c.features, { rainfall: cond.rainfall, traffic: 0 }), ml.predict(c.features, { rainfall: 0, traffic: cond.traffic })]);
  const rainImpact = r1(rainOnly.priorityScore - base0.priorityScore), trafficImpact = r1(trafOnly.priorityScore - base0.priorityScore);
  const mlBase = p.mlBase != null ? p.mlBase : p.priorityScore, rules = p.breakdown || [];
  const components = [{ key: 'site', label: 'ML assessment of the site (condition, population, location, severity)', points: r1(base0.priorityScore), kind: 'ml' },
    { key: 'rain', label: `Rain forecast (${Math.round(env.rainMm || 0)} mm in 24 h)`, points: rainImpact, kind: 'rain' }, { key: 'traffic', label: `Traffic (${env.trafficLevel || tr.level(env.trafficIndex || 0)})`, points: trafficImpact, kind: 'traffic' },
    ...rules.map(x => ({ key: x.key, label: x.label, points: x.points, detail: x.detail, kind: 'rule' }))];
  const topFactors = [...components].filter(x => x.points).sort((a, b) => Math.abs(b.points) - Math.abs(a.points)).slice(0, 4);
  const actions = [ACT[c.workType] || 'Inspect the site'];
  if (c.emergencyRoute) actions.push('Notify emergency services that this route is affected');
  if (c.trafficImpact) actions.push('Coordinate with traffic police for diversion');
  if ((env.rainMm || 0) >= 25 && ['Drainage Overflow', 'Road Damage', 'Fallen Tree'].includes(c.workType)) actions.push('Heavy rain is forecast; attend before the next downpour');
  return { factors, conditions: cond, baseline: { priorityScore: base0.priorityScore, priorityLevel: base0.priorityLevel }, liveImpact: +(p.priorityScore - base0.priorityScore).toFixed(1), history: history(String(c._id)),
    priority: { score: p.priorityScore, level: p.priorityLevel, riskScore: p.riskScore, mlBase: r1(mlBase), rulesTotal: p.rulesTotal || 0, scoredBy: p.scoredBy, mlStale: !!p.mlStale, scoredAt: p.scoredAt || p.updatedAt || null,
      dataSource: env.dataSource || null, simulated: !!env.simulated, expectedRainMm: env.rainMm == null ? null : env.rainMm, rainProbability: env.rainProb == null ? null : env.rainProb, rainClass: pr.rainClass(env.rainMm || 0), rainSource: env.rainSource || null,
      trafficIndex: env.trafficIndex == null ? null : env.trafficIndex, trafficLevel: env.trafficLevel || (env.trafficIndex == null ? null : tr.level(env.trafficIndex)), trafficSource: env.trafficSource || null, roadType: env.roadType || c.roadType || 'unknown',
      dataAgeSec: env.ageSec == null ? null : env.ageSec, stale: !!(env.stale || p.mlStale), approximate: ml.state.available === false, components, topFactors, changes: (p.history || []).slice(-10) },
    recommendation: { department: DEPT[c.workType] || 'General', sla: SLA[p.priorityLevel], escalate: !!c.emergencyRoute || p.priorityLevel === 'Critical', actions } };
};
