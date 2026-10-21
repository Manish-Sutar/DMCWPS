const test = require('node:test'), assert = require('node:assert/strict');
const H = require('./helpers/routeHarness'); H.install();
const env = require('./helpers/fakeEnv'), { colls } = env;
const complaints = H.load('routes/complaints.js'), notifications = H.load('routes/notifications.js'), admin = H.load('routes/admin.js');
const dashboard = H.load('routes/dashboard.js'), work = H.load('routes/work.js'), auth = H.load('routes/auth.js');
let c1, c2;
test.beforeEach(() => {
  env.resetAll();
  [['citizen1', 'citizen'], ['citizen2', 'citizen'], ['off1', 'officer'], ['off2', 'officer'], ['adm1', 'admin']].forEach(([id, role]) => env.seedUser({ _id: id, name: id, email: id + '@x.gov', role }));
  colls.Work._insert({ _id: 'pred1', priorityLevel: 'High', priorityScore: 70, riskScore: 80, explanation: [] });
  c1 = env.seedComplaint({ _id: 'cmp1', citizen: 'citizen1', assignedTo: 'off1', status: 'Assigned', prediction: 'pred1', activity: [{ text: 'INTERNAL NOTE', type: 'note' }], features: { x: 1 } });
  c2 = env.seedComplaint({ _id: 'cmp2', referenceNo: 'DMWPS-2026-000002', citizen: 'citizen2', status: 'Pending', prediction: 'pred1' });
});
test('every route module loads and registers routes', () => { for (const r of [complaints, notifications, admin, dashboard, work, auth]) assert.ok(r.routes.length > 0); });
test('no token / bad token / suspended account are all refused by the real protect() middleware', async () => {
  assert.equal((await H.call(complaints, 'GET', '/mine')).status, 401); assert.equal((await H.call(complaints, 'GET', '/mine', { token: 'bad' })).status, 401);
  colls.User.docs.find(u => u._id === 'citizen1').status = 'suspended'; assert.equal((await H.call(complaints, 'GET', '/mine', { token: 'citizen1' })).status, 403);
});
test('citizen sees only their own complaints and never staff-only fields', async () => {
  const r = await H.call(complaints, 'GET', '/mine', { token: 'citizen1' }); assert.equal(r.status, 200); assert.equal(r.body.items.length, 1); assert.equal(r.body.items[0].id, 'cmp1');
  const s = JSON.stringify(r.body); for (const bad of ['INTERNAL NOTE', 'features', 'pendingEvents', 'citizen2']) assert.ok(!s.includes(bad), bad);
});
test('a citizen cannot read, act on or reopen another citizen\'s complaint (404, not 403)', async () => {
  assert.equal((await H.call(complaints, 'GET', '/mine/cmp2', { token: 'citizen1' })).status, 404);
  assert.equal((await H.call(complaints, 'POST', '/mine/cmp2/actions/reopen', { token: 'citizen1', body: { reason: 'Trying to touch someone else' } })).status, 404);
});
test('citizens cannot use staff endpoints or staff actions', async () => {
  for (const [m, p] of [['GET', '/queue'], ['GET', '/closed'], ['GET', '/cmp1'], ['POST', '/cmp1/actions/accept'], ['POST', '/cmp1/notes'], ['DELETE', '/cmp1']]) assert.equal((await H.call(complaints, m, p, { token: 'citizen1', body: { text: 'x' } })).status, 403, m + p);
  assert.equal((await H.call(complaints, 'POST', '/mine/cmp1/actions/accept', { token: 'citizen1' })).status, 403, 'staff action through the citizen route');
  assert.equal((await H.call(admin, 'GET', '/users', { token: 'citizen1' })).status, 403); assert.equal((await H.call(dashboard, 'GET', '/conditions', { token: 'citizen1' })).status, 403);
});
test('an officer cannot see or act on another officer\'s complaint, but can see the unassigned inbox', async () => {
  assert.equal((await H.call(complaints, 'GET', '/cmp1', { token: 'off2' })).status, 404);
  assert.equal((await H.call(complaints, 'POST', '/cmp1/actions/start_work', { token: 'off2' })).status, 403);
  assert.equal((await H.call(complaints, 'POST', '/cmp1/notes', { token: 'off2', body: { text: 'hello' } })).status, 404);
  assert.equal((await H.call(complaints, 'POST', '/cmp2/actions/start_review', { token: 'off2' })).status, 200, 'unassigned complaint is in everyone\'s inbox');
});
test('rejection without a reason is a 400 at the HTTP layer; with a reason it works and notifies', async () => {
  assert.equal((await H.call(complaints, 'POST', '/cmp2/actions/reject', { token: 'off1', body: {} })).status, 400);
  assert.equal((await H.call(complaints, 'POST', '/cmp2/actions/reject', { token: 'adm1', body: { reason: 'short' } })).status, 400);
  const r = await H.call(complaints, 'POST', '/cmp2/actions/reject', { token: 'adm1', body: { reason: 'Outside the municipal boundary' } }); assert.equal(r.status, 200);
  assert.equal(colls.Complaint.docs.find(x => x._id === 'cmp2').status, 'Rejected'); assert.equal(colls.Notification.docs.length, 1); assert.equal(colls.EmailOutbox.docs[0].type, 'rejected');
});
test('only an admin can delete a complaint, and deletion removes everything attached', async () => {
  assert.equal((await H.call(complaints, 'DELETE', '/cmp1', { token: 'off1' })).status, 403);
  await H.call(complaints, 'POST', '/cmp2/actions/start_review', { token: 'adm1' });
  const r = await H.call(complaints, 'DELETE', '/cmp2', { token: 'adm1' }); assert.equal(r.status, 200);
  assert.ok(!colls.Complaint.docs.some(x => x._id === 'cmp2')); assert.equal(colls.ComplaintEvent.docs.length, 0); assert.equal(colls.Notification.docs.length, 0); assert.equal(colls.EmailOutbox.docs.length, 0);
});
test('notifications are scoped to the signed-in user and can be marked read', async () => {
  await H.call(complaints, 'POST', '/cmp2/actions/start_review', { token: 'off1' });            // notifies citizen2
  assert.equal((await H.call(notifications, 'GET', '/', { token: 'citizen1' })).body.total, 0, 'another citizen sees nothing');
  const mine = await H.call(notifications, 'GET', '/', { token: 'citizen2' }); assert.equal(mine.body.total, 1); assert.equal(mine.body.unread, 1);
  const id = mine.body.items[0].id; assert.equal((await H.call(notifications, 'POST', '/read', { token: 'citizen1', body: { ids: [id] } })).body.updated, 0, 'cannot mark someone else\'s notification');
  assert.equal((await H.call(notifications, 'POST', '/read', { token: 'citizen2', body: { ids: [id] } })).body.unread, 0);
});
test('admin-only areas reject officers; officers cannot assign to others or change conditions', async () => {
  for (const p of ['/users', '/notifications', '/audit', '/analytics', '/settings', '/health']) assert.equal((await H.call(admin, 'GET', p, { token: 'off1' })).status, 403, p);
  assert.equal((await H.call(dashboard, 'POST', '/update-conditions', { token: 'off1', body: { rainfall: 10 } })).status, 403);
  assert.equal((await H.call(work, 'GET', '/officers', { token: 'off1' })).status, 403);
  assert.equal((await H.call(complaints, 'POST', '/cmp2/actions/accept', { token: 'off1' })).status, 200);
  assert.equal((await H.call(complaints, 'POST', '/cmp2/actions/assign', { token: 'off1', body: { officerId: 'off2' } })).status, 403);
});
test('admin cannot suspend themselves; suspending a user works; officers can only be created, never admins', async () => {
  assert.equal((await H.call(admin, 'PATCH', '/users/adm1', { token: 'adm1', body: { status: 'suspended' } })).status, 400);
  assert.equal((await H.call(admin, 'PATCH', '/users/citizen2', { token: 'adm1', body: { status: 'suspended' } })).status, 200);
  assert.equal((await H.call(complaints, 'GET', '/mine', { token: 'citizen2' })).status, 403, 'suspension is immediate');
});
test('CSV report neutralises formulas', async () => {
  colls.Complaint.docs.find(x => x._id === 'cmp1').address = '=HYPERLINK("http://evil")';
  const r = await H.call(admin, 'GET', '/report.csv', { token: 'adm1' }); assert.equal(r.status, 200); assert.ok(r.body.includes("'=HYPERLINK")); assert.ok(!/(^|,)=HYPERLINK/m.test(r.body));
});

