// Phase 2: appeals, duplicates + merge, due dates + two-step escalation, withdraw, after-photo, officer performance, PDFs.
const test = require('node:test'), assert = require('node:assert/strict'), { execFileSync } = require('child_process'), fs = require('fs');
const S = require('./helpers/setup')({ CLOUDINARY_CLOUD_NAME: 'c', CLOUDINARY_API_KEY: 'k', CLOUDINARY_API_SECRET: 's', APPEAL_WINDOW_DAYS: '14' });
const { env, lifecycle } = S, { colls } = env;
const sm = require('../lib/stateMachine'), esc = require('../lib/escalation'), perf = require('../lib/performance'), dup = require('../lib/duplicates'), vis = require('../lib/visibility'), pdf = require('../lib/pdf');
const support = require('../services/support'), settings = require('../services/settings'), jobs = require('../services/jobs'), cfg = require('../config'), notify = require('../services/notify'), socket = require('../services/socket');
const U = u => ({ _id: u._id, name: u.name, role: u.role, senior: u.senior });
let emitted = []; socket.emitToStaff = (e, p) => emitted.push({ to: 'staff', e, p }); socket.emitToUser = (u, e, p) => emitted.push({ to: String(u), e, p });
const cit = (id, over = {}) => env.seedUser({ _id: id, name: 'Citizen ' + id, email: id + '@gmail.com', role: 'citizen', ...over });
const staff = (id, role, over = {}) => env.seedUser({ _id: id, name: id, email: id + '@city.gov.in', role, ...over });
const seed = over => env.seedComplaint({ referenceNo: 'REF-' + over._id, ...over });
const doc = id => colls.Complaint.docs.find(c => c._id === id), evs = (cid, type) => colls.ComplaintEvent.docs.filter(e => e.complaint === cid && (!type || e.type === type));
test.beforeEach(async () => { env.resetAll(); emitted = []; settings.getResolution(true); await settings.setResolution({ requireAfterPhoto: false }, 'a'); });

// ---------------- state machine ----------------
test('state machine: Merged and Withdrawn are closed; withdraw only before work starts; appeal only after closure', () => {
  assert.ok(sm.CLOSED_STATES.includes('Merged') && sm.CLOSED_STATES.includes('Withdrawn'));
  for (const status of sm.STATUSES) assert.equal(sm.evaluate({ action: 'withdraw', status, role: 'citizen' }).ok, ['Pending', 'Under Review', 'Reviewed', 'Assigned', 'Info Requested', 'Reopened'].includes(status), status);
  assert.equal(sm.evaluate({ action: 'withdraw', status: 'Info Requested', role: 'citizen', resumeStatus: 'In Progress' }).ok, false, 'work had already started');
  assert.equal(sm.evaluate({ action: 'withdraw', status: 'Info Requested', role: 'citizen', resumeStatus: 'Under Review' }).ok, true);
  assert.match(sm.evaluate({ action: 'withdraw', status: 'In Progress', role: 'citizen' }).message, /before work has started/);
  assert.equal(sm.evaluate({ action: 'withdraw', status: 'Pending', role: 'officer' }).ok, false, 'only the citizen withdraws');
  assert.equal(sm.evaluate({ action: 'appeal', status: 'Closed', role: 'citizen' }).ok, true); assert.equal(sm.evaluate({ action: 'appeal', status: 'Completed', role: 'citizen' }).ok, false);
  assert.equal(sm.evaluate({ action: 'uphold_appeal', status: 'Closed', role: 'admin' }).ok, true); assert.equal(sm.evaluate({ action: 'uphold_appeal', status: 'Closed', role: 'officer' }).ok, false);
  assert.equal(sm.evaluate({ action: 'merge', status: 'Closed', role: 'admin' }).ok, false); assert.equal(sm.evaluate({ action: 'reopen', status: 'Merged', role: 'admin' }).ok, false);
});

