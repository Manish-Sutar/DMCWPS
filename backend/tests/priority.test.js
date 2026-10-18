// Pure rules of the priority engine: no database, no network.
const test = require('node:test'), assert = require('node:assert/strict');
const pr = require('../lib/priority'), tr = require('../lib/trafficEstimate'), geo = require('../lib/geo'), prov = require('../lib/providers');

test('levels and hysteresis: a score hovering at a boundary does not flip-flop', () => {
  assert.deepEqual([75, 74.9, 60, 59.9, 40, 39.9].map(pr.level), ['Critical', 'High', 'High', 'Medium', 'Medium', 'Low']);
  assert.equal(pr.levelWithHysteresis('Critical', 74.2), 'Critical', 'dropping 0.8 below 75 stays Critical');
  assert.equal(pr.levelWithHysteresis('Critical', 72.5), 'High', 'clearly below: drops');
  assert.equal(pr.levelWithHysteresis('High', 75.1), 'Critical', 'rising crosses at once');
  assert.equal(pr.levelWithHysteresis(undefined, 80), 'Critical');
});
test('rain and traffic map onto the ML scales (0-40 / 0-35) and are capped', () => {
  assert.equal(pr.rainPoints(0, 1), 0); assert.equal(pr.rainPoints(50, 1), 40); assert.equal(pr.rainPoints(500, 1), 40);
  assert.ok(pr.rainPoints(30, 0.2) < pr.rainPoints(30, 1), 'low chance of rain counts for less');
  assert.equal(pr.trafficPoints(100), 35); assert.equal(pr.trafficPoints(0), 0); assert.deepEqual(pr.toConditions({ rainMm: 25, rainProb: 1, trafficIndex: 50 }), { rainfall: 20, traffic: 18 });
});
test('type rules: drainage + heavy rain goes up, road damage on a busy road goes up, quiet cases do not', () => {
  const dry = pr.typeRules({ workType: 'Drainage Overflow', rainMm: 0 }), heavy = pr.typeRules({ workType: 'Drainage Overflow', rainMm: 30 }), extreme = pr.typeRules({ workType: 'Drainage Overflow', rainMm: 60 });
  assert.equal(dry.length, 0); assert.equal(heavy[0].points, 10); assert.equal(extreme[0].points, 15);
  assert.equal(pr.typeRules({ workType: 'Road Damage', roadBusy: 1, trafficIndex: 20 })[0].points, 8);
  assert.equal(pr.typeRules({ workType: 'Road Damage', roadBusy: .38, trafficIndex: 10 }).length, 0, 'a quiet lane gets no busy-road bonus');
  assert.equal(pr.typeRules({ workType: 'Road Damage', roadBusy: .38, trafficIndex: 70 })[0].points, 8, 'live traffic can make any road busy');
  assert.equal(pr.typeRules({ workType: 'Streetlight Failure', trafficIndex: 60, hour: 21 })[0].points, 5); assert.equal(pr.typeRules({ workType: 'Streetlight Failure', trafficIndex: 60, hour: 13 }).length, 0);
  assert.ok(pr.typeRules({ workType: 'Fallen Tree', rainMm: 30 }).length === 1 && pr.typeRules({ workType: 'Garbage Overflow', rainMm: 12 }).length === 1);
});
test('age, status and community adjustments are bounded', () => {
  assert.equal(pr.ageBonus(0), 0); assert.equal(pr.ageBonus(24), 1); assert.equal(pr.ageBonus(100000), 10);
  assert.ok(pr.statusAdjust('Reopened') > 0 && pr.statusAdjust('On Hold') < 0 && pr.statusAdjust('Pending') === 0); assert.ok(pr.statusAdjust('Assigned', 2) > pr.statusAdjust('Assigned', 1));
  assert.equal(pr.communityBonus(1, 2), 5); assert.equal(pr.communityBonus(50, 50), 10);
});
test('compose: ML base + rules, clamped to 0-100, with an explainable breakdown', () => {
  const c = pr.compose({ mlBase: 60, env: { rainMm: 30, trafficIndex: 70 }, workType: 'Drainage Overflow', status: 'Pending', ageHours: 48 });
  assert.equal(c.score, 72); assert.deepEqual(c.parts.map(p => p.key), ['rule_drain_rain', 'age']); assert.equal(c.rulesTotal, 12);
  assert.equal(pr.compose({ mlBase: 98, env: { rainMm: 60 }, workType: 'Drainage Overflow', status: 'Reopened', ageHours: 500 }).score, 100);
  assert.equal(pr.compose({ mlBase: 3, env: {}, workType: 'Garbage Overflow', status: 'On Hold', ageHours: 0 }).score, 0);
});
test('a change is "meaningful" only when it moves enough or crosses a level', () => {
  assert.equal(pr.meaningful(60, 63, 'High', 'High', 5), false); assert.equal(pr.meaningful(60, 65, 'High', 'High', 5), true);
  assert.equal(pr.meaningful(74, 75, 'High', 'Critical', 5), true, 'crossing a level always counts'); assert.equal(pr.meaningful(null, 50, 'Medium', 'Medium', 5), false);
});
test('traffic estimate: rush hour beats night, main road beats a lane, weekends are calmer; never lacks a value', () => {
  const at = (hour, roadType, weekend = false) => tr.estimate({ hour, roadType, weekend });
  assert.ok(at(18, 'main') > at(3, 'main') && at(18, 'main') > at(18, 'local') && at(18, 'main') > at(18, 'main', true));
  for (let h = 0; h < 24; h++) for (const t of ['main', 'collector', 'local', 'unknown']) { const v = at(h, t); assert.ok(Number.isInteger(v) && v >= 0 && v <= 100); }
  assert.equal(tr.roadTypeOf({ roadType: 'local' }), 'local'); assert.equal(tr.roadTypeOf({ emergencyRoute: true }), 'main'); assert.equal(tr.roadTypeOf({ trafficImpact: true }), 'collector'); assert.equal(tr.roadTypeOf({}), 'unknown');
  assert.deepEqual([10, 30, 60, 90].map(tr.level), ['Light', 'Moderate', 'Heavy', 'Severe']);
});
test('geo grid: nearby points share one ~3 km cell, far points do not; local time follows the configured zone', () => {
  const a = geo.cellOf(19.9975, 73.7898), b = geo.cellOf(19.9985, 73.7905), far = geo.cellOf(20.1, 73.9);
  assert.equal(a.key, b.key); assert.notEqual(a.key, far.key); assert.ok(Math.abs(a.lat - 19.9975) < 0.02);
  assert.equal(geo.localParts(new Date('2026-10-17T00:00:00Z'), 'Asia/Kolkata').hour, 5); assert.equal(geo.localParts(new Date('2026-10-17T00:00:00Z'), 'Asia/Kolkata').weekend, true);
  assert.ok(geo.haversineM(19.9975, 73.7898, 19.9975, 73.7988) > 900 && geo.haversineM(19.9975, 73.7898, 19.9975, 73.7988) < 1100);
});
test('OpenWeather parser: next 24 h only, sums rain, keeps the highest chance of rain', () => {
  const now = Date.UTC(2026, 9, 16, 6, 0, 0), slot = (h, rain, pop) => ({ dt: (now + h * 3600e3) / 1000, pop, ...(rain ? { rain: { '3h': rain } } : {}) });
  const json = { list: [slot(1, 2.5, .4), slot(4, 10, .9), slot(7, 0, .1), slot(10, 0, 0), slot(13, 1, .2), slot(16, 0, 0), slot(19, 0, 0), slot(22, 3, .5), slot(25, 50, 1), slot(28, 50, 1)] };
  assert.deepEqual(prov.parseOpenWeather(json, now), { mm: 16.5, prob: 0.9, slots: 8 });
  assert.throws(() => prov.parseOpenWeather({}, now), /unexpected/); assert.throws(() => prov.parseOpenWeather({ list: [] }, now), /empty/);
});
test('Mapbox parser: averages congestion; "no data" is null, malformed is an error', () => {
  assert.deepEqual(prov.parseMapbox({ routes: [{ legs: [{ annotation: { congestion_numeric: [20, null, 60, 100] } }] }] }), { index: 60 });
  assert.deepEqual(prov.parseMapbox({ routes: [{ legs: [{ annotation: { congestion: ['low', 'heavy', 'unknown'] } }] }] }), { index: 40 });
  assert.equal(prov.parseMapbox({ routes: [{ legs: [{ annotation: { congestion_numeric: [null, null] } }] }] }), null); assert.equal(prov.parseMapbox({ code: 'NoRoute' }), null);
  assert.throws(() => prov.parseMapbox({ code: 'InvalidInput' }), /unexpected/);
});
test('HERE parser: jam factor 0-10 becomes a 0-100 index', () => {
  assert.deepEqual(prov.parseHere({ results: [{ currentFlow: { jamFactor: 2 } }, { currentFlow: { jamFactor: 6 } }, {}] }), { index: 40 }); assert.equal(prov.parseHere({ results: [] }), null); assert.throws(() => prov.parseHere({}), /unexpected/);
});
test('API keys never appear in error text', () => { assert.ok(!/SECRET123/.test(prov.safeError({ message: 'GET https://x?appid=SECRET123&lat=1 failed' }))); assert.match(prov.safeError({ response: { status: 401, data: { message: 'Invalid API key' } } }), /HTTP 401/); });
test('config: TomTom is never used; unknown providers fall back with a warning; no key = estimate', () => {
  const { load } = require('../config'), x = load({ TRAFFIC_PROVIDER: 'tomtom', MAPBOX_TOKEN: 'm' }).external;
  assert.equal(x.trafficProvider, 'mapbox'); assert.match(x.warnings[0], /not supported/); assert.equal(x.trafficEffective, 'mapbox');
  assert.equal(load({}).external.trafficEffective, 'estimate'); assert.equal(load({ TRAFFIC_PROVIDER: 'here', HERE_API_KEY: 'h' }).external.trafficEffective, 'here'); assert.equal(load({ TRAFFIC_PROVIDER: 'here', MAPBOX_TOKEN: 'm' }).external.trafficEffective, 'estimate', 'HERE selected but no HERE key');
  assert.equal(load({ CONDITIONS_TTL_MINUTES: '1' }).external.ttlMs, 600000); assert.equal(load({ CONDITIONS_TTL_MINUTES: '99' }).external.ttlMs, 900000);
  assert.equal(load({ DATA_SOURCE: 'LIVE' }).external.dataSource, 'live'); assert.equal(load({}).external.dataSource, 'simulator');
  const src = require('fs').readFileSync(require('path').join(__dirname, '../lib/providers.js'), 'utf8') + require('fs').readFileSync(require('path').join(__dirname, '../services/conditionsCache.js'), 'utf8'); assert.ok(!/tomtom/i.test(src));
});

test('config: in production the JWT secrets must be set, different and at least 32 characters', () => {
  const { load } = require('../config'), long = c => c.repeat(40);
  assert.throws(() => load({ NODE_ENV: 'production', JWT_ACCESS_SECRET: 'short', JWT_REFRESH_SECRET: 'alsoshort' }), /at least 32/);
  assert.throws(() => load({ NODE_ENV: 'production', JWT_ACCESS_SECRET: long('a'), JWT_REFRESH_SECRET: long('a') }), /two different/);
  assert.throws(() => load({ NODE_ENV: 'production' }), /two different/); assert.doesNotThrow(() => load({ NODE_ENV: 'production', JWT_ACCESS_SECRET: long('a'), JWT_REFRESH_SECRET: long('b') })); assert.doesNotThrow(() => load({}), 'development stays easy');
});
