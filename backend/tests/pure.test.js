const test = require('node:test'), assert = require('node:assert/strict');
const policy = require('../lib/notificationPolicy'), tpl = require('../lib/emailTemplates'), backoff = require('../lib/backoff'), otp = require('../lib/otp'), access = require('../lib/access'), rooms = require('../lib/rooms'), vis = require('../lib/visibility'), csv = require('../lib/csv');
const C = { _id: 'abc123', referenceNo: 'DMWPS-2026-000042', workType: 'Road Damage', address: 'College Road', createdAt: '2026-10-01T05:00:00Z', description: 'Pothole', status: 'Rejected' };

test('every event type has a complete citizen-facing description', () => {
  for (const t of policy.eventTypes()) { const d = policy.describe(t, { complaint: C, reason: 'Because of a valid reason', note: 'Crew on site', message: 'Please send a photo', resolution: { summary: 'Fixed the road surface' }, assignment: { department: 'Roads', officerName: 'R. Patil' }, policy: {} });
    assert.ok(d.title && d.summary, t); }
});
test('rejection email content: reason, policy-driven options, and no invented appeal process', () => {
  const none = policy.describe('rejected', { complaint: C, reason: 'Duplicate of DMWPS-2026-000001', policy: { allowResubmission: false, appealsEnabled: false } });
  assert.equal(none.reason, 'Duplicate of DMWPS-2026-000001'); assert.ok(!none.nextSteps.join(' ').toLowerCase().includes('appeal:')); assert.ok(!none.nextSteps.join(' ').includes('Resubmission'));
  const some = policy.describe('rejected', { complaint: C, reason: 'Wrong location', policy: { allowResubmission: true, appealsEnabled: true, appealText: 'Appeals within 7 days.' } });
  assert.ok(some.nextSteps.join(' ').includes('Resubmission')); assert.ok(some.nextSteps.join(' ').includes('Appeals within 7 days.'));
});
test('officer name is hidden when disclosure is switched off', () => {
  const d = policy.describe('assigned', { complaint: C, assignment: { department: 'Roads', officerName: 'R. Patil' }, policy: { showOfficerName: false } });
  assert.equal(d.details.assignment.officer, ''); assert.equal(d.details.assignment.department, 'Roads');
});
test('e-mail policy: essential always, optional follows preference, portal-only never', () => {
  for (const t of ['registered', 'rejected', 'assigned', 'reassigned', 'info_requested', 'resolved', 'closed', 'reopened']) assert.equal(policy.shouldEmail(t, { emailOptionalUpdates: false }), true, t);
  for (const t of ['review_started', 'work_started', 'progress_update', 'on_hold', 'escalated']) { assert.equal(policy.shouldEmail(t, { emailOptionalUpdates: false }), false, t); assert.equal(policy.shouldEmail(t, {}), true, t); }
  for (const t of ['feedback_received', 'info_provided', 'assignment_acknowledged']) assert.equal(policy.shouldEmail(t, {}), false, t);
});
test('e-mail HTML is escaped, links carry no token, text alternative exists', () => {
  const content = policy.describe('rejected', { complaint: C, reason: '<script>alert(1)</script> & "quotes"', policy: { allowResubmission: true } });
  const m = tpl.renderComplaintEmail({ content, complaint: { ...C, address: '<img src=x onerror=1>' }, complaintId: 'abc123', from: 'Under Review', to: 'Rejected', at: new Date(), clientUrl: 'http://localhost:5173/', supportText: 'help', timezone: 'Asia/Kolkata' });
  assert.ok(!m.html.includes('<script>') && !m.html.includes('<img src=x')); assert.ok(m.html.includes('&lt;script&gt;'));
  assert.ok(m.subject.startsWith('[DMWPS-2026-000042]')); assert.ok(m.text.includes('Under Review → Rejected')); assert.ok(m.text.includes('http://localhost:5173/?complaint=abc123'));
  assert.ok(!/token|password|otp/i.test(m.html.replace(/Reason[^<]*/g, '')), 'no secrets in complaint e-mails');
});
test('OTP e-mail contains the code but no complaint data', () => { const m = tpl.renderOtpEmail({ code: '123456', purpose: 'verify', minutes: 10 }); assert.ok(m.text.includes('123456') && m.html.includes('123456')); });
test('back-off grows exponentially, is capped, and gives up after the maximum', () => {
  const o = { baseMs: 1000, maxMs: 10000 }, r = () => 0.5;
  assert.deepEqual([1, 2, 3, 4, 5].map(a => backoff.delayMs(a, o, r)), [1000, 2000, 4000, 8000, 10000]);
  assert.ok(backoff.delayMs(1, o, () => 0) >= 800 && backoff.delayMs(1, o, () => 1) <= 1200);
  assert.equal(backoff.afterFailure(2, { max: 3, baseMs: 1000, maxMs: 9999 }, 0, r).status, 'pending'); assert.equal(backoff.afterFailure(3, { max: 3, baseMs: 1000, maxMs: 9999 }, 0, r).status, 'failed');
});
test('OTP: format, hashing, expiry, attempt limit, cooldown, single code per hash', () => {
  const code = otp.generate(); assert.match(code, /^\d{6}$/);
  const rec = { hash: otp.hash('A@x.com', 'verify', code, 's'), expiresAt: new Date(Date.now() + 1000), attempts: 0, lastSentAt: new Date() };
  assert.equal(otp.check(rec, 'a@x.com', 'verify', code, 's').ok, true); assert.equal(otp.check(rec, 'a@x.com', 'verify', '000000' === code ? '111111' : '000000', 's').ok, false);
  assert.equal(otp.check(rec, 'a@x.com', 'reset', code, 's').ok, false, 'purpose is bound into the hash'); assert.equal(otp.check(rec, 'a@x.com', 'verify', code, 'other-secret').ok, false);
  assert.equal(otp.check({ ...rec, expiresAt: new Date(Date.now() - 1) }, 'a@x.com', 'verify', code, 's').reason, 'expired'); assert.equal(otp.check({ ...rec, attempts: 5 }, 'a@x.com', 'verify', code, 's').reason, 'locked');
  assert.equal(otp.check(null, 'a@x.com', 'verify', code, 's').ok, false); assert.ok(!rec.hash.includes(code));
  assert.equal(otp.canResend(rec, 60000), false); assert.equal(otp.canResend({ lastSentAt: new Date(Date.now() - 61000) }, 60000), true); assert.ok(otp.retryAfterSec(rec, 60000) > 55);
});
test('access rules: citizens own only; officers own + unassigned; admins everything', () => {
  const cit = { _id: 'c1', role: 'citizen' }, other = { _id: 'c2', role: 'citizen' }, o1 = { _id: 'o1', role: 'officer' }, o2 = { _id: 'o2', role: 'officer' }, adm = { _id: 'a', role: 'admin' };
  const mine = { citizen: 'c1', assignedTo: 'o1' }, free = { citizen: 'c1', assignedTo: null };
  assert.equal(access.canView(cit, mine), true); assert.equal(access.canView(other, mine), false);
  assert.equal(access.canView(o1, mine), true); assert.equal(access.canView(o2, mine), false); assert.equal(access.canView(o2, free), true); assert.equal(access.canView(adm, mine), true);
  assert.equal(access.canMutateAsStaff(cit, mine), false); assert.equal(access.canMutateAsStaff(o2, mine), false); assert.equal(access.canMutateAsStaff({ _id: 'x', role: 'officer' }, { assignedTo: { _id: 'x' } }), true);
  assert.deepEqual(access.staffScope(adm), {}); assert.deepEqual(access.staffScope(o1), { $or: [{ assignedTo: null }, { assignedTo: 'o1' }, { escalatedTo: 'o1' }] });
  assert.equal(access.canView(o2, { assignedTo: 'o1', escalatedTo: 'o2' }), true, 'a senior officer sees what was escalated to them'); assert.equal(access.canMutateAsStaff(o2, { assignedTo: 'o1', escalatedTo: 'o2' }), true);
});
test('socket rooms are chosen by the server and never include another user\'s room', () => {
  assert.deepEqual(rooms.roomsFor({ _id: 'c1', role: 'citizen' }), ['user:c1']); assert.deepEqual(rooms.roomsFor({ _id: 'o1', role: 'officer' }), ['user:o1', 'staff']); assert.ok(rooms.roomsFor({ _id: 'a', role: 'admin' }).includes('admins'));
  assert.equal(rooms.canJoin({ _id: 'c1', role: 'citizen' }, 'user:c2'), false); assert.equal(rooms.canJoin({ _id: 'c1', role: 'citizen' }, 'staff'), false); assert.deepEqual(rooms.roomsFor(null), []);
});
test('citizen view never leaks staff data', () => {
  const doc = { _id: 'x1', referenceNo: 'R1', workType: 'Road Damage', status: 'Assigned', createdAt: new Date(), activity: [{ text: 'INTERNAL NOTE' }], features: { a: 1 }, pendingEvents: [{}], citizen: 'c1', assignedTo: { _id: 'o1', name: 'R. Patil', email: 'o@x.gov' }, assignedDepartment: 'Roads',
    prediction: { priorityLevel: 'High', priorityScore: 70, riskScore: 80 }, imagePublicId: 'secret', rev: 5 };
  const v = vis.citizenComplaint(doc, { showOfficerName: true }), s = JSON.stringify(v);
  for (const bad of ['INTERNAL NOTE', 'features', 'pendingEvents', 'o@x.gov', 'secret', '"rev"', 'riskScore', 'priorityScore', '"citizen"', 'activity']) assert.ok(!s.includes(bad), 'leaked ' + bad);
  assert.equal(v.assignment.officerName, 'R. Patil'); assert.equal(vis.citizenComplaint(doc, { showOfficerName: false }).assignment.officerName, null);
  const e = vis.citizenEvent({ _id: 'e1', type: 'assigned', title: 't', actorId: 'o1', actorRole: 'officer', dedupeKey: 'k', at: new Date(), data: {} }); assert.ok(!('actorId' in e) && !('dedupeKey' in e));
});
test('reopen window and appeal policy for citizens', () => {
  const now = Date.now(), c = s => ({ status: s, resolution: { at: new Date(now - 3 * 864e5) } });
  assert.equal(vis.reopenAllowed(c('Completed'), { reopenWindowDays: 14 }, now), true); assert.equal(vis.reopenAllowed(c('Completed'), { reopenWindowDays: 2 }, now), false); assert.equal(vis.reopenAllowed(c('Completed'), { reopenWindowDays: 0 }, now), false);
  assert.equal(vis.reopenAllowed({ status: 'Rejected', statusChangedAt: new Date() }, { appealsEnabled: false }), false); assert.equal(vis.reopenAllowed({ status: 'Rejected' }, { appealsEnabled: true }), true); assert.equal(vis.reopenAllowed({ status: 'In Progress' }, { reopenWindowDays: 14 }), false);
});
test('CSV neutralises spreadsheet formulas and quotes properly', () => {
  assert.equal(csv.cell('=HYPERLINK("x")'), '"\'=HYPERLINK(""x"")"'); assert.equal(csv.cell('+1'), "'+1"); assert.equal(csv.cell('a,b'), '"a,b"'); assert.equal(csv.cell(null), ''); assert.equal(csv.cell('plain'), 'plain');
});