// ---------------- due date + escalation (pure) ----------------
test('due date: expected-by is base + SLA hours, can only move EARLIER, pauses while waiting for the citizen', () => {
  const sla = { Critical: 4, High: 24, Medium: 72, Low: 168 }, base = new Date('2026-10-01T00:00:00Z');
  assert.equal(esc.dueAt(base, 'High', sla).toISOString(), '2026-10-02T00:00:00.000Z');
  const medium = esc.dueAt(base, 'Medium', sla); assert.equal(esc.tighten(medium, base, 'Critical', sla).toISOString(), '2026-10-01T04:00:00.000Z');
  assert.equal(esc.tighten(esc.dueAt(base, 'Critical', sla), base, 'Low', sla).toISOString(), '2026-10-01T04:00:00.000Z', 'a lower level never pushes the date later');
  const now = Date.parse('2026-10-05T00:00:00Z'); assert.equal(esc.isOverdue({ dueAt: medium, status: 'Assigned' }, now), true); assert.equal(esc.isOverdue({ dueAt: medium, status: 'Info Requested' }, now), false); assert.equal(esc.isOverdue({ dueAt: medium, status: 'Closed' }, now), false);
});
test('escalation steps: officer -> senior -> admin; only the senior or an admin can take step 2; nothing beyond admin', () => {
  assert.deepEqual(esc.nextStep({ level: 0, role: 'officer' }), { ok: true, to: 1 }); assert.equal(esc.nextStep({ level: 1, role: 'officer', isCurrentSenior: false }).ok, false);
  assert.deepEqual(esc.nextStep({ level: 1, role: 'officer', isCurrentSenior: true }), { ok: true, to: 2 }); assert.deepEqual(esc.nextStep({ level: 1, role: 'admin' }), { ok: true, to: 2 }); assert.equal(esc.nextStep({ level: 2, role: 'admin' }).ok, false);
  const a = { _id: 'a', department: 'Roads' }, b = { _id: 'b', department: 'Water' }, c = { _id: 'c', department: 'Roads' };
  assert.equal(esc.pickSenior([a, b, c], { dept: 'Roads', loads: { a: 3, c: 1 } })._id, 'c', 'same department, least loaded'); assert.equal(esc.pickSenior([a], { exclude: 'a' }), null);
  assert.equal(esc.pickSenior([b], { dept: 'Roads' })._id, 'b', 'falls back to any senior');
  const now = Date.parse('2026-10-05T00:00:00Z'), over = { status: 'Assigned', dueAt: '2026-10-01T00:00:00Z' };
  assert.equal(esc.sweepDecision(over, now), 'to1'); assert.equal(esc.sweepDecision({ ...over, escalationLevel: 1, escalatedAt: '2026-10-04T20:00:00Z' }, now, 24), null, 'give the senior officer time');
  assert.equal(esc.sweepDecision({ ...over, escalationLevel: 1, escalatedAt: '2026-10-03T00:00:00Z' }, now, 24), 'to2'); assert.equal(esc.sweepDecision({ ...over, escalationLevel: 2 }, now), null);
});
test('officer performance: average resolution time, on-time %, average rating, reopen rate', () => {
  const t = h => new Date(Date.UTC(2026, 9, 1) + h * 36e5);
  const rows = [{ officerId: 'o1', officerName: 'Ravi', createdAt: t(0), resolvedAt: t(10), dueAt: t(24), reopenCount: 0, rating: 5 }, { officerId: 'o1', officerName: 'Ravi', createdAt: t(0), resolvedAt: t(50), dueAt: t(24), reopenCount: 1, rating: 2 }, { officerId: 'o1', officerName: 'Ravi', createdAt: t(0), resolvedAt: t(20), reopenCount: 0, rating: null }, { officerId: 'o2', officerName: 'Meena', createdAt: t(0), resolvedAt: t(4), dueAt: t(8), reopenCount: 0, rating: 4 }];
  const out = perf.summarize(rows), r = out.find(x => x.officerId === 'o1');
  assert.equal(r.resolved, 3); assert.equal(r.avgResolutionHours, 26.7); assert.equal(r.onTimePct, 50, 'only complaints with a due date count'); assert.equal(r.avgRating, 3.5); assert.equal(r.reopenRatePct, 33);
  assert.equal(out[0].officerId, 'o1', 'busiest first'); assert.equal(out.find(x => x.officerId === 'o2').onTimePct, 100); assert.deepEqual(perf.summarize([]), []);
});
test('duplicates: same type, open, within 200 m, closest first, reporter identity never included', () => {
  const mk = (id, over) => ({ _id: id, workType: 'Road Damage', status: 'Pending', latitude: 19.9975, longitude: 73.7898, citizen: 'secret-reporter', referenceNo: 'R' + id, address: 'x', ...over });
  const list = [mk('far', { latitude: 20.01 }), mk('near2', { longitude: 73.7905 }), mk('near1', {}), mk('other', { workType: 'Fallen Tree' }), mk('closed', { status: 'Closed' }), mk('merged', { status: 'Merged' })];
  const r = dup.rank(list, { lat: 19.9975, lng: 73.7898, workType: 'Road Damage', userId: 'me' }); assert.deepEqual(r.map(x => x.id), ['near1', 'near2']); assert.ok(r[0].distanceM <= r[1].distanceM);
  assert.ok(!JSON.stringify(r).includes('secret-reporter')); assert.equal(dup.rank([mk('m', { citizen: 'me' })], { lat: 19.9975, lng: 73.7898, workType: 'Road Damage', userId: 'me' })[0].mine, true);
});

