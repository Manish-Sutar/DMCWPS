const axios = require('axios');
// 127.0.0.1 rather than "localhost": on Windows + Node, "localhost" may resolve to IPv6 (::1) first,
// while uvicorn listens on IPv4 only -> ECONNREFUSED even though the service is running.
const BASE = () => (process.env.ML_URL || 'http://127.0.0.1:8000').replace(/\/+$/, '');
const W = { infrastructure_condition: .22, traffic_score: .16, population_density: .10, weather_severity: .16, event_score: .05,
  location_importance: .10, emergency_route: .12, complaint_severity: .09 };
const LBL = { infrastructure_condition: 'Poor infrastructure', traffic_score: 'Traffic load', population_density: 'Population density',
  weather_severity: 'Weather severity', event_score: 'Nearby event', location_importance: 'Location importance',
  emergency_route: 'Emergency route', complaint_severity: 'Complaint severity' };
const lvl = p => p >= 75 ? 'Critical' : p >= 60 ? 'High' : p >= 40 ? 'Medium' : 'Low';
const adjust = (f, c = {}) => ({ ...f, weather_severity: f.weather_severity + (c.rainfall || 0) * 1.5, traffic_score: f.traffic_score + (c.traffic || 0) * 1.5 });
const num = v => typeof v === 'number' && Number.isFinite(v);
const norm = r => {
  if (!r || !num(r.risk_score) || !num(r.priority_score) || !r.priority_level) throw new Error('Malformed response from ML service');
  return { riskScore: r.risk_score, priorityScore: r.priority_score, priorityLevel: r.priority_level, explanation: r.explanation, features: r.features, id: r.id, source: 'ml' };
};
function fallback(f0, cond, id) { // used only when the Python service genuinely fails
  const f = adjust(f0, cond); for (const k in f) f[k] = Math.min(100, f[k]);
  const c = Object.keys(W).map(k => [k, W[k] * f[k]]), risk = Math.min(100, c.reduce((a, b) => a + b[1], 0) * 1.2);
  const pri = Math.min(100, .7 * risk + .2 * f.complaint_severity + .1 * f.emergency_route), tot = c.reduce((a, b) => a + b[1], 0) || 1;
  const explanation = c.sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, v]) => ({ feature: k, label: LBL[k], impact: +(v / tot * 100).toFixed(1) }));
  return { riskScore: +risk.toFixed(1), priorityScore: +pri.toFixed(1), priorityLevel: lvl(pri), explanation, features: f, id, source: 'fallback' };
}

// ---- diagnostics: say WHY the ML service failed, without flooding the console every 10 s ----
const state = { available: null, lastError: null, lastOkAt: null, lastFailAt: null, url: null };
const short = d => { try { return (typeof d === 'string' ? d : JSON.stringify(d)).slice(0, 300); } catch { return '[unprintable body]'; } };
function describe(err, path) {
  const url = BASE() + path, code = err.code || err.errors?.[0]?.code;
  if (err.response) return `HTTP ${err.response.status} from ${url} - response: ${short(err.response.data)}`;
  if (code === 'ECONNABORTED' || code === 'ETIMEDOUT') return `timeout calling ${url} (${err.message})`;
  if (code === 'ECONNREFUSED') return `connection refused at ${url} - is the ML service running? (cd ml-service && uvicorn app:app --port 8000)`;
  if (code === 'ENOTFOUND') return `host not found for ${url} - check ML_URL`;
  return `${code || 'request error'} calling ${url}: ${err.message || 'no message'}`;
}
function logFail(reason) { // ONE line per outage (not per retry); the recovery line is printed by logOk()
  const first = state.available !== false;
  state.available = false; state.lastError = reason; state.lastFailAt = new Date().toISOString(); state.url = BASE();
  if (first) console.warn(`[ML] unavailable. Reason: ${reason}. Last known scores are kept (marked stale); new complaints use fallback scoring. Logged once until it recovers.`);
}
function logOk() {
  if (state.available === false) console.log('[ML] service reachable again - using ML predictions');
  state.available = true; state.lastError = null; state.lastOkAt = new Date().toISOString(); state.url = BASE();
}
const NETWORK = new Set(['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'ECONNABORTED', 'EAI_AGAIN']);
async function post(path, body, timeout) {
  const go = () => axios.post(BASE() + path, body, { timeout, headers: { 'Content-Type': 'application/json' } });
  try { return await go(); }
  catch (e) {
    const code = e.code || e.errors?.[0]?.code;
    if (!e.response && NETWORK.has(code)) { await new Promise(r => setTimeout(r, 400)); try { return await go(); } catch (e2) { e2.path = path; throw e2; } }
    e.path = path; throw e;
  }
}

// ML_DISABLED=true: run WITHOUT the ML service (e.g. a free deployment). The documented fallback formula is then the normal scorer, not an outage:
// no network calls, no "ML down" state, scores are labelled "fallback".
exports.disabled = () => /^(1|true|yes|on)$/i.test(String(process.env.ML_DISABLED || ''));
exports.expectedSource = () => (exports.disabled() ? 'fallback' : 'ml');
exports.predict = async (features, conditions = {}) => {
  if (exports.disabled()) return fallback(features, conditions);
  try { const r = norm((await post('/predict', { features, conditions }, 6000)).data); logOk(); return r; }
  catch (e) { logFail(describe(e, '/predict')); return fallback(features, conditions); }
};
// items: [{ id, features, conditions? }] - each complaint may carry its OWN conditions (rain / traffic at its map cell); batch-level conditions are the default.
// opts.strict: on failure THROW instead of using the fallback formula (the priority engine then keeps the last known scores).
exports.recalc = async (items, conditions = {}, opts = {}) => {
  if (!items.length) return { results: [], order: [] };
  if (exports.disabled()) { const results = items.map(i => ({ ...fallback(i.features, i.conditions || conditions, i.id), conditions: i.conditions || conditions })); return { results, order: results.map((_, i) => i).sort((a, b) => results[b].priorityScore - results[a].priorityScore) }; }
  const withCond = items.map(i => ({ ...i, conditions: i.conditions || conditions }));
  try {
    const { data } = await post('/recalculate-batch', { complaints: withCond, conditions }, 15000);
    if (!Array.isArray(data.results) || data.results.length !== items.length) throw new Error('ML batch response does not match the request');
    const r = { results: data.results.map((x, i) => ({ ...norm(x), conditions: withCond[i].conditions })), order: data.order }; logOk(); return r;
  } catch (e) {
    logFail(describe(e, '/recalculate-batch'));
    if (opts.strict) throw Object.assign(new Error('ML service unavailable'), { mlDown: true });
    const results = withCond.map(i => ({ ...fallback(i.features, i.conditions, i.id), conditions: i.conditions }));
    return { results, order: results.map((_, i) => i).sort((a, b) => results[b].priorityScore - results[a].priorityScore) };
  }
};
// Called once at start-up: the Node server may boot before uvicorn does, so retry for a while.
exports.probe = async (tries = 8, delayMs = 2000) => {
  for (let i = 1; i <= tries; i++) {
    try { await axios.get(BASE() + '/health', { timeout: 3000 }); logOk(); console.log(`[ML] connected to ${BASE()}`); return true; }
    catch (e) { logFail(describe(e, '/health')); if (i < tries) await new Promise(r => setTimeout(r, delayMs)); }
  }
  return false;
};
exports.state = state;
Object.assign(exports, { W, LBL, adjust });