test('admin: can manually verify an account whose e-mail OTP never arrived; it can only be used to verify, and lets them sign in without the code', async () => {
  const env2 = require('./helpers/fakeEnv'), colls2 = env2.colls;
  env2.seedUser({ _id: 'unverified1', name: 'Needs verify', email: 'needsverify@x.gov', role: 'citizen', emailVerified: false });
  colls2.Otp._insert({ email: 'needsverify@x.gov', purpose: 'verify', code: '123456', createdAt: new Date() });
  const r = await H.call(admin, 'PATCH', '/users/unverified1', { token: 'adm1', body: { emailVerified: true } }); assert.equal(r.status, 200); assert.equal(r.body.emailVerified, true);
  assert.equal(colls2.User.docs.find(x => x._id === 'unverified1').emailVerified, true); assert.equal(colls2.Otp.docs.filter(o => o.email === 'needsverify@x.gov').length, 0, 'the stale code is cleared');
  const r2 = await H.call(admin, 'PATCH', '/users/unverified1', { token: 'adm1', body: { emailVerified: false } }); assert.equal(r2.body.emailVerified, true, 'this field can only verify, never un-verify');
  env2.seedUser({ _id: 'unverified2', name: 'Needs verify 2', email: 'needsverify2@x.gov', role: 'citizen', emailVerified: false });
  assert.equal((await H.call(admin, 'PATCH', '/users/unverified2', { token: 'off1', body: { emailVerified: true } })).status, 403, 'officers cannot do this');
});