// ---------------- withdraw ----------------
test('withdraw: citizen, reason required, only before work starts; becomes Withdrawn with an event', async () => {
  const c = cit('c1'), cp = seed({ _id: 'w1', citizen: 'c1', status: 'Assigned' });
  await assert.rejects(lifecycle.perform({ id: 'w1', action: 'withdraw', user: U(c), input: { reason: 'short' } }), e => e.status === 400);
  await lifecycle.perform({ id: 'w1', action: 'withdraw', user: U(c), input: { reason: 'The neighbour already fixed it themselves' } });
  assert.equal(doc('w1').status, 'Withdrawn'); assert.equal(evs('w1', 'withdrawn').length, 1); assert.match(evs('w1', 'withdrawn')[0].reason, /neighbour/);
  seed({ _id: 'w2', citizen: 'c1', status: 'In Progress' }); await assert.rejects(lifecycle.perform({ id: 'w2', action: 'withdraw', user: U(c), input: { reason: 'Changed my mind about this' } }), e => e.status === 409 && /before work has started/.test(e.message));
  const other = cit('c2'); seed({ _id: 'w3', citizen: 'c1', status: 'Pending' }); await assert.rejects(lifecycle.perform({ id: 'w3', action: 'withdraw', user: U(other), input: { reason: 'Not my complaint at all' } }), e => e.status === 404, 'someone else cannot withdraw it');
});

