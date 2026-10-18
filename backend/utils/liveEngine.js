// The LIVE SIMULATOR, now one part of the priority engine (services/priorityEngine.js). It only holds simulated rain / traffic values
// (what-if sliders + optional drift) and appends re-scored rows to dataset/live_data.csv for research. It NEVER creates, edits the status of,
// or e-mails about complaints. Only real people raise complaints.
const fs = require('fs'), path = require('path'), sim = require('./conditions');
const FILE = process.env.LIVE_DATA_FILE || path.join(__dirname, '..', '..', 'dataset', 'live_data.csv');   // LIVE_DATA_FILE lets tests (and deployments) log elsewhere
const FEATS = ['infrastructure_condition', 'traffic_score', 'population_density', 'weather_severity', 'event_score', 'location_importance', 'emergency_route', 'complaint_severity'];
const HEAD = ['timestamp', 'complaint_id', ...FEATS, 'rainfall', 'traffic', 'risk_score', 'priority_score', 'priority_level'];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
// Drift: storms build and fade; traffic is pulled toward a rush-hour target (hour = local hour).
exports.drift = (hour = new Date().getHours(), rnd = Math.random) => {
  const rush = (hour >= 8 && hour <= 11) || (hour >= 17 && hour <= 20), storm = rnd() < 0.08 ? 15 : 0;
  sim.rainMm = Math.round(clamp(sim.rainMm + (rnd() - 0.55) * 10 + storm, 0, 60) * 10) / 10;
  sim.trafficIndex = Math.round(clamp(sim.trafficIndex + ((rush ? 75 : 25) - sim.trafficIndex) * 0.2 + (rnd() - 0.5) * 12, 0, 100));
  return { rainMm: sim.rainMm, trafficIndex: sim.trafficIndex };
};
exports.logRows = (rows, cond) => { // rows: ML results re-scored this tick; fallback-scored rows are kept out of the research dataset
  try { const ok = rows.filter(r => r.source === 'ml' && r.features); if (!ok.length) return 0;
    if (!fs.existsSync(FILE)) fs.writeFileSync(FILE, HEAD.join(',') + '\n');
    const ts = new Date().toISOString();
    fs.appendFileSync(FILE, ok.map(r => [ts, r.id, ...FEATS.map(k => r.features[k]), (r.conditions || cond).rainfall, (r.conditions || cond).traffic, r.riskScore, r.priorityScore, r.priorityLevel].join(',')).join('\n') + '\n'); return ok.length;
  } catch (e) { return 0; }
};
exports.state = sim;
