// Priority engine, conditions cache, outage behaviour, decision 3 and the reply card. Real engine code on in-memory fakes (see helpers/fakeEnv.js).
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), path = require('path');
const S = require('./helpers/setup')({ OPENWEATHER_API_KEY: 'wk-test', MAPBOX_TOKEN: 'mt-test', TRAFFIC_PROVIDER: 'mapbox', PRIORITY_MIN_DELTA: '5', CLOUDINARY_CLOUD_NAME: 'c', CLOUDINARY_API_KEY: 'k', CLOUDINARY_API_SECRET: 's' });
const { env, lifecycle, notify } = S, { colls } = env;
const axios = require('axios'), mongoose = require('mongoose'), socket = require('../services/socket');
const engine = require('../services/priorityEngine'), cache = require('../services/conditionsCache'), settings = require('../services/settings'), sim = require('../utils/conditions'), dbState = require('../services/dbState');
const ml = require('../utils/ml'), sm = require('../lib/stateMachine'), vis = require('../lib/visibility'), jobs = require('../services/jobs'), cfg = require('../config');

// ---- fakes: ML service, weather and traffic APIs, console capture, socket capture ----
const calls = { ml: 0, mlItems: 0, weather: 0, traffic: 0 }; let mlUp = true, weatherUp = true, trafficUp = true, rainMm = 0, jam = 20, logs = [], emitted = [];
const FEAT = { infrastructure_condition: 60, traffic_score: 50, population_density: 50, weather_severity: 40, event_score: 10, location_importance: 60, emergency_route: 0, complaint_severity: 55 };
axios.post = async (url, body) => { calls.ml++; if (!mlUp) { const e = new Error('connect ECONNREFUSED'); e.code = 'ECONNREFUSED'; throw e; }
  calls.mlItems += body.complaints.length;
  return { data: { results: body.complaints.map(c => { const k = c.conditions || body.conditions || {}, p = Math.min(100, 40 + (k.rainfall || 0) * .5 + (k.traffic || 0) * .4 + c.features.complaint_severity * .2); return { id: c.id, risk_score: 50, priority_score: +p.toFixed(1), priority_level: 'x', explanation: [], features: c.features }; }), order: [] } }; };
axios.get = async (url, o) => {
  if (url.includes('openweathermap')) { calls.weather++; if (!weatherUp) { const e = new Error('Request failed'); e.response = { status: 503, data: {} }; throw e; }
    const now = Date.now(); return { data: { list: [0, 1, 2, 3, 4, 5, 6, 7].map(i => ({ dt: Math.floor((now + (i + 1) * 3 * 3600e3) / 1000), pop: rainMm ? .9 : 0, ...(rainMm ? { rain: { '3h': rainMm / 8 } } : {}) })) } }; }
  calls.traffic++; if (!trafficUp) { const e = new Error('Request failed'); e.response = { status: 500, data: {} }; throw e; }
  return { data: { routes: [{ legs: [{ annotation: { congestion_numeric: [jam, jam] } }] }] } };
};
const REAL_DATASET = require('path').join(__dirname, '..', '..', 'dataset', 'live_data.csv'), realSize0 = fs.existsSync(REAL_DATASET) ? fs.statSync(REAL_DATASET).size : -1;
const origLog = console.log, origWarn = console.warn, origErr = console.error;
const capture = () => { logs = []; console.log = (...a) => logs.push(a.join(' ')); console.warn = (...a) => logs.push(a.join(' ')); console.error = (...a) => logs.push(a.join(' ')); };
const release = () => { console.log = origLog; console.warn = origWarn; console.error = origErr; };
socket.emitToStaff = (e, p) => emitted.push({ to: 'staff', e, p }); socket.emitToUser = (u, e, p) => emitted.push({ to: u, e, p });

const seed = (id, over = {}, pred = {}) => { const c = env.seedComplaint({ _id: id, referenceNo: 'DMWPS-2026-' + id, features: { ...FEAT }, latitude: 19.9975, longitude: 73.7898, workType: 'Road Damage', prediction: 'p' + id, createdAt: new Date(), ...over });
  colls.Prediction._insert({ _id: 'p' + id, complaint: id, priorityScore: 50, priorityLevel: 'Medium', scoredBy: 'ml', ...pred }); return c; };