// ---------------- supporters + merge ----------------
test('support: one per citizen, not your own, only while open; counted and shown to staff', async () => {
  cit('c1'); cit('c2'); seed({ _id: 'p1', citizen: 'c1', status: 'Pending', workType: 'Road Damage' });
  assert.deepEqual((await support.add(U({ _id: 'c2', role: 'citizen' }), 'p1')).supported, true); assert.equal(doc('p1').supportCount, 1);
  await assert.rejects(support.add({ _id: 'c2' }, 'p1'), e => e.status === 409 && /already support/.test(e.message)); await assert.rejects(support.add({ _id: 'c1' }, 'p1'), e => /own complaint/.test(e.message));
  seed({ _id: 'p2', citizen: 'c1', status: 'Closed' }); await assert.rejects(support.add({ _id: 'c2' }, 'p2'), e => e.status === 409 && /no longer open/.test(e.message)); await assert.rejects(support.add({ _id: 'c2' }, 'nope'), e => e.status === 404);
});
test('merge: duplicate becomes Merged, every supporter moves to the surviving complaint and is notified', async () => {
  const a = cit('c1'), b = cit('c2'), s1 = cit('c3'), s2 = cit('c4'), off = staff('off1', 'officer');
  seed({ _id: 'main', referenceNo: 'DMWPS-MAIN', citizen: 'c1', status: 'Assigned', assignedTo: 'off1' }); seed({ _id: 'dupe', referenceNo: 'DMWPS-DUPE', citizen: 'c2', status: 'Pending' });
  await support.add({ _id: 'c3' }, 'dupe'); await support.add({ _id: 'c4' }, 'dupe');
  await assert.rejects(lifecycle.perform({ id: 'dupe', action: 'merge', user: U(off), input: { targetId: 'dupe' } }), e => e.status === 400); await assert.rejects(lifecycle.perform({ id: 'dupe', action: 'merge', user: U(off), input: { targetId: 'missing' } }), e => e.status === 400 || e.status === 404);
  await lifecycle.perform({ id: 'dupe', action: 'merge', user: U(off), input: { targetId: 'main' } });
  assert.equal(doc('dupe').status, 'Merged'); assert.equal(String(doc('dupe').mergedInto), 'main');
  const sup = colls.Support.docs.filter(x => x.complaint === 'main').map(x => x.user).sort(); assert.deepEqual(sup, ['c2', 'c3', 'c4'], 'reporter of the duplicate + both supporters; the main reporter is not duplicated'); assert.equal(doc('main').supportCount, 3);
  const who = colls.Notification.docs.filter(n => n.type === 'merged').map(n => n.user).sort(); assert.deepEqual(who, ['c2', 'c3', 'c4'], 'all supporters are notified of the merge'); assert.equal(evs('main', 'duplicate_merged').length, 1);
  assert.ok(colls.EmailOutbox.docs.filter(m => m.type === 'merged').length >= 3, 'and e-mailed (queued)'); await support.add({ _id: 'c9' }, 'main').catch(() => {});
  await assert.rejects(lifecycle.perform({ id: 'main', action: 'merge', user: U(off), input: { targetId: 'dupe' } }), e => e.status === 409 && /still open/.test(e.message), 'cannot merge into a merged complaint');
  await lifecycle.perform({ id: 'main', action: 'resolve', user: U(off), input: { summary: 'Pothole filled and levelled today' } }).catch(() => {});
});
test('supporters hear about resolution (and only the milestones that matter, never replies or reasons)', async () => {
  cit('c1'); cit('c3'); const off = staff('off1', 'officer'); seed({ _id: 'main', citizen: 'c1', status: 'In Progress', assignedTo: 'off1' }); await support.add({ _id: 'c3' }, 'main');
  await lifecycle.perform({ id: 'main', action: 'progress', user: U(off), input: { note: 'Material has arrived on site' } }); assert.equal(colls.Notification.docs.filter(n => n.user === 'c3').length, 0, 'progress notes are not sent to supporters');
  await lifecycle.perform({ id: 'main', action: 'resolve', user: U(off), input: { summary: 'Pothole filled and levelled today' } });
  const n = colls.Notification.docs.filter(x => x.user === 'c3'); assert.equal(n.length, 1); assert.match(n[0].title, /you support has been resolved/); assert.ok(!/levelled/.test(JSON.stringify(n)), 'no resolution details from the reporter\'s complaint');
});

