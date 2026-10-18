// Pure complaint life-cycle rules (no database). Every status change in the system goes through evaluate().
const STATUSES = ['Pending', 'Under Review', 'Reviewed', 'Assigned', 'In Progress', 'On Hold', 'Info Requested', 'Completed', 'Closed', 'Rejected', 'Reopened', 'Merged', 'Withdrawn'];
const CLOSED_STATES = ['Completed', 'Closed', 'Rejected', 'Merged', 'Withdrawn']; // not part of the active work queue
const OPEN_STATES = STATUSES.filter(s => !CLOSED_STATES.includes(s));
const STAFF = ['officer', 'admin'], ALL_STAFF = ['officer', 'admin', 'system'];
// Administrators are not bound to the officer workflow: adminFrom lists the extra states in which an ADMIN may perform an action.
const ANY = STATUSES.slice(), ANY_BUT_REJECTED = STATUSES.filter(s => s !== 'Rejected');
// Once a complaint is Completed or Closed NOBODY (admin included) can reject it. An admin who truly needs to reject must reopen it first
// (reason required, audit-logged) and then reject. Everything else except "already Rejected" stays open to admins.
const ADMIN_REJECTABLE = STATUSES.filter(s => !['Rejected', 'Completed', 'Closed'].includes(s));
// from: allowed current statuses | to: new status (null = status unchanged) | text: required text field (min length) | citizenVisible: shown to the citizen
const ACTIONS = {
  start_review:  { adminFrom: ['Pending', 'Reopened'], from: ['Pending'], to: 'Under Review', roles: STAFF, event: 'review_started' },
  accept:        { adminFrom: ['Pending', 'Under Review', 'Info Requested', 'Reopened'], from: ['Pending', 'Under Review'], to: 'Reviewed', roles: STAFF, event: 'review_completed' },
  reject:        { adminFrom: ADMIN_REJECTABLE, from: ['Pending', 'Under Review', 'Reviewed'], to: 'Rejected', roles: STAFF, event: 'rejected', text: { field: 'reason', min: 10, max: 500, label: 'rejection reason' } },
  assign:        { adminFrom: OPEN_STATES, from: ['Reviewed', 'Assigned', 'In Progress', 'On Hold', 'Reopened'], to: 'Assigned', roles: STAFF, event: 'assigned' }, // 'reassigned' chosen at run time
  acknowledge:   { from: ['Assigned'], to: null, roles: STAFF, event: 'assignment_acknowledged' },
  start_work:    { adminFrom: ['Assigned', 'Reviewed', 'Reopened'], from: ['Assigned'], to: 'In Progress', roles: STAFF, event: 'work_started' },
  progress:      { adminFrom: OPEN_STATES, from: ['Assigned', 'In Progress', 'On Hold'], to: null, roles: STAFF, event: 'progress_update', text: { field: 'note', min: 5, max: 500, label: 'progress note' } },
  hold:          { adminFrom: ['Under Review', 'Reviewed', 'Assigned', 'In Progress', 'Reopened'], from: ['Assigned', 'In Progress'], to: 'On Hold', roles: STAFF, event: 'on_hold', text: { field: 'reason', min: 10, max: 500, label: 'reason for the hold' } },
  resume:        { adminFrom: ['On Hold', 'Info Requested'], from: ['On Hold'], to: 'RESUME', roles: STAFF, event: 'resumed' },
  request_info:  { adminFrom: ['Pending', 'Under Review', 'Reviewed', 'Assigned', 'In Progress', 'Reopened', 'On Hold'], from: ['Under Review', 'Reviewed', 'Assigned', 'In Progress'], to: 'Info Requested', roles: STAFF, event: 'info_requested', text: { field: 'message', min: 10, max: 500, label: 'information request' } },
  provide_info:  { from: ['Info Requested'], to: 'RESUME', roles: ['citizen'], event: 'info_provided', text: { field: 'text', min: 5, max: 1000, label: 'information' } },
  escalate:      { from: OPEN_STATES, to: null, roles: ALL_STAFF, event: 'escalated', text: { field: 'reason', min: 10, max: 500, label: 'escalation reason' } },
  resolve:       { adminFrom: ['Reviewed', 'Assigned', 'In Progress', 'On Hold', 'Reopened'], from: ['In Progress'], to: 'Completed', roles: STAFF, event: 'resolved', text: { field: 'summary', min: 10, max: 1000, label: 'resolution summary' } },
  close:         { adminFrom: [...OPEN_STATES, 'Completed'], from: ['Completed'], to: 'Closed', roles: ALL_STAFF, event: 'closed' },
  reopen:        { adminFrom: ['Completed', 'Closed', 'Rejected'], from: ['Completed', 'Closed', 'Rejected'], to: 'Reopened', roles: ['citizen', 'officer', 'admin'], event: 'reopened', text: { field: 'reason', min: 10, max: 500, label: 'reason for reopening' } },
  feedback:      { from: ['Completed', 'Closed'], to: null, roles: ['citizen'], event: 'feedback_received' },
  // v3.0: the citizen withdraws a complaint BEFORE work starts (reason required). From "Info Requested" only if work had not started (checked in evaluate()).
  withdraw:      { from: ['Pending', 'Under Review', 'Reviewed', 'Assigned', 'Info Requested', 'Reopened'], to: 'Withdrawn', roles: ['citizen'], event: 'withdrawn', text: { field: 'reason', min: 10, max: 500, label: 'reason for withdrawing' } },
  // Staff merge a duplicate into another open complaint; every supporter of the duplicate is notified and moves to the surviving complaint.
  merge:         { adminFrom: OPEN_STATES, from: OPEN_STATES, to: 'Merged', roles: STAFF, event: 'merged' },
  // Appeal after a Poor rating (1-2 stars) on a closed complaint: the citizen appeals, an admin upholds the closure or reopens (reopen = the normal admin reopen action).
  appeal:        { from: ['Closed'], to: null, roles: ['citizen'], event: 'appeal_submitted', text: { field: 'reason', min: 10, max: 500, label: 'reason for the appeal' } },
  uphold_appeal: { adminFrom: ['Closed'], from: [], to: null, roles: ['admin'], event: 'appeal_upheld', text: { field: 'note', min: 10, max: 500, label: 'decision note' } },
};
const RESUMABLE = ['Under Review', 'Reviewed', 'Assigned', 'In Progress'];
const err = (code, message) => ({ ok: false, code, message });

