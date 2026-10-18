const test = require('node:test'), assert = require('node:assert/strict');
const { env, notify, outbox, lifecycle, reference, cfg } = require('./helpers/setup')();
const { colls, mail } = env;
let citizen, officer, officer2, admin, c;
test.beforeEach(() => {
  env.resetAll();
  citizen = env.seedUser({ _id: 'citizen1', name: 'Asha', email: 'asha@gmail.com', role: 'citizen' });
  officer = env.seedUser({ _id: 'off1', name: 'R. Patil', email: 'o1@x.gov', role: 'officer', department: 'Public Works' });
  officer2 = env.seedUser({ _id: 'off2', name: 'S. More', email: 'o2@x.gov', role: 'officer' });
  admin = env.seedUser({ _id: 'adm1', name: 'Admin', email: 'a@x.gov', role: 'admin' });
  c = env.seedComplaint();
});
const U = u => ({ _id: u._id, name: u.name, role: u.role, department: u.department });
const run = (action, user, input = {}, extra = {}) => lifecycle.perform({ id: c._id, action, user: U(user), input, ...extra });
const status = () => colls.Complaint.docs[0].status;
const types = () => colls.ComplaintEvent.docs.map(e => e.type);
const outboxFor = t => colls.EmailOutbox.docs.filter(e => e.type === t);