// ---------------- appeals ----------------
const closedWithRating = (id, rating, over = {}) => { seed({ _id: id, citizen: 'c1', status: 'Closed', closedAt: new Date(), ...over }); if (rating) colls.Feedback._insert({ complaint: id, citizen: 'c1', rating }); };
test('appeals: a Poor rating (1-2) after closure lets the citizen appeal once; admin upholds or reopens; status is trackable', async () => {
  const c = cit('c1'), adm = staff('adm1', 'admin'); closedWithRating('a1', 2);
  const cc = vis.citizenComplaint(doc('a1'), cfg.policy, Date.now(), { feedback: { rating: 2 } }); assert.ok(cc.actions.includes('appeal'));
  await assert.rejects(lifecycle.perform({ id: 'a1', action: 'appeal', user: U(c), input: { reason: 'short' } }), e => e.status === 400);
  await lifecycle.perform({ id: 'a1', action: 'appeal', user: U(c), input: { reason: 'The pothole is still there after closure' } });
  assert.equal(doc('a1').appealStatus, 'Submitted'); assert.equal(colls.Appeal.docs[0].status, 'Submitted'); assert.equal(evs('a1', 'appeal_submitted').length, 1);
  assert.ok(!vis.citizenComplaint(doc('a1'), cfg.policy, Date.now(), { feedback: { rating: 2 } }).actions.includes('appeal'), 'one appeal only'); assert.equal(vis.citizenComplaint(doc('a1'), cfg.policy).appealStatus, 'Submitted');
  await assert.rejects(lifecycle.perform({ id: 'a1', action: 'appeal', user: U(c), input: { reason: 'Trying to appeal a second time' } }), e => e.status === 409);
  await lifecycle.perform({ id: 'a1', action: 'uphold_appeal', user: U(adm), input: { note: 'Inspection confirms the work was completed' } });
  assert.equal(doc('a1').appealStatus, 'Upheld'); assert.equal(doc('a1').status, 'Closed'); assert.equal(colls.Appeal.docs[0].status, 'Upheld'); assert.match(colls.Appeal.docs[0].decisionNote, /Inspection/); assert.equal(evs('a1', 'appeal_upheld').length, 1);
  assert.ok(colls.Notification.docs.some(n => n.type === 'appeal_upheld' && n.user === 'c1'));
});
test('appeals: admin reopening an appealed complaint marks the appeal Reopened and restarts the clock', async () => {
  const c = cit('c1'), adm = staff('adm1', 'admin'); closedWithRating('a2', 1, { escalationLevel: 2, escalated: true });
  await lifecycle.perform({ id: 'a2', action: 'appeal', user: U(c), input: { reason: 'Nothing was actually repaired here' } });
  await lifecycle.perform({ id: 'a2', action: 'reopen', user: U(adm), input: { reason: 'Appeal accepted: the site was re-inspected' } });
  assert.equal(doc('a2').status, 'Reopened'); assert.equal(doc('a2').appealStatus, 'Reopened'); assert.equal(colls.Appeal.docs[0].status, 'Reopened'); assert.equal(doc('a2').escalationLevel, 0, 'escalation resets'); assert.ok(new Date(doc('a2').dueAt) > new Date(), 'new expected-by date');
});
test('appeals: refused without a Poor rating, for good ratings, outside the window, for other people, and before closure', async () => {
  const c = cit('c1'); cit('c2');
  closedWithRating('n1', null); await assert.rejects(lifecycle.perform({ id: 'n1', action: 'appeal', user: U(c), input: { reason: 'I never rated but want to appeal' } }), e => e.status === 403 && /Poor rating/.test(e.message));
  closedWithRating('n2', 4); await assert.rejects(lifecycle.perform({ id: 'n2', action: 'appeal', user: U(c), input: { reason: 'A good rating cannot be appealed' } }), e => e.status === 403);
  closedWithRating('n3', 1, { closedAt: new Date(Date.now() - 30 * 864e5) }); await assert.rejects(lifecycle.perform({ id: 'n3', action: 'appeal', user: U(c), input: { reason: 'Too late to appeal this now' } }), e => e.status === 403 && /ended/.test(e.message));
  assert.ok(!vis.citizenComplaint(doc('n3'), cfg.policy, Date.now(), { feedback: { rating: 1 } }).actions.includes('appeal'));
  closedWithRating('n4', 1); await assert.rejects(lifecycle.perform({ id: 'n4', action: 'appeal', user: U({ _id: 'c2', role: 'citizen' }), input: { reason: 'This belongs to somebody else' } }), e => e.status === 404);
  seed({ _id: 'n5', citizen: 'c1', status: 'Completed' }); await assert.rejects(lifecycle.perform({ id: 'n5', action: 'appeal', user: U(c), input: { reason: 'Not closed yet so no appeal' } }), e => e.status === 409);
  const adm = staff('adm1', 'admin'); closedWithRating('n6', 1); await assert.rejects(lifecycle.perform({ id: 'n6', action: 'uphold_appeal', user: U(adm), input: { note: 'There is no appeal to decide here' } }), e => e.status === 409 && /no open appeal/.test(e.message));
});

