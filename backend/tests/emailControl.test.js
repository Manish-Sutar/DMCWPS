const test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), path = require('path');
const { env, notify, outbox } = require('./helpers/setup')();
const { colls, mail } = env;
const ec = require('../lib/emailControl'), sm = require('../lib/stateMachine'), vis = require('../lib/visibility');
const settings = require('../services/settings'), routing = require('../services/emailRouting');
const fire = async (email, userOver = {}, compOver = {}) => { env.resetAll(); mail.sent.length = 0; mail.failures = 0;
  env.seedUser({ _id: 'citizen1', name: 'Asha', email, role: 'citizen', ...userOver }); const c = env.seedComplaint(compOver);
  await notify.recordEvent({ complaint: c, type: 'rejected', fromStatus: 'Pending', toStatus: 'Rejected', ctx: { reason: 'Outside municipal limits' }, dedupeKey: 'k:' + Math.random(), actorRole: 'officer' }); return colls.EmailOutbox.docs[0]; };

test('placeholder / demo addresses are recognised', () => {
  for (const e of ['citizen@dmwps.gov', 'a@example.com', 'a@mail.example.org', 'x@foo.test', 'x@host.invalid', 'nonsense']) assert.equal(ec.isPlaceholder(e), true, e);
  for (const e of ['asha@gmail.com', 'ravi@outlook.in', 'x@city.gov.in']) assert.equal(ec.isPlaceholder(e), false, e);
});
test('nothing is ever sent to citizen@dmwps.gov; the row is kept as "skipped" for the admin', async () => {
  const row = await fire('citizen@dmwps.gov'); await outbox.runOnce();
  assert.equal(row.status, 'skipped'); assert.equal(mail.sent.length, 0); assert.match(row.statusReason, /placeholder/i);
});
test('an admin block stops e-mail to that citizen but the portal notification is still created', async () => {
  const row = await fire('asha@gmail.com', { emailControl: { blocked: true, reason: 'asked to stop' } }); await outbox.runOnce();
  assert.equal(row.status, 'blocked'); assert.equal(mail.sent.length, 0); assert.equal(colls.Notification.docs.length, 1);
});
test('a muted complaint sends no e-mail', async () => {
  const row = await fire('asha@gmail.com', {}, { emailMuted: true }); await outbox.runOnce(); assert.equal(row.status, 'blocked'); assert.equal(mail.sent.length, 0);
});
test('a block made AFTER queueing is honoured at send time', async () => {
  await fire('asha@gmail.com'); colls.User.docs[0].emailControl = { blocked: true }; await outbox.runOnce();
  assert.equal(colls.EmailOutbox.docs[0].status, 'blocked'); assert.equal(mail.sent.length, 0);
});
test('mail goes to the citizen\'s CURRENT address, even if it changed after queueing', async () => {
  await fire('old@gmail.com'); colls.User.docs[0].email = 'new@gmail.com'; await outbox.runOnce();
  assert.equal(mail.sent.length, 1); assert.equal(mail.sent[0].to, 'new@gmail.com'); assert.equal(colls.EmailOutbox.docs[0].to, 'new@gmail.com');
});
test('retarget moves waiting e-mails to the new address and leaves sent ones alone', async () => {
  await fire('old@gmail.com'); colls.EmailOutbox.docs.push({ _id: 'sentrow', user: 'citizen1', status: 'sent', to: 'old@gmail.com' });
  await routing.retarget('citizen1', 'fresh@gmail.com');
  assert.equal(colls.EmailOutbox.docs.find(d => d._id === 'sentrow').to, 'old@gmail.com'); assert.equal(colls.EmailOutbox.docs[0].to, 'fresh@gmail.com');
});
test('"pause all e-mails" keeps rows queued, resuming sends them', async () => {
  await fire('asha@gmail.com'); await settings.setEmailControl({ paused: true, reason: 'maintenance' }, 'admin1');
  assert.equal(await outbox.runOnce(), 0); assert.equal(mail.sent.length, 0); assert.equal(colls.EmailOutbox.docs[0].status, 'pending');
  await settings.setEmailControl({ paused: false }, 'admin1'); await outbox.runOnce(); assert.equal(mail.sent.length, 1);
});
test('an optional update queued before the citizen switched optional e-mails off is cancelled, not sent', async () => {
  env.resetAll(); mail.sent.length = 0; env.seedUser({ _id: 'citizen1', name: 'A', email: 'asha@gmail.com', role: 'citizen' }); const c = env.seedComplaint();
  await notify.recordEvent({ complaint: c, type: 'work_started', fromStatus: 'Assigned', toStatus: 'In Progress', dedupeKey: 'k:ws', actorRole: 'officer' });
  colls.User.docs[0].notificationPrefs = { emailOptionalUpdates: false }; await outbox.runOnce(); assert.equal(colls.EmailOutbox.docs[0].status, 'cancelled'); assert.equal(mail.sent.length, 0);
});
test('citizens never see internal e-mail decisions; staff do', () => {
  const ev = { _id: 'e1', type: 'rejected', title: 't', summary: 's', at: new Date() };
  assert.equal(vis.citizenEvent(ev, { state: 'blocked' }).email, 'portal_only'); assert.equal(vis.citizenEvent(ev, { state: 'blocked' }, true).email, 'blocked');
});
test('ADMIN can reject in every status EXCEPT Rejected, Completed and Closed (decision 3)', () => {
  for (const status of sm.STATUSES) { const r = sm.evaluate({ action: 'reject', status, role: 'admin' }); assert.equal(r.ok, !['Rejected', 'Completed', 'Closed'].includes(status), status); }
  assert.equal(sm.evaluate({ action: 'reject', status: 'Completed', role: 'officer' }).ok, false, 'officers keep the normal workflow');
  const blocked = sm.evaluate({ action: 'reject', status: 'Closed', role: 'admin' }); assert.match(blocked.message, /Reopen it first/);
});
test('admin can reopen a rejected complaint even when citizen appeals are off; citizens cannot', () => {
  assert.equal(sm.evaluate({ action: 'reopen', status: 'Rejected', role: 'admin', policy: { appealsEnabled: false } }).ok, true);
  assert.equal(sm.evaluate({ action: 'reopen', status: 'Rejected', role: 'citizen', policy: { appealsEnabled: false } }).ok, false);
});
test('admin override actions: assign / resolve / close work from any open state, and the new status is always valid', () => {
  for (const status of sm.OPEN_STATES) for (const action of ['assign', 'progress', 'close', 'escalate']) { const r = sm.evaluate({ action, status, role: 'admin' }); assert.equal(r.ok, true, action + ' from ' + status); assert.ok(sm.STATUSES.includes(r.to)); }
  assert.equal(sm.evaluate({ action: 'resume', status: 'Info Requested', role: 'admin' }).to, 'Under Review');
});
test('the live simulator can no longer create complaints, and no demo seeding code exists', () => {
  const live = fs.readFileSync(path.join(__dirname, '../utils/liveEngine.js'), 'utf8');
  assert.ok(!/createComplaint|spawn\(/.test(live)); assert.ok(!fs.existsSync(path.join(__dirname, '../utils/seedData.js')));
  assert.ok(!/seedData|SEED_DEMO/.test(fs.readFileSync(path.join(__dirname, '../server.js'), 'utf8')));
});
