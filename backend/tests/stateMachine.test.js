const test = require('node:test'), assert = require('node:assert/strict'), sm = require('../lib/stateMachine');
const ev = (action, status, role = 'officer', extra = {}) => sm.evaluate({ action, status, role, ...extra });
test('happy path: Pending -> Under Review -> Reviewed -> Assigned -> In Progress -> Completed -> Closed', () => {
  let s = 'Pending';
  for (const [a, to] of [['start_review', 'Under Review'], ['accept', 'Reviewed'], ['assign', 'Assigned'], ['start_work', 'In Progress'], ['resolve', 'Completed'], ['close', 'Closed']]) {
    const r = ev(a, s); assert.equal(r.ok, true, `${a} from ${s}`); assert.equal(r.to, to); s = r.to;
  }
});
test('every illegal transition is refused', () => {
  assert.equal(ev('resolve', 'Pending').ok, false); assert.equal(ev('start_work', 'Reviewed').ok, false); assert.equal(ev('close', 'In Progress').ok, false);
  assert.equal(ev('accept', 'Rejected').ok, false); assert.equal(ev('assign', 'Closed').ok, false); assert.equal(ev('start_review', 'Assigned').ok, false);
  assert.equal(ev('reject', 'In Progress').ok, false, 'work already started: cannot reject');
});
test('roles: citizens cannot run staff actions and staff cannot run citizen actions', () => {
  for (const a of ['start_review', 'accept', 'reject', 'assign', 'start_work', 'resolve', 'close', 'hold', 'request_info', 'escalate']) assert.equal(ev(a, 'Pending', 'citizen').code || (ev(a, 'Pending', 'citizen').ok ? 'OK' : 'x'), 'FORBIDDEN', a);
  assert.equal(ev('provide_info', 'Info Requested', 'officer').code, 'FORBIDDEN'); assert.equal(ev('feedback', 'Completed', 'admin').code, 'FORBIDDEN');
});
test('rejection needs a meaningful reason (server-side validation)', () => {
  assert.equal(sm.validateInput('reject', {}).ok, false); assert.equal(sm.validateInput('reject', { reason: '   ' }).ok, false);
  assert.equal(sm.validateInput('reject', { reason: 'too short' }).ok, false); assert.equal(sm.validateInput('reject', { reason: 'x'.repeat(501) }).ok, false);
  assert.equal(sm.validateInput('reject', { reason: 'Duplicate of an existing complaint' }).ok, true);
});
test('other actions that must carry a reason or message', () => {
  for (const [a, f] of [['hold', 'reason'], ['request_info', 'message'], ['escalate', 'reason'], ['resolve', 'summary'], ['reopen', 'reason'], ['progress', 'note']]) {
    assert.equal(sm.validateInput(a, {}).ok, false, a); assert.equal(sm.validateInput(a, { [f]: 'A sufficiently long text' }).ok, true, a);
  }
});
test('hold / info request remember where to resume', () => {
  assert.equal(ev('hold', 'In Progress').to, 'On Hold'); assert.equal(ev('resume', 'On Hold', 'officer', { resumeStatus: 'In Progress' }).to, 'In Progress');
  assert.equal(ev('resume', 'On Hold', 'officer', { resumeStatus: 'Assigned' }).to, 'Assigned');
  assert.equal(ev('provide_info', 'Info Requested', 'citizen', { resumeStatus: 'Reviewed' }).to, 'Reviewed');
  assert.equal(ev('provide_info', 'Info Requested', 'citizen', {}).to, 'Under Review');
  assert.equal(ev('provide_info', 'In Progress', 'citizen').ok, false);
});
test('reopening: allowed after resolution; Rejected only when an appeal policy is enabled', () => {
  assert.equal(ev('reopen', 'Completed', 'citizen').to, 'Reopened'); assert.equal(ev('reopen', 'Closed', 'citizen').to, 'Reopened');
  assert.equal(ev('reopen', 'Rejected', 'citizen', { policy: { appealsEnabled: false } }).ok, false);
  assert.equal(ev('reopen', 'Rejected', 'citizen', { policy: { appealsEnabled: true } }).ok, true);
  assert.equal(ev('assign', 'Reopened').ok, true);
});
test('escalation keeps the status; unknown action / status are rejected', () => {
  const r = ev('escalate', 'Assigned'); assert.equal(r.ok, true); assert.equal(r.to, 'Assigned'); assert.equal(r.changesStatus, false);
  assert.equal(ev('nope', 'Pending').code, 'UNKNOWN_ACTION'); assert.equal(ev('accept', 'Weird').code, 'BAD_STATUS');
});
test('availableActions drives the UI', () => {
  assert.deepEqual(sm.availableActions({ status: 'Pending', role: 'officer' }).sort(), ['accept', 'escalate', 'merge', 'reject', 'start_review'].sort());
  assert.ok(sm.availableActions({ status: 'Info Requested', role: 'citizen' }).includes('provide_info'));
  assert.deepEqual(sm.availableActions({ status: 'Closed', role: 'officer' }).sort(), ['reopen']);
});