// ---------------- escalation end to end ----------------
test('escalation: overdue -> senior officer (least loaded, alerted, can see it) -> still overdue -> administrator; citizen is told each time', async () => {
  const off = staff('off1', 'officer'), s1 = staff('sen1', 'officer', { senior: true, department: 'Roads' }); staff('adm1', 'admin'); cit('c1');
  colls.Prediction._insert({ _id: 'pr1', priorityLevel: 'High' });
  seed({ _id: 'e1', citizen: 'c1', status: 'Assigned', assignedTo: 'off1', assignedDepartment: 'Roads', prediction: 'pr1', dueAt: new Date(Date.now() - 3600e3), createdAt: new Date(Date.now() - 48 * 3600e3) });
  assert.equal(await jobs.slaSweep(), 1); const c = doc('e1'); assert.equal(c.escalationLevel, 1); assert.equal(String(c.escalatedTo), 'sen1');
  assert.ok(emitted.some(e => e.e === 'escalation:alert' && e.to === 'sen1'), 'senior officer alerted'); assert.equal(colls.StaffAlert.docs.filter(a => a.kind === 'escalated' && a.user === 'sen1').length, 1);
  assert.equal(require('../lib/access').canView(U(s1), c), true); assert.match(evs('e1', 'escalated')[0].title, /senior officer/);
  assert.equal(await jobs.slaSweep(), 0, 'not again straight away: the senior officer gets time');
  doc('e1').escalatedAt = new Date(Date.now() - 25 * 3600e3); assert.equal(await jobs.slaSweep(), 1); assert.equal(doc('e1').escalationLevel, 2); assert.equal(doc('e1').escalatedTo, null);
  assert.ok(colls.StaffAlert.docs.some(a => a.audience === 'admin' && a.kind === 'escalated'), 'admin alert'); assert.match(evs('e1', 'escalated')[1].title, /administrator/); assert.equal(await jobs.slaSweep(), 0, 'nothing beyond the administrator');
  assert.equal(colls.Notification.docs.filter(n => n.type === 'escalated' && n.user === 'c1').length, 2);
});
test('escalation: manual steps follow the same rules; no senior configured -> straight to the administrator; Info Requested pauses the clock', async () => {
  const off = staff('off1', 'officer'), adm = staff('adm1', 'admin'); cit('c1'); seed({ _id: 'e2', citizen: 'c1', status: 'In Progress', assignedTo: 'off1' });
  await lifecycle.perform({ id: 'e2', action: 'escalate', user: U(off), input: { reason: 'Needs a senior decision on materials' } }); assert.equal(doc('e2').escalationLevel, 2, 'no senior officer exists -> administrator');
  await assert.rejects(lifecycle.perform({ id: 'e2', action: 'escalate', user: U(adm), input: { reason: 'Escalating again for no reason' } }), e => e.status === 409 && /administrator/.test(e.message));
  staff('sen1', 'officer', { senior: true }); seed({ _id: 'e3', citizen: 'c1', status: 'In Progress', assignedTo: 'off1' });
  await lifecycle.perform({ id: 'e3', action: 'escalate', user: U(off), input: { reason: 'Needs a senior decision on materials' } }); assert.equal(doc('e3').escalationLevel, 1);
  await assert.rejects(lifecycle.perform({ id: 'e3', action: 'escalate', user: U(off), input: { reason: 'The officer tries to skip the senior' } }), e => e.status === 403 || e.status === 409);
  await lifecycle.perform({ id: 'e3', action: 'escalate', user: { _id: 'sen1', name: 'sen1', role: 'officer', senior: true }, input: { reason: 'Senior officer escalates to the administrator' } }); assert.equal(doc('e3').escalationLevel, 2);
  seed({ _id: 'e4', citizen: 'c1', status: 'Info Requested', dueAt: new Date(Date.now() - 864e5) }); assert.equal(await jobs.slaSweep(), 0, 'waiting for the citizen is not the team\'s delay');
});