test('reference numbers are unique, sequential and well formed', async () => {
  const a = await reference.next(new Date('2026-10-01')), b = await reference.next(new Date('2026-10-02'));
  assert.equal(a, 'DMWPS-2026-000001'); assert.equal(b, 'DMWPS-2026-000002');
});
test('registration: timeline entry, portal notification and a pending confirmation e-mail are created once', async () => {
  const pe = { complaint: c, type: 'registered', fromStatus: null, toStatus: 'Pending', dedupeKey: `${c._id}:registered`, actorRole: 'citizen', actorId: 'citizen1' };
  await notify.recordEvent(pe); await notify.recordEvent(pe); // the same event twice (retry / double submit)
  assert.equal(colls.ComplaintEvent.docs.length, 1); assert.equal(colls.Notification.docs.length, 1); assert.equal(colls.EmailOutbox.docs.length, 1);
  const row = colls.EmailOutbox.docs[0]; assert.equal(row.to, 'asha@gmail.com'); assert.equal(row.status, 'pending');
  assert.ok(row.subject.includes('DMWPS-2026-000001') && row.text.includes('Track your complaint') && row.text.includes('Road Damage'));
  assert.ok(colls.ComplaintEvent.docs[0].notifiedAt);
});
test('full life-cycle writes every event to the timeline and notifies the citizen', async () => {
  await run('start_review', officer); await run('accept', officer); await run('assign', admin, { officerId: 'off1', department: 'Roads' });
  await run('acknowledge', officer); await run('start_work', officer); await run('progress', officer, { note: 'Crew has arrived on site' });
  await run('resolve', officer, { summary: 'Pothole filled and surface levelled' }); await run('close', admin);
  assert.deepEqual(types(), ['review_started', 'review_completed', 'assigned', 'assignment_acknowledged', 'work_started', 'progress_update', 'resolved', 'closed']);
  assert.equal(status(), 'Closed'); assert.equal(colls.Notification.docs.length, 8); assert.equal(colls.Complaint.docs[0].pendingEvents.length, 0, 'embedded outbox drained');
  // portal-only events never produce e-mails; essential/optional ones do
  assert.equal(outboxFor('assignment_acknowledged').length, 0); assert.equal(outboxFor('assigned').length, 1); assert.equal(outboxFor('resolved').length, 1); assert.equal(colls.EmailOutbox.docs.length, 7);
  assert.equal(colls.Complaint.docs[0].assignedDepartment, 'Roads');
  const assigned = colls.ComplaintEvent.docs.find(e => e.type === 'assigned'); assert.equal(assigned.data.assignment.officer, 'R. Patil');
});
test('rejection without a valid reason is blocked on the server; with a reason it notifies in portal and e-mail', async () => {
  await assert.rejects(run('reject', officer, {}), e => e.status === 400); await assert.rejects(run('reject', officer, { reason: 'no' }), e => e.status === 400);
  assert.equal(status(), 'Pending'); assert.equal(colls.ComplaintEvent.docs.length, 0);
  await run('reject', officer, { reason: 'This is a duplicate of DMWPS-2026-000009' });
  assert.equal(status(), 'Rejected'); const ev = colls.ComplaintEvent.docs[0]; assert.equal(ev.type, 'rejected'); assert.equal(ev.reason, 'This is a duplicate of DMWPS-2026-000009');
  const row = outboxFor('rejected')[0]; assert.ok(row.html.includes('duplicate of DMWPS-2026-000009') && row.text.includes('Reason for rejection') && row.subject.includes('Complaint rejected'));
  assert.ok(row.text.includes('Resubmission')); assert.ok(!row.text.includes('Appeal:'), 'no appeal promised: APPEALS_ENABLED is off');
  assert.equal(colls.Notification.docs[0].title, 'Complaint rejected');
});
test('hold -> resume and info request -> citizen reply return to the previous status', async () => {
  await run('accept', officer); await run('assign', admin, { officerId: 'off1' }); await run('start_work', officer);
  await run('hold', officer, { reason: 'Waiting for the asphalt delivery tomorrow' }); assert.equal(status(), 'On Hold'); await run('resume', officer); assert.equal(status(), 'In Progress');
  await run('request_info', officer, { message: 'Please tell us the nearest landmark' }); assert.equal(status(), 'Info Requested');
  await assert.rejects(run('start_work', officer), e => e.status === 409);
  await run('provide_info', citizen, { text: 'It is next to the bus stop' }); assert.equal(status(), 'In Progress');
  assert.ok(outboxFor('info_requested')[0].text.includes('nearest landmark')); assert.equal(outboxFor('info_provided').length, 0);
});
test('escalation is recorded once; reopening after resolution notifies the citizen', async () => {
  await run('escalate', officer, { reason: 'Emergency route is completely blocked' }); await assert.rejects(run('escalate', admin, { reason: 'Again, for good measure' }), e => e.status === 409);
  assert.equal(types().filter(t => t === 'escalated').length, 1);
  await run('accept', officer); await run('assign', admin, { officerId: 'off1' }); await run('start_work', officer); await run('resolve', officer, { summary: 'Surface repaired and tested' });
  await run('reopen', citizen, { reason: 'The hole has opened up again after rain' }); assert.equal(status(), 'Reopened'); assert.equal(colls.Complaint.docs[0].reopenCount, 1);
  assert.equal(outboxFor('reopened').length, 1);
});
test('authorization: citizens and other officers cannot touch a complaint', async () => {
  await assert.rejects(lifecycle.perform({ id: c._id, action: 'accept', user: U(citizen) }), e => e.status === 403);
  const stranger = env.seedUser({ _id: 'citizen9', name: 'Other', email: 'x@y.z', role: 'citizen' });
  await assert.rejects(lifecycle.perform({ id: c._id, action: 'reopen', user: U(stranger), input: { reason: 'Not my complaint at all' } }), e => e.status === 404, 'ownership failures look like "not found"');
  await run('accept', officer); await run('assign', admin, { officerId: 'off1' });
  await assert.rejects(run('start_work', officer2), e => e.status === 403, 'another officer');
  await assert.rejects(run('assign', officer, { officerId: 'off2' }), e => e.status === 403, 'officers cannot assign to someone else');
  await run('start_work', admin); assert.equal(status(), 'In Progress'); // admin may act on anything
  await assert.rejects(lifecycle.perform({ id: c._id, action: 'provide_info', user: U(officer), input: { text: 'Hello hello' } }), e => e.status === 403);
});
test('concurrent conflicting updates: exactly one wins, the other gets 409', async () => {
  const [a, b] = await Promise.allSettled([run('accept', officer), run('reject', admin, { reason: 'Rejected at the same moment' })]);
  assert.equal([a, b].filter(x => x.status === 'fulfilled').length, 1); assert.equal([a, b].filter(x => x.status === 'rejected' && x.reason.status === 409).length, 1);
  assert.equal(colls.ComplaintEvent.docs.length, 1);
});
test('idempotency key: a replayed request does not create a second event', async () => {
  await run('accept', officer); await run('assign', admin, { officerId: 'off1' }); await run('start_work', officer);
  await run('progress', officer, { note: 'Marking the area with cones' }, { idempotencyKey: 'abc' });
  await run('progress', officer, { note: 'Marking the area with cones' }, { idempotencyKey: 'abc' });
  assert.equal(types().filter(t => t === 'progress_update').length, 1); assert.equal(outboxFor('progress_update').length, 1);
});
test('crash safety: if the event write fails, the state change is kept and the sweeper delivers it exactly once', async () => {
  colls.ComplaintEvent.failNextCreate = 1;
  await run('accept', officer);                                    // state saved, event write failed
  assert.equal(status(), 'Reviewed'); assert.equal(colls.ComplaintEvent.docs.length, 0); assert.equal(colls.Complaint.docs[0].pendingEvents.length, 1, 'event waits in the embedded outbox');
  assert.ok(colls.Complaint.docs[0].activity.some(a => a.text.includes('Review completed')), 'staff audit trail is written atomically with the state');
  assert.equal(await notify.sweep(), 1); await notify.sweep();
  assert.equal(colls.ComplaintEvent.docs.length, 1); assert.equal(colls.Notification.docs.length, 1); assert.equal(colls.Complaint.docs[0].pendingEvents.length, 0);
});
test('re-processing an event never duplicates the notification or e-mail row', async () => {
  await run('accept', officer); const ev = colls.ComplaintEvent.docs[0];
  await notify.processEvent(ev); await notify.processEvent(ev);
  assert.equal(colls.Notification.docs.length, 1); assert.equal(colls.EmailOutbox.docs.length, 1);
});
test('optional e-mails respect the citizen\'s preference, essential ones do not', async () => {
  citizen.notificationPrefs.emailOptionalUpdates = false; colls.User.docs.find(u => u._id === 'citizen1').notificationPrefs.emailOptionalUpdates = false;
  await run('start_review', officer); await run('reject', officer, { reason: 'Not a municipal responsibility' });
  assert.equal(outboxFor('review_started').length, 0); assert.equal(colls.Notification.docs.length, 2, 'portal notifications are always created'); assert.equal(outboxFor('rejected').length, 1);
  const states = await notify.deliveryStates(colls.ComplaintEvent.docs, colls.User.docs[0]);
  assert.equal(states.get(colls.ComplaintEvent.docs[0]._id).state, 'off_by_preference'); assert.equal(states.get(colls.ComplaintEvent.docs[1]._id).state, 'pending');
});
test('feedback: one rating per citizen, valid range, only after resolution', async () => {
  await assert.rejects(run('feedback', citizen, { rating: 5 }), e => e.status === 409, 'not resolved yet');
  await run('accept', officer); await run('assign', admin, { officerId: 'off1' }); await run('start_work', officer); await run('resolve', officer, { summary: 'Everything has been repaired' });
  await assert.rejects(run('feedback', citizen, { rating: 9 }), e => e.status === 400); await run('feedback', citizen, { rating: 4, comment: 'Quick service' });
  await assert.rejects(run('feedback', citizen, { rating: 5 }), e => e.status === 409); assert.equal(colls.Feedback.docs.length, 1);
});
test('the sweeper alone can finish notifications whose processing crashed after the event was saved', async () => {
  const ev = colls.ComplaintEvent._insert({ complaint: c._id, type: 'review_started', title: 'x', summary: 'y', at: new Date(Date.now() - 60000), dedupeKey: 'k1', nextSteps: [] });
  assert.equal(await notify.sweep(), 1); assert.ok(colls.ComplaintEvent.docs[0].notifiedAt); assert.equal(colls.Notification.docs.length, 1);
});