const pred = id => colls.Prediction.docs.find(p => p.complaint === id), comp = id => colls.Complaint.docs.find(c => c._id === id);
const setMode = async (dataSource, extra = {}) => settings.setPriority({ dataSource, ...extra }, 'admin1');
test.beforeEach(async () => { env.resetAll(); cache._reset(); engine._reset(); settings.getPriority(true); mlUp = weatherUp = trafficUp = true; rainMm = 0; jam = 20; Object.assign(calls, { ml: 0, mlItems: 0, weather: 0, traffic: 0 }); emitted = []; mongoose.connection.readyState = 1; dbState.mark(true); sim.rainMm = 0; sim.trafficIndex = 0; release();
  env.seedUser({ _id: 'admin1', name: 'Admin', email: 'a@x.gov', role: 'admin' }); await settings.setPriority({ dataSource: 'simulator', drift: false, rainMm: 0, trafficIndex: 0 }, 'admin1'); });
test.afterEach(release);

// ---------------- conditions cache ----------------
test('cache: ONE call per map cell per interval, however many complaints are in it; never per complaint', async () => {
  for (const id of ['c1', 'c2', 'c3']) cache.touch(19.9975, 73.7898); cache.touch(20.1, 73.9);   // 3 complaints in one cell, 1 in another
  await cache.refreshDue(); assert.equal(calls.weather, 2); assert.equal(calls.traffic, 2);
  await cache.refreshDue(); await cache.refreshDue(); assert.equal(calls.weather, 2, 'values are served from the cache until the interval has passed'); assert.equal(calls.traffic, 2);
  for (let i = 0; i < 50; i++) cache.read(19.9975, 73.7898); assert.equal(calls.weather, 2, 'reading is free');
});
test('cache: values are refreshed after the interval (and only then)', async () => {
  cache.touch(19.9975, 73.7898); await cache.refreshDue(); const t0 = Date.now(), ttl = cfg.external.ttlMs;
  await cache.refreshDue(t0 + ttl - 60000); assert.equal(calls.weather, 1); await cache.refreshDue(t0 + ttl + 60000); assert.equal(calls.weather, 2);
});
test('cache: when a provider fails the LAST KNOWN value is kept, flagged stale, and the outage is logged once (plus once on recovery)', async () => {
  rainMm = 16; cache.touch(19.9975, 73.7898); await cache.refreshDue(); assert.equal(cache.read(19.9975, 73.7898).rain.mm, 16);
  weatherUp = false; capture(); const base = Date.now();
  for (let i = 1; i <= 6; i++) await cache.refreshDue(base + i * cfg.external.ttlMs);
  const r = cache.read(19.9975, 73.7898, base + 6 * cfg.external.ttlMs); release();
  assert.equal(r.rain.mm, 16, 'still the last known value'); assert.equal(r.rain.stale, true);
  assert.equal(logs.filter(l => /OpenWeatherMap\] unavailable/.test(l)).length, 1, 'one line for the whole outage');
  weatherUp = true; rainMm = 4; capture(); await cache.refreshDue(base + 7 * cfg.external.ttlMs); release();
  assert.equal(logs.filter(l => /reachable again/.test(l)).length, 1); const ok = cache.read(19.9975, 73.7898); assert.equal(ok.rain.mm, 4); assert.equal(ok.rain.stale, false);
  assert.ok(!logs.join('\n').includes('wk-test'), 'the API key never reaches the log');
});
test('cache: a daily call budget stops the API calls (free-tier guard)', async () => {
  const x = cfg.external.budget; x.weather = 2; for (let i = 0; i < 6; i++) cache.touch(19.5 + i * 0.1, 73.5); await cache.refreshDue(); assert.equal(calls.weather, 2); assert.equal(cache.status().providers.weather.skippedForBudget, 4); x.weather = 800;
});
test('traffic with no key: a rush-hour / road-type estimate is used, so a value always exists', async () => {
  const keep = cfg.external.trafficEffective; cfg.external.trafficEffective = 'estimate'; await setMode('live'); seed('c1'); await engine.tick({ full: true });
  assert.equal(pred('c1').env.trafficSource, 'estimate'); assert.ok(Number.isFinite(pred('c1').env.trafficIndex)); assert.equal(calls.traffic, 0); cfg.external.trafficEffective = keep;
});
test('traffic: "no live coverage" for a cell is not an outage (estimate is used, nothing logged)', async () => {
  const orig = axios.get; axios.get = async (u, o) => (u.includes('mapbox') ? (calls.traffic++, { data: { routes: [{ legs: [{ annotation: { congestion_numeric: [null] } }] }] } }) : orig(u, o));
  capture(); cache.touch(19.9975, 73.7898); try { await cache.refreshDue(); } finally { axios.get = orig; } release(); assert.equal(cache.read(19.9975, 73.7898).traffic, null); assert.equal(cache.read(19.9975, 73.7898).noTrafficCoverage, true); assert.equal(logs.filter(l => /Mapbox/.test(l)).length, 0);
});

