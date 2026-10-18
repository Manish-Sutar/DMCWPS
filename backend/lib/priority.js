// Pure priority rules (no database, no network). Final priority =
//   ML priority (the ML score already sees the rain and traffic conditions) + type rules + complaint age + status + community reports.
const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), r1 = n => Math.round(n * 10) / 10;
exports.LEVELS = ['Low', 'Medium', 'High', 'Critical'];
exports.level = s => (s >= 75 ? 'Critical' : s >= 60 ? 'High' : s >= 40 ? 'Medium' : 'Low');
const FLOOR = { Critical: 75, High: 60, Medium: 40, Low: 0 };
// A complaint only drops to a lower level when it is clearly below the line (hysteresis), so scores near a boundary do not flip-flop.
exports.levelWithHysteresis = (prev, score, h = 2) => { const n = exports.level(score); if (!prev || n === prev) return n; const up = exports.LEVELS.indexOf(n) > exports.LEVELS.indexOf(prev); return up || score < FLOOR[prev] - h ? n : prev; };
// Rain: expected millimetres in the next 24 h, weighted by the chance of rain, on the ML service's 0-40 scale. Traffic: 0-100 index on its 0-35 scale.
exports.rainPoints = (mm, prob = 1) => clamp(Math.round(0.8 * (+mm || 0) * (0.5 + 0.5 * clamp(+prob || 0, 0, 1))), 0, 40);
exports.trafficPoints = idx => clamp(Math.round((+idx || 0) / 100 * 35), 0, 35);
exports.toConditions = env => ({ rainfall: exports.rainPoints(env.rainMm, env.rainProb), traffic: exports.trafficPoints(env.trafficIndex) });
exports.rainClass = mm => (mm >= 50 ? 'very heavy' : mm >= 25 ? 'heavy' : mm >= 10 ? 'moderate' : mm >= 2 ? 'light' : 'none');
const P = (key, label, points, detail) => ({ key, label, points, detail });
// Type rules: what the kind of problem means under the current rain forecast and traffic.
exports.typeRules = ({ workType, rainMm = 0, trafficIndex = 0, roadBusy = .6, hour = 12 }) => {
  const out = [], rc = exports.rainClass(rainMm), busy = roadBusy >= .9 || trafficIndex >= 65, fairlyBusy = roadBusy >= .7 || trafficIndex >= 40;
  if (workType === 'Drainage Overflow' && rainMm >= 10) out.push(P('rule_drain_rain', 'Drainage overflow + rain forecast', rainMm >= 50 ? 15 : rainMm >= 25 ? 10 : 4, `${rc} rain expected (${Math.round(rainMm)} mm in 24 h)`));
  if (workType === 'Fallen Tree' && rainMm >= 25) out.push(P('rule_tree_rain', 'Fallen tree + heavy rain forecast', 6, `${rc} rain expected: more branches may fall`));
  if (workType === 'Road Damage') {
    if (busy) out.push(P('rule_road_busy', 'Road damage on a busy road', 8, 'high traffic or a main road'));
    else if (fairlyBusy) out.push(P('rule_road_busy', 'Road damage on a fairly busy road', 4, 'moderate traffic'));
    if (rainMm >= 10) out.push(P('rule_road_rain', 'Road damage + rain forecast', 3, 'water hides potholes and makes them worse'));
  }
  if (workType === 'Streetlight Failure' && (hour >= 18 || hour < 6) && fairlyBusy) out.push(P('rule_light_night', 'Streetlight out at night on a busy road', 5, 'dark stretch with traffic'));
  if (workType === 'Garbage Overflow' && rainMm >= 10) out.push(P('rule_garbage_rain', 'Garbage overflow + rain forecast', 3, 'rain spreads waste and blocks drains'));
  if (workType === 'Water Supply Leak' && busy) out.push(P('rule_leak_busy', 'Water leak on a busy road', 2, 'flooding on a busy road'));
  return out;
};
exports.ageBonus = hours => r1(clamp((+hours || 0) / 12 * 0.5, 0, 10));   // +0.5 per 12 h unresolved, max +10
const STATUS = { Reopened: 5, 'On Hold': -10, 'Info Requested': -10, 'In Progress': -4 };
exports.statusAdjust = (status, escLevel = 0) => (STATUS[status] || 0) + (escLevel >= 1 ? 4 : 0) + (escLevel >= 2 ? 3 : 0);
// Several reports about the same problem: supporters plus similar open complaints within ~500 m.
exports.communityBonus = (supports = 0, peers = 0) => r1(clamp(2 * supports + 1.5 * peers, 0, 10));
// The ML base is whatever the ML service returned; everything else is explainable plain rules.
exports.compose = ({ mlBase, env = {}, workType, status, ageHours = 0, escLevel = 0, supports = 0, peers = 0, roadBusy = .6, hour = 12 }) => {
  const rules = exports.typeRules({ workType, rainMm: env.rainMm, trafficIndex: env.trafficIndex, roadBusy, hour });
  const parts = [...rules];
  const age = exports.ageBonus(ageHours); if (age) parts.push(P('age', 'Waiting time', age, `open for ${Math.round(ageHours)} h`));
  const st = exports.statusAdjust(status, escLevel); if (st) parts.push(P('status', status === 'Reopened' ? 'Reopened by citizen' : escLevel ? 'Escalated' : `Status: ${status}`, st, 'workflow state'));
  const com = exports.communityBonus(supports, peers); if (com) parts.push(P('community', 'Repeated reports nearby', com, `${supports} supporter(s), ${peers} similar open complaint(s) within ~500 m`));
  const score = r1(clamp(mlBase + parts.reduce((a, p) => a + p.points, 0), 0, 100));
  return { score, parts, rulesTotal: r1(score - mlBase) };
};
// Log / alert only when the score moved meaningfully or crossed a level.
exports.meaningful = (prevLogged, score, prevLevel, level, minDelta = 5) => prevLevel !== level || Math.abs(score - (prevLogged == null ? score : prevLogged)) >= minDelta;
// A stable signature of everything that can change a score; equal signature => nothing to re-score.
exports.signature = o => JSON.stringify(o);