// ---------------- after-photo ----------------
const jpeg = require('./helpers/images').jpeg;
test('after-photo: when the admin requires it, resolving without one is refused (admins too); with one it works', async () => {
  const off = staff('off1', 'officer'), adm = staff('adm1', 'admin'); cit('c1'); seed({ _id: 'r1', citizen: 'c1', status: 'In Progress', assignedTo: 'off1', imageUrl: 'https://res.cloudinary.com/x/before.jpg' });
  await lifecycle.perform({ id: 'r1', action: 'resolve', user: U(off), input: { summary: 'Done without a photo (not required)' } }); assert.equal(doc('r1').status, 'Completed');
  await settings.setResolution({ requireAfterPhoto: true }, 'adm1'); seed({ _id: 'r2', citizen: 'c1', status: 'In Progress', assignedTo: 'off1', imageUrl: 'https://res.cloudinary.com/x/before.jpg' });
  await assert.rejects(lifecycle.perform({ id: 'r2', action: 'resolve', user: U(off), input: { summary: 'Done without a photo attempt' } }), e => e.status === 400 && /after-photo/.test(e.message)); await assert.rejects(lifecycle.perform({ id: 'r2', action: 'resolve', user: U(adm), input: { summary: 'Admin tries without a photo' } }), e => e.status === 400);
  assert.equal(doc('r2').status, 'In Progress'); await lifecycle.perform({ id: 'r2', action: 'resolve', user: U(off), input: { summary: 'Done, after-photo attached' }, file: jpeg() });
  assert.equal(doc('r2').status, 'Completed'); const v = vis.citizenComplaint(doc('r2'), cfg.policy); assert.ok(v.resolution.imageUrl && v.imageUrl, 'before and after are both available for the side-by-side view');
});

// ---------------- PDFs ----------------
test('PDF slip and closure note are valid PDFs with the reference number, dates and expected-by date; non-Latin text is handled safely', () => {
  const c = { referenceNo: 'DMWPS-2026-000042', createdAt: new Date('2026-10-01T05:00:00Z'), workType: 'Road Damage', severity: 'High', address: 'Near temple (पंचवटी रोड)', latitude: 19.99, longitude: 73.78, status: 'Pending', description: 'Deep pothole ' .repeat(150) };
  const slip = pdf.slip({ c, citizenName: 'Asha Patil', clientUrl: 'https://portal.example', tz: 'Asia/Kolkata', expectedBy: new Date('2026-10-04T05:00:00Z') });
  assert.equal(slip.slice(0, 5).toString(), '%PDF-'); assert.match(slip.slice(-8).toString(), /%%EOF/);
  fs.writeFileSync('/tmp/_slip.pdf', slip); fs.writeFileSync('/tmp/_closure.pdf', pdf.closure({ c: { ...c, status: 'Closed', resolution: { summary: 'Filled and levelled.', at: new Date('2026-10-02T05:00:00Z') }, closedAt: new Date('2026-10-03T05:00:00Z') }, citizenName: 'Asha', rating: 2, reopenDays: 14 }));
  try { assert.match(execFileSync('qpdf', ['--check', '/tmp/_slip.pdf']).toString(), /No syntax or stream encoding errors/); const t = execFileSync('pdftotext', ['-layout', '/tmp/_slip.pdf', '-']).toString(); assert.match(t, /DMWPS-2026-000042/); assert.match(t, /Expected by\s+4 Oct 2026/); assert.match(t, /Asha Patil/); assert.match(execFileSync('pdftotext', ['/tmp/_closure.pdf', '-']).toString(), /Filled and levelled/); }
  catch (e) { if (e.code !== 'ENOENT') throw e; }   // qpdf / pdftotext not installed on this machine: the structural checks above still ran
  assert.equal(pdf.latin('सर्व मराठी मजकूर'), '(text in another script - see the portal)'); assert.equal(pdf.latin('Road \u2013 fix'), 'Road - fix'); assert.equal(pdf.latin('a(b)\\c').length, 6); assert.ok(pdf.build({ title: 'x', blocks: [{ p: 'y '.repeat(5000) }] }).length > 1000, 'long text paginates');
});