/* evaluate({ action, status, role, resumeStatus, policy }) -> { ok:true, to, event } | { ok:false, code, message } */
function evaluate({ action, status, role, resumeStatus, policy = {} }) {
  const a = ACTIONS[action];
  if (!a) return err('UNKNOWN_ACTION', 'Unknown action');
  if (!STATUSES.includes(status)) return err('BAD_STATUS', 'Complaint has an unknown status');
  if (!a.roles.includes(role)) return err('FORBIDDEN', 'You are not allowed to do this');
  let allowed = (role === 'admin' && a.adminFrom ? a.adminFrom : a.from).includes(status);
  if (action === 'reopen' && status === 'Rejected') allowed = role === 'admin' || !!policy.appealsEnabled; // citizens: never invent an appeal process; an admin may always reopen
  if (action === 'withdraw' && status === 'Info Requested' && ['In Progress', 'On Hold'].includes(resumeStatus)) allowed = false;   // work had already started
  if (!allowed && action === 'withdraw') return err('BAD_TRANSITION', 'A complaint can only be withdrawn before work has started');
  if (!allowed && action === 'reject' && (status === 'Completed' || status === 'Closed')) return err('BAD_TRANSITION', `A ${status.toLowerCase()} complaint cannot be rejected. Reopen it first (a reason is required and is audit-logged), then reject it.`);
  if (!allowed) return err('BAD_TRANSITION', `This cannot be done while the complaint is "${status}"`);
  let to = a.to;
  if (to === 'RESUME') to = RESUMABLE.includes(resumeStatus) ? resumeStatus : (action === 'provide_info' || status === 'Info Requested' ? 'Under Review' : 'In Progress');
  return { ok: true, to: to === null ? status : to, changesStatus: to !== null && to !== status, event: a.event };
}
// Server-side input validation (the browser checks too, but never trust it).
function validateInput(action, input = {}) {
  const t = ACTIONS[action] && ACTIONS[action].text;
  if (!t) return { ok: true };
  const v = String(input[t.field] == null ? '' : input[t.field]).trim();
  if (v.length < t.min) return err('VALIDATION', `Please enter a ${t.label} (at least ${t.min} characters)`);
  if (v.length > t.max) return err('VALIDATION', `The ${t.label} is too long (maximum ${t.max} characters)`);
  return { ok: true, field: t.field, value: v };
}
// Which actions can this user legitimately try on a complaint in this status? (drives the UI buttons)
function availableActions({ status, role, appealsEnabled = false, resumeStatus }) {
  return Object.keys(ACTIONS).filter(a => evaluate({ action: a, status, role, resumeStatus, policy: { appealsEnabled } }).ok);
}
module.exports = { ADMIN_REJECTABLE, STATUSES, OPEN_STATES, CLOSED_STATES, ACTIONS, evaluate, validateInput, availableActions };