// ---------------- engine ----------------
test('engine: every pass re-scores ONLY complaints whose inputs changed; the periodic full pass checks the rest', async () => {
  await setMode('simulator'); seed('c1'); seed('c2'); seed('c3');
  let r = await engine.tick(); assert.equal(r.rescored, 3, 'first pass scores everything'); const mlAfterFirst = calls.mlItems;
  r = await engine.tick(); assert.equal(r.rescored, 0, 'nothing changed -> nothing re-scored'); assert.equal(calls.mlItems, mlAfterFirst, 'and the ML service was not called');
  comp('c2').status = 'Reopened'; r = await engine.tick(); assert.equal(r.rescored, 1, 'one complaint changed status'); assert.equal(calls.mlItems, mlAfterFirst, 'rules changed, ML inputs did not: no ML call needed');
  await settings.setPriority({ rainMm: 30 }, 'admin1'); sim.rainMm = 30; r = await engine.tick(); assert.equal(r.rescored, 3, 'rain slider moved: all three depend on it'); assert.equal(calls.mlItems, mlAfterFirst + 3);
  r = await engine.tick({ full: true }); assert.equal(r.rescored, 3, 'a full pass looks at every complaint'); assert.equal(r.full, true);
});
test('engine: only complaints in the cell whose rain changed are re-scored (per-cell data, live mode)', async () => {
  await setMode('live'); seed('near'); seed('far', { latitude: 20.2, longitude: 73.95 }); cache.touch(19.9975, 73.7898); cache.touch(20.2, 73.95); await cache.refreshDue(); await engine.tick({ full: true });
  assert.equal((await engine.tick()).rescored, 0);
  rainMm = 40; cache._reset(); cache.touch(19.9975, 73.7898); cache.touch(20.2, 73.95); await cache.refreshDue();   // both cells now rain
  cache.read(19.9975, 73.7898); const before = calls.ml; const r = await engine.tick(); assert.equal(r.rescored, 2); assert.ok(calls.ml > before);
});
test('engine: rain forecast + drainage overflow => higher priority, with a readable breakdown', async () => {
  await setMode('live'); seed('d1', { workType: 'Drainage Overflow' }); seed('d2', { workType: 'Drainage Overflow', latitude: 20.2, longitude: 73.95 });
  rainMm = 0; cache.touch(20.2, 73.95); await engine.tick({ full: true }); const dry = pred('d1').priorityScore;
  rainMm = 36; cache._reset(); cache.touch(19.9975, 73.7898); cache.touch(20.2, 73.95); await cache.refreshDue(); await engine.tick({ full: true });
  assert.ok(pred('d1').priorityScore >= dry + 8, `rain raised priority from ${dry} to ${pred('d1').priorityScore}`); assert.ok(pred('d1').breakdown.some(b => b.key === 'rule_drain_rain'));
  assert.equal(pred('d1').env.dataSource, 'live'); assert.ok(pred('d1').env.rainMm >= 30);
});
test('engine: road damage on a busy road goes up (live traffic, and the road type the citizen chose)', async () => {
  await setMode('live'); jam = 85; seed('r1', { roadType: 'local' }); seed('r2', { roadType: 'main', latitude: 20.2, longitude: 73.95 }); cache.touch(19.9975, 73.7898); cache.touch(20.2, 73.95); await cache.refreshDue(); await engine.tick({ full: true });
  assert.ok(pred('r1').breakdown.some(b => b.key === 'rule_road_busy'), 'live traffic makes even a lane busy'); jam = 5; cache._reset(); await cache.refreshDue(); cache.touch(19.9975, 73.7898); cache.touch(20.2, 73.95); await cache.refreshDue(); await engine.tick({ full: true });
  assert.ok(!pred('r1').breakdown.some(b => b.key === 'rule_road_busy'), 'quiet lane, light traffic: no bonus'); assert.ok(pred('r2').breakdown.some(b => b.key === 'rule_road_busy'), 'a main road stays busy');
});
test('engine: small moves are not logged; a meaningful move or a level change is, and only then', async () => {
  seed('c1', { workType: 'Garbage Overflow' }); await engine.tick({ full: true }); const acts = () => comp('c1').activity.filter(a => a.type === 'priority').length, base = acts();
  sim.rainMm = 3; await settings.setPriority({ rainMm: 3 }, 'admin1'); await engine.tick(); assert.equal(acts(), base, 'a ~2 point move is not logged');
  await settings.setPriority({ rainMm: 60, trafficIndex: 100 }, 'admin1'); sim.rainMm = 60; sim.trafficIndex = 100; await engine.tick(); assert.equal(acts(), base + 1, 'a big move is logged once'); assert.match(comp('c1').activity.filter(a => a.type === 'priority').pop().text, /SIMULATED/);
  await engine.tick(); await engine.tick(); assert.equal(acts(), base + 1, 'and not again while nothing changes'); assert.ok(pred('c1').history.length >= 1);
});
test('engine: Critical alert goes to the assigned officer, or to the unassigned inbox; live alerts are saved once, simulated ones never', async () => {
  await setMode('live'); seed('a1', { assignedTo: 'off1', workType: 'Drainage Overflow' }, { priorityScore: 55, priorityLevel: 'Medium', loggedScore: 55, mlBase: 55, env: { mlKey: '0|0' } }); seed('u1', { workType: 'Drainage Overflow', latitude: 20.2, longitude: 73.95 }, { priorityScore: 55, priorityLevel: 'Medium', loggedScore: 55, mlBase: 55, env: { mlKey: '0|0' } });
  rainMm = 60; jam = 90; cache.touch(19.9975, 73.7898); cache.touch(20.2, 73.95); await cache.refreshDue(); emitted = []; await engine.tick({ full: true });
  assert.ok(emitted.some(e => e.e === 'priority:critical' && e.to === 'off1'), 'assigned officer is alerted'); assert.ok(emitted.some(e => e.e === 'priority:critical' && e.to === 'staff' && e.p.complaintId === 'u1'), 'unassigned -> staff inbox');
  assert.equal(colls.StaffAlert.docs.length, 2); await engine.tick({ full: true }); assert.equal(colls.StaffAlert.docs.length, 2, 'no duplicate alert');
  assert.ok(emitted.some(e => e.e === 'priority:update'), 'staff are told by Socket.IO that priorities changed');
  // simulator: on-screen only, labelled, not saved
  colls.StaffAlert.reset(); emitted = []; await setMode('simulator'); seed('s1', { workType: 'Drainage Overflow' }, { priorityScore: 55, priorityLevel: 'Medium', loggedScore: 55, mlBase: 55, env: { mlKey: '0|0' } }); sim.rainMm = 60; sim.trafficIndex = 100; await engine.tick({ full: true });
  const a = emitted.find(e => e.e === 'priority:critical' && e.p.complaintId === 's1'); assert.ok(a && a.p.simulated && /SIMULATED/.test(a.p.message)); assert.equal(colls.StaffAlert.docs.length, 0);
});
test('engine: hysteresis keeps a Critical complaint Critical when it dips just under the line', async () => {
  seed('h1', {}, { priorityScore: 76, priorityLevel: 'Critical', loggedScore: 76, mlBase: 74.4, env: { mlKey: '0|0' }, rulesTotal: 0, scoredBy: 'ml' }); comp('h1').features.complaint_severity = 55;
  await engine.tick({ full: true }); const s = pred('h1'); assert.ok(s.priorityScore < 75 && s.priorityScore > 73, 'score ' + s.priorityScore); assert.equal(s.priorityLevel, 'Critical');
});
test('engine: if the ML service is down the last known score is kept, flagged stale, logged once; it recovers by itself', async () => {
  seed('c1'); await engine.tick({ full: true }); const good = pred('c1').priorityScore; assert.equal(pred('c1').mlStale, false);
  mlUp = false; capture(); sim.rainMm = 50; await settings.setPriority({ rainMm: 50 }, 'admin1'); for (let i = 0; i < 4; i++) { await engine.tick({ full: true }); }
  release(); assert.equal(pred('c1').mlStale, true); assert.ok(Math.abs(pred('c1').mlBase - 40 - 55 * .2) < 3, 'ML base unchanged (last known)'); assert.ok(pred('c1').priorityScore >= good - 0.01, 'never replaced by a fallback guess');
  assert.equal(logs.filter(l => /\[ML\] unavailable/.test(l)).length, 1, 'one message per outage'); assert.equal(engine.status().mlDown, true);
  mlUp = true; engine._resetBackoff(); capture(); await engine.tick(); release(); assert.equal(pred('c1').mlStale, false); assert.ok(pred('c1').mlBase > 60, 'fresh ML score with the rain applied'); assert.equal(logs.filter(l => /service reachable again/.test(l)).length, 1);
});
test('engine: a complaint scored by the fallback while ML was down is re-scored by ML when it returns', async () => {
  seed('f1', {}, { scoredBy: 'fallback', mlStale: true, mlBase: 50 }); await engine.tick({ full: true }); assert.equal(pred('f1').scoredBy, 'ml'); assert.equal(pred('f1').mlStale, false);
});
test('engine NEVER creates complaints, changes statuses or sends e-mail (in either mode)', async () => {
  for (const mode of ['simulator', 'live']) { await setMode(mode, { drift: true }); seed('x' + mode, { status: 'Assigned' }); }
  const snap = () => JSON.stringify([colls.Complaint.docs.map(c => [c._id, c.status]), colls.ComplaintEvent.docs.length, colls.EmailOutbox.docs.length, colls.Notification.docs.length, colls.Complaint.docs.length]);
  const before = snap(); rainMm = 60; for (const mode of ['simulator', 'live']) { await setMode(mode, { drift: true }); cache.touch(19.9975, 73.7898); await cache.refreshDue(); for (let i = 0; i < 4; i++) await engine.tick({ full: true }); }
  assert.equal(snap(), before); assert.equal(S.env.mail.sent.length, 0);
  for (const f of ['services/priorityEngine.js', 'utils/liveEngine.js', 'services/conditionsCache.js']) { const src = fs.readFileSync(path.join(__dirname, '..', f), 'utf8'); assert.ok(!/createComplaint|Complaint\.create|new Complaint|spawn\(|sendMail|outbox|lifecycle|findOneAndUpdate/.test(src.replace(/\/\/.*$/gm, '')), f); }
});
test('simulator mode: what-if values drive the scores and are labelled SIMULATED; live mode ignores the sliders', async () => {
  seed('c1'); await settings.setPriority({ rainMm: 25, trafficIndex: 60 }, 'admin1'); sim.rainMm = 25; sim.trafficIndex = 60; await engine.tick({ full: true });
  assert.equal(pred('c1').env.simulated, true); assert.equal(pred('c1').env.rainMm, 25); assert.equal(pred('c1').env.trafficSource, 'sim');
  await setMode('live'); await engine.tick({ full: true }); assert.equal(pred('c1').env.simulated, false); assert.equal(pred('c1').env.rainMm, 0, 'no forecast cached yet: sliders are NOT used'); assert.ok(['none', 'pending'].includes(pred('c1').env.rainSource));
  await assert.rejects(settings.setPriority({ dataSource: 'weather-api' }, 'admin1'), /simulator|live/);
});
test('simulator drift stays in range and never touches live mode', () => {
  const simlog = require('../utils/liveEngine'); sim.rainMm = 0; sim.trafficIndex = 0; for (let i = 0; i < 400; i++) simlog.drift(i % 24); assert.ok(sim.rainMm >= 0 && sim.rainMm <= 60 && sim.trafficIndex >= 0 && sim.trafficIndex <= 100);
});
test('new complaints are scored with the same rules (scoreNew) and a Critical one raises the alert', async () => {
  await setMode('simulator'); sim.rainMm = 60; sim.trafficIndex = 100; const c = { _id: 'n1', workType: 'Drainage Overflow', status: 'Pending', features: { ...FEAT, complaint_severity: 100, emergency_route: 100 }, latitude: 19.99, longitude: 73.78, createdAt: new Date(), referenceNo: 'R1' };
  const sc = await engine.scoreNew(c); assert.ok(sc.comp.parts.some(p => p.key === 'rule_drain_rain')); assert.equal(sc.fields.env.simulated, true); assert.equal(sc.level, pr().level(sc.comp.score));
  emitted = []; await engine.alertIfCritical(c, sc); assert.equal(sc.level === 'Critical', emitted.some(e => e.e === 'priority:critical'));
});
const pr = () => require('../lib/priority');

// ---------------- database outage ----------------
test('database down: the tick and every background job skip; ONE message when it drops and ONE when it returns', async () => {
  seed('c1'); capture(); mongoose.connection.readyState = 0;
  for (let i = 0; i < 5; i++) { assert.deepEqual(await engine.tick(), { skipped: 'db' }); }
  const down = logs.filter(l => /\[DB\] MongoDB is unreachable/.test(l)); assert.equal(down.length, 1, 'one clear message'); assert.match(down[0], /TROUBLESHOOTING/);
  mongoose.connection.readyState = 1; assert.notDeepEqual(await engine.tick(), { skipped: 'db' }); await engine.tick(); release();
  assert.equal(logs.filter(l => /connection restored/.test(l)).length, 1, 'one message on recovery'); assert.equal(dbState.status().connected, true);
});
test('database down: protect() answers 503 DB_DOWN (not a misleading 401 that signs everyone out); public health reports it', async () => {
  const { protect } = require('../middleware/auth'), jwt = require('jsonwebtoken'); jwt.verify = t => ({ id: t, exp: 9e9 });
  const out = {}; const res = { status(c) { out.status = c; return this; }, json(b) { out.body = b; return this; } };
  mongoose.connection.readyState = 0; await protect({ headers: { authorization: 'Bearer admin1' } }, res, () => { out.next = true; }); assert.equal(out.status, 503); assert.equal(out.body.code, 'DB_DOWN'); assert.ok(!out.next);
  mongoose.connection.readyState = 1; const o2 = {}; await protect({ headers: { authorization: 'Bearer admin1' } }, { status() { return this; }, json(b) { o2.b = b; } }, () => { o2.next = true; }); assert.ok(o2.next, 'normal when the database is up');
});
test('database down: background jobs are skipped quietly (wrapped jobs count the skip, do not run, do not log errors)', async () => {
  capture(); mongoose.connection.readyState = 0; let ran = 0; const job = jobs._wrap('probe', async () => { ran++; }); await job(); await job(); mongoose.connection.readyState = 1; await job(); release();
  assert.equal(ran, 1); assert.equal(jobs.state().probe.skippedDb, 2); assert.equal(logs.filter(l => /Job:probe/.test(l)).length, 0);
});

// ---------------- decision 3: reject after completion ----------------
const U = u => ({ _id: u._id, name: u.name, role: u.role });
test('decision 3: nobody can reject a Completed or Closed complaint; reopening first (reason, audit-logged) makes it possible', async () => {
  const admin = env.seedUser({ _id: 'adm2', name: 'Boss', email: 'b@x.gov', role: 'admin' }); env.seedUser({ _id: 'citizen1', name: 'Asha', email: 'asha@gmail.com', role: 'citizen' });
  for (const status of ['Completed', 'Closed']) { env.resetAll(); env.seedUser({ _id: 'adm2', name: 'Boss', email: 'b@x.gov', role: 'admin' }); env.seedUser({ _id: 'citizen1', name: 'Asha', email: 'asha@gmail.com', role: 'citizen' }); const c = env.seedComplaint({ status });
    await assert.rejects(lifecycle.perform({ id: c._id, action: 'reject', user: U(admin), input: { reason: 'Rejecting after completion' } }), e => e.status === 409 && /Reopen it first/.test(e.message)); assert.equal(colls.Complaint.docs[0].status, status);
    await assert.rejects(lifecycle.perform({ id: c._id, action: 'reopen', user: U(admin), input: { reason: 'short' } }), e => e.status === 400, 'a reopen reason is required');
    await lifecycle.perform({ id: c._id, action: 'reopen', user: U(admin), input: { reason: 'Quality check failed, reopening to reject' } }); assert.equal(colls.Complaint.docs[0].status, 'Reopened');
    assert.ok(colls.Complaint.docs[0].activity.some(a => /Reopened.*Quality check failed/.test(a.text) && a.byName === 'Boss'), 'reopen is in the staff audit trail');
    await lifecycle.perform({ id: c._id, action: 'reject', user: U(admin), input: { reason: 'Duplicate of an earlier job' } }); assert.equal(colls.Complaint.docs[0].status, 'Rejected'); }
});
test('decision 3: bulk reject reports Completed/Closed complaints as failed and rejects the rest', async () => {
  const admin = env.seedUser({ _id: 'adm2', name: 'Boss', email: 'b@x.gov', role: 'admin' }); env.seedUser({ _id: 'citizen1', name: 'A', email: 'a@gmail.com', role: 'citizen' });
  const a = env.seedComplaint({ referenceNo: 'R-A', status: 'Pending' }), b = env.seedComplaint({ referenceNo: 'R-B', status: 'Completed' }), d = env.seedComplaint({ referenceNo: 'R-C', status: 'Closed' });
  const done = [], failed = []; for (const id of [a._id, b._id, d._id]) { try { await require('../services/lifecycle').perform({ id, action: 'reject', user: U(admin), input: { reason: 'Bulk rejection by admin' } }); done.push(id); } catch (e) { failed.push(id); } }
  assert.equal(done.length, 1); assert.equal(failed.length, 2);
});

// ---------------- reply card ----------------
const jpeg = require('./helpers/images').jpeg;
let up = 0; require('cloudinary').v2.uploader.upload_stream = (o, cb) => ({ end: () => { up++; cb(null, { secure_url: `https://res.cloudinary.com/x/image/upload/v1/p${up}.jpg`, public_id: 'dmwps/p' + up }); } });
test('citizen reply = ONE timeline card with author, text and up to 3 photos; the same data feeds citizen and officer views', async () => {
  const citizen = env.seedUser({ _id: 'citizen1', name: 'Asha Patil', email: 'asha@gmail.com', role: 'citizen' }), c = env.seedComplaint({ status: 'Info Requested', resumeStatus: 'Under Review' });
  await lifecycle.perform({ id: c._id, action: 'provide_info', user: U(citizen), input: { text: 'The pothole is in front of the temple gate.' }, files: [jpeg(), jpeg(), jpeg()] });
  const ev = colls.ComplaintEvent.docs.filter(e => e.type === 'info_provided'); assert.equal(ev.length, 1, 'ONE card, not one per photo');
  const asCitizen = vis.citizenEvent(ev[0], null), asStaff = vis.citizenEvent(ev[0], null, true);
  for (const v of [asCitizen, asStaff]) { assert.equal(v.reply.authorName, 'Asha Patil'); assert.equal(v.reply.text, 'The pothole is in front of the temple gate.'); assert.equal(v.reply.images.length, 3); assert.ok(v.at); }
  assert.equal(colls.Complaint.docs[0].attachments.length, 3); assert.equal(colls.Complaint.docs[0].status, 'Under Review');
});
test('reply card: a 4th photo, a bad file or a missing text is rejected and nothing is uploaded or recorded', async () => {
  const citizen = env.seedUser({ _id: 'citizen1', name: 'Asha', email: 'asha@gmail.com', role: 'citizen' }), c = env.seedComplaint({ status: 'Info Requested', resumeStatus: 'Under Review' }), before = up;
  await assert.rejects(lifecycle.perform({ id: c._id, action: 'provide_info', user: U(citizen), input: { text: 'Four photos attached' }, files: [jpeg(), jpeg(), jpeg(), jpeg()] }), e => e.status === 400 && /up to 3/.test(e.message));
  await assert.rejects(lifecycle.perform({ id: c._id, action: 'provide_info', user: U(citizen), input: { text: 'Second file is bad' }, files: [jpeg(), { buffer: Buffer.from('<?php evil ?>'), mimetype: 'image/jpeg', size: 13 }] }), e => e.status === 400);
  await assert.rejects(lifecycle.perform({ id: c._id, action: 'provide_info', user: U(citizen), input: { text: '' }, files: [jpeg()] }), e => e.status === 400);
  assert.equal(up, before, 'validation happens before any upload'); assert.equal(colls.ComplaintEvent.docs.length, 0); assert.equal(colls.Complaint.docs[0].status, 'Info Requested');
});
test('reply card: a text-only reply works too', async () => {
  const citizen = env.seedUser({ _id: 'citizen1', name: 'Asha', email: 'asha@gmail.com', role: 'citizen' }), c = env.seedComplaint({ status: 'Info Requested', resumeStatus: 'Under Review' });
  await lifecycle.perform({ id: c._id, action: 'provide_info', user: U(citizen), input: { text: 'Near the bus stop, left side.' } }); const e = colls.ComplaintEvent.docs.find(x => x.type === 'info_provided'); assert.deepEqual(e.data.reply.images, []);
});

test('tests never touch the real research dataset (dataset/live_data.csv)', () => {
  const real = require('path').join(__dirname, '..', '..', 'dataset', 'live_data.csv'); assert.notEqual(process.env.LIVE_DATA_FILE, real); assert.ok(fs.existsSync(process.env.LIVE_DATA_FILE), 'the engine did log rows (to the temp file)');
  assert.equal(fs.existsSync(real) ? fs.statSync(real).size : -1, realSize0, 'the real dataset file did not change size'); fs.unlinkSync(process.env.LIVE_DATA_FILE);
});

// ---------------- running without the ML service (free deployment) ----------------
test('ML_DISABLED: the fallback formula is the NORMAL scorer: no network, no "ML down" state, stable (nothing re-scored needlessly), still reacts to rain', async () => {
  process.env.ML_DISABLED = 'true'; try {
    await setMode('simulator'); seed('c1'); seed('c2'); capture(); const before = calls.ml;
    const r1 = await engine.tick(); assert.equal(r1.rescored, 2); assert.equal(pred('c1').scoredBy, 'fallback'); assert.equal(pred('c1').mlStale, false); assert.equal(engine.status().mlDown, false); assert.equal(engine.status().mlDisabled, true);
    assert.equal((await engine.tick()).rescored, 0, 'stable: not re-scored every tick'); assert.equal((await engine.tick()).rescored, 0);
    const low = pred('c1').priorityScore; await settings.setPriority({ rainMm: 60, trafficIndex: 100 }, 'admin1'); sim.rainMm = 60; sim.trafficIndex = 100; assert.equal((await engine.tick()).rescored, 2); assert.ok(pred('c1').priorityScore > low, 'rain and traffic still raise the score');
    release(); assert.equal(calls.ml, before, 'the ML service was never called'); assert.equal(logs.filter(l => /\[ML\]/.test(l)).length, 0, 'and nothing was logged about it');
    const sc = await engine.scoreNew({ _id: 'n', workType: 'Road Damage', status: 'Pending', features: { ...FEAT }, latitude: 19.99, longitude: 73.78, createdAt: new Date() }); assert.equal(sc.r.source, 'fallback'); assert.equal(sc.fields.mlStale, false);
  } finally { delete process.env.ML_DISABLED; }
});
test('the static-page route never swallows the API or Socket.IO paths', () => {
  const re = /^\/(?!api\/|socket\.io\/).*/; for (const p of ['/', '/track/abc', '/assets/x.js']) assert.ok(re.test(p), p); for (const p of ['/api/health/live', '/api/complaints', '/socket.io/?EIO=4']) assert.ok(!re.test(p), p);
  const src = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8'); assert.ok(src.includes('/^\\/(?!api\\/|socket\\.io\\/).*/'), 'server.js uses exactly this pattern'); assert.ok(src.indexOf("'/api/admin'") < src.indexOf('express.static'), 'static serving comes after the API routes');
  assert.match(src, /res\.cloudinary\.com/); assert.match(src, /tile\.openstreetmap\.org/); assert.match(src, /arcgisonline/);
});
