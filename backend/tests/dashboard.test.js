// Priority controls over HTTP (real route code + real protect()/role() middleware).
const test = require('node:test'), assert = require('node:assert/strict');
const H = require('./helpers/routeHarness'); H.install();
const env = require('./helpers/fakeEnv'), { colls } = env;
const dashboard = H.load('routes/dashboard.js'), settings = require('../services/settings'), sim = require('../utils/conditions');
test.beforeEach(async () => { env.resetAll(); [['citizen1', 'citizen'], ['off1', 'officer'], ['off2', 'officer'], ['adm1', 'admin']].forEach(([id, role]) => env.seedUser({ _id: id, name: id, email: id + '@x.gov', role })); settings.getPriority(true); await settings.setPriority({ dataSource: 'simulator', drift: false, rainMm: 0, trafficIndex: 0 }, 'adm1'); sim.rainMm = 0; sim.trafficIndex = 0; });
test('staff can read the priority status; citizens cannot; only admins can change it', async () => {
  const get = await H.call(dashboard, 'GET', '/priority', { token: 'off1' }); assert.equal(get.status, 200); assert.equal(get.body.label, 'SIMULATED'); assert.equal(get.body.simulated, true);
  assert.equal((await H.call(dashboard, 'GET', '/priority', { token: 'citizen1' })).status, 403);
  for (const [m, p, b] of [['PUT', '/priority-settings', { dataSource: 'live' }], ['POST', '/update-conditions', { rainMm: 10 }], ['POST', '/recalculate', {}], ['GET', '/data-sources', undefined]]) assert.equal((await H.call(dashboard, m, p, { token: 'off1', body: b })).status, 403, p);
});
test('admin switches the data source; invalid values are refused; the what-if sliders only work in Simulator mode', async () => {
  const live = await H.call(dashboard, 'PUT', '/priority-settings', { token: 'adm1', body: { dataSource: 'live' } }); assert.equal(live.status, 200); assert.equal(live.body.label, 'LIVE DATA');
  const blocked = await H.call(dashboard, 'POST', '/update-conditions', { token: 'adm1', body: { rainMm: 30 } }); assert.equal(blocked.status, 409); assert.match(blocked.body.message, /Simulator/);
  assert.equal((await H.call(dashboard, 'PUT', '/priority-settings', { token: 'adm1', body: { dataSource: 'tomtom' } })).status, 400);
  await H.call(dashboard, 'PUT', '/priority-settings', { token: 'adm1', body: { dataSource: 'simulator' } });
  const ok = await H.call(dashboard, 'POST', '/update-conditions', { token: 'adm1', body: { rainMm: 30, trafficIndex: 70 } }); assert.equal(ok.status, 200); assert.deepEqual(ok.body.sim, { rainMm: 30, trafficIndex: 70, drift: false });
  assert.equal((await H.call(dashboard, 'POST', '/update-conditions', { token: 'adm1', body: { rainMm: 500 } })).status, 400); assert.equal((await H.call(dashboard, 'POST', '/update-conditions', { token: 'adm1', body: { trafficIndex: -3 } })).status, 400);
});
test('Critical alerts: an officer sees their own and the shared inbox, never another officer\'s; admins see all', async () => {
  const A = (user, msg) => colls.StaffAlert._insert({ user, complaint: 'c', kind: 'critical', message: msg, readBy: [], createdAt: new Date() });
  A('off1', 'mine'); A('off2', 'theirs'); A(null, 'inbox');
  const o1 = (await H.call(dashboard, 'GET', '/alerts', { token: 'off1' })).body.map(a => a.message).sort(); assert.deepEqual(o1, ['inbox', 'mine']);
  assert.equal((await H.call(dashboard, 'GET', '/alerts', { token: 'adm1' })).body.length, 3);
  await H.call(dashboard, 'POST', '/alerts/read', { token: 'off1' }); assert.ok((await H.call(dashboard, 'GET', '/alerts', { token: 'off1' })).body.every(a => a.read));
});
test('every backend module loads (catches missing exports / bad requires that syntax checks miss)', () => {
  const fs = require('fs'), path = require('path'); for (const d of ['routes', 'services', 'lib', 'utils', 'middleware']) for (const f of fs.readdirSync(path.join(__dirname, '..', d)).filter(f => f.endsWith('.js'))) assert.doesNotThrow(() => H.load(`${d}/${f}`), `${d}/${f}`);
});
test('server.js (which cannot be started without real Express/Mongo) at least compiles; so do all scripts', () => {
  const fs = require('fs'), path = require('path'), vm = require('vm');
  for (const f of ['server.js', ...fs.readdirSync(path.join(__dirname, '..', 'scripts')).map(x => 'scripts/' + x)]) assert.doesNotThrow(() => new vm.Script('(function(require,module,exports,__dirname,__filename,process){' + fs.readFileSync(path.join(__dirname, '..', f), 'utf8').replace(/^#!.*/, '') + '\n})', { filename: f }), f);
});
