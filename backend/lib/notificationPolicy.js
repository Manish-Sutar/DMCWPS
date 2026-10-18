// What the citizen is told for each complaint event, and through which channel.
//   email: 'essential' = always sent | 'optional' = sent unless the citizen switched optional updates off | 'none' = portal only
// Everything produced here is CITIZEN-VISIBLE. Internal staff notes never pass through this module.
const EVENTS = {
  registered:              { email: 'essential', title: 'Complaint registered' },
  review_started:          { email: 'optional',  title: 'Your complaint is under review' },
  review_completed:        { email: 'optional',  title: 'Review completed: complaint accepted' },
  rejected:                { email: 'essential', title: 'Complaint rejected' },
  assigned:                { email: 'essential', title: 'Complaint assigned' },
  reassigned:              { email: 'essential', title: 'Complaint reassigned' },
  assignment_acknowledged: { email: 'none',      title: 'Assignment acknowledged by the officer' },
  work_started:            { email: 'optional',  title: 'Work has started' },
  progress_update:         { email: 'optional',  title: 'Progress update' },
  on_hold:                 { email: 'optional',  title: 'Work is on hold' },
  resumed:                 { email: 'optional',  title: 'Work has resumed' },
  info_requested:          { email: 'essential', title: 'More information needed' },
  info_provided:           { email: 'none',      title: 'Additional information received' },
  escalated:               { email: 'optional',  title: 'Complaint escalated' },
  resolved:                { email: 'essential', title: 'Complaint resolved' },
  closed:                  { email: 'essential', title: 'Complaint closed' },
  reopened:                { email: 'essential', title: 'Complaint reopened' },
  feedback_received:       { email: 'none',      title: 'Feedback received' },
  withdrawn:               { email: 'optional',  title: 'Complaint withdrawn' },
  merged:                  { email: 'essential', title: 'Your report was merged with an existing complaint' },
  duplicate_merged:        { email: 'none',      title: 'Another report was merged into this complaint' },
  appeal_submitted:        { email: 'optional',  title: 'Appeal received' },
  appeal_upheld:           { email: 'essential', title: 'Appeal decision: closure upheld' },
};
// What people who SUPPORT a complaint (they added support instead of filing a duplicate) are told. Only these events reach them.
const SUPPORTER = {
  resolved: ['A complaint you support has been resolved', 'The complaint you added your support to has been marked as resolved.'],
  closed:   ['A complaint you support has been closed', 'The complaint you added your support to has been closed. Thank you for helping.'],
  rejected: ['A complaint you support was not taken forward', 'The complaint you added your support to could not be taken forward.'],
  withdrawn: ['A complaint you support was withdrawn', 'The person who reported the complaint you support has withdrawn it.'],
  merged:   ['The report you supported was merged', 'The report you supported was a duplicate and has been merged into another complaint, which is being handled. You will receive updates about that complaint.'],
};
exports.SUPPORTER_EVENTS = Object.keys(SUPPORTER);
exports.describeForSupporter = (type, ctx = {}) => { const x = SUPPORTER[type]; if (!x) return null; const m = ctx.mergedInto && ctx.mergedInto.referenceNo;
  return { type, title: x[0], summary: x[1] + (type === 'merged' && m ? ` (now ${m})` : ''), nextSteps: [], reason: type === 'rejected' ? String(ctx.reason || '').slice(0, 300) : '', note: '', details: {} }; };
exports.EVENTS = EVENTS;
exports.eventTypes = () => Object.keys(EVENTS);
exports.emailMode = type => (EVENTS[type] ? EVENTS[type].email : 'none');
exports.shouldEmail = (type, prefs = {}) => { const m = exports.emailMode(type); return m === 'essential' || (m === 'optional' && prefs.emailOptionalUpdates !== false); };

const clip = (s, n = 300) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
exports.complaintTitle = c => `${c.workType}${c.address ? ' - ' + clip(c.address, 60) : ''}`;

/* describe(type, ctx) -> { type, title, summary, nextSteps[], reason, note, details:{} }
   ctx: { complaint, from, to, reason, note, message, assignment:{department,officerName,assignedAt}, resolution:{summary,imageUrl}, policy } */
exports.describe = (type, ctx = {}) => {
  const base = EVENTS[type]; if (!base) throw new Error('Unknown event type: ' + type);
  const c = ctx.complaint || {}, pol = ctx.policy || {}, a = ctx.assignment || {};
  const who = a.officerName ? `${a.officerName}${a.department ? ' (' + a.department + ' department)' : ''}` : a.department ? `the ${a.department} department` : 'a municipal officer';
  const o = { type, title: base.title, summary: '', nextSteps: [], reason: '', note: '', details: {} };
  switch (type) {
    case 'registered':
      o.summary = `Your complaint has been registered successfully with reference number ${c.referenceNo}.`;
      o.details.description = clip(c.description, 300);
      o.nextSteps = ['Our team will review your complaint and you will be told about every step.', 'Keep the reference number handy; you can track the complaint any time in the portal.']; break;
    case 'review_started':
      o.summary = 'A municipal officer has started reviewing your complaint.';
      o.nextSteps = ['The review decides whether the complaint is accepted, needs more information, or cannot be taken forward.', 'You will be notified of the outcome.']; break;
    case 'review_completed':
      o.summary = 'The review of your complaint is complete and it has been accepted.';
      o.nextSteps = ['The complaint will now be assigned to the responsible department or officer.']; break;
    case 'rejected':
      o.summary = 'After review, your complaint could not be taken forward.';
      o.reason = clip(ctx.reason, 500);
      o.nextSteps = [];
      if (pol.allowResubmission) o.nextSteps.push('Resubmission: if the reason can be fixed (for example a wrong location or missing details), you may submit a new complaint with the corrected information.');
      if (pol.appealsEnabled) o.nextSteps.push('Appeal: you may reopen this complaint from the portal and explain why you believe the decision should be reconsidered.' + (pol.appealText ? ' ' + clip(pol.appealText, 300) : ''));
      if (!pol.allowResubmission && !pol.appealsEnabled) o.nextSteps.push('No further action is available for this complaint under the current policy. For questions, please contact the municipal help desk.');
      break;
    case 'assigned': case 'reassigned':
      o.summary = type === 'assigned' ? `Your complaint has been assigned to ${who}.` : `Your complaint has been reassigned to ${who}.`;
      o.details.assignment = { department: a.department || '', officer: pol.showOfficerName === false ? '' : (a.officerName || ''), assignedAt: a.assignedAt || ctx.at };
      if (ctx.reason) o.reason = clip(ctx.reason, 300);
      o.nextSteps = ['The assigned officer will acknowledge the assignment and begin work.', 'You will be told when work starts and when it is completed.']; break;
    case 'assignment_acknowledged':
      o.summary = 'The assigned officer has acknowledged your complaint and will start work soon.'; break;
    case 'work_started':
      o.summary = 'Work on your complaint has started.';
      o.nextSteps = ['You will be notified of significant progress and when the work is completed.']; break;
    case 'progress_update':
      o.summary = 'The team handling your complaint has shared a progress update.';
      o.note = clip(ctx.note, 500);
      o.nextSteps = ['You will be told when the work is completed.']; break;
    case 'on_hold':
      o.summary = 'Work on your complaint has been temporarily put on hold.';
      o.reason = clip(ctx.reason, 500);
      o.nextSteps = ['Work will resume as soon as the reason for the hold is resolved. You will be notified.']; break;
    case 'resumed':
      o.summary = 'Work on your complaint has resumed.'; break;
    case 'info_requested':
      o.summary = 'We need some more information from you to continue with your complaint.';
      o.reason = clip(ctx.message, 500);
      o.nextSteps = ['Sign in to the portal, open this complaint and use "Provide information" to reply.', 'Work on the complaint continues once we receive your reply.']; break;
    case 'info_provided':
      o.summary = 'Thank you. Your additional information has been received and passed to the team.';
      if (ctx.reply) o.details.reply = { authorName: clip(ctx.reply.authorName, 80), text: clip(ctx.reply.text, 1000), images: (ctx.reply.images || []).slice(0, 3) };   // the citizen's reply, shown as ONE card in the timeline
      break;
    case 'escalated':
      o.summary = ctx.level === 2 ? 'Your complaint has been escalated to the administrator for priority attention.' : 'Your complaint has been referred to a senior officer for priority attention.';
      o.title = ctx.level === 2 ? 'Complaint escalated to the administrator' : 'Complaint referred to a senior officer';
      o.reason = clip(ctx.reason, 500);
      o.nextSteps = [ctx.level === 2 ? 'The administrator will oversee this complaint. You will be notified of further progress.' : 'A senior officer will look at your complaint. You will be notified of further progress.']; break;
    case 'withdrawn':
      o.summary = 'Your complaint has been withdrawn at your request. No further work will be done on it.'; o.reason = clip(ctx.reason, 500);
      o.nextSteps = ['If the problem is still there you can report it again at any time.']; break;
    case 'merged': {
      const t = ctx.mergedInto || {};
      o.summary = `Your report was a duplicate of an existing complaint${t.referenceNo ? ' (' + t.referenceNo + ')' : ''} and has been merged into it, so the team handles the problem once.`;
      o.details.mergedInto = { referenceNo: t.referenceNo || '' };
      o.nextSteps = ['You are now a supporter of that complaint and will be notified when it is resolved.']; break; }
    case 'duplicate_merged':
      o.summary = 'Another report of the same problem was merged into this complaint. This shows the problem affects several people.'; break;
    case 'appeal_submitted':
      o.summary = 'Your appeal has been received. An administrator will review it and either reopen the complaint or confirm the closure.'; o.reason = clip(ctx.reason, 500);
      o.nextSteps = ['You will be notified of the decision. You can follow the appeal status in the portal.']; break;
    case 'appeal_upheld':
      o.summary = 'After reviewing your appeal, the administrator has confirmed that the complaint stays closed.'; o.reason = clip(ctx.reason, 500);
      o.nextSteps = ['If the problem is still there you can report it again as a new complaint.']; break;
    case 'resolved': {
      const r = ctx.resolution || {};
      o.summary = 'Your complaint has been marked as resolved.';
      o.details.resolution = { summary: clip(r.summary, 1000), imageUrl: r.imageUrl || '' };
      o.nextSteps = ['Please check the result. If the problem is fixed you do not need to do anything; the complaint closes automatically' + (pol.autoCloseDays ? ` after ${pol.autoCloseDays} days` : '') + '.',
        pol.reopenWindowDays ? `If the problem is not fixed, you can reopen the complaint within ${pol.reopenWindowDays} days.` : 'If the problem is not fixed, please contact the help desk.',
        'You can rate the service in the portal.']; break; }
    case 'closed':
      o.summary = 'Your complaint has been closed.';
      o.nextSteps = ['Thank you for helping improve the city.', 'You can still rate the service in the portal.']; break;
    case 'reopened':
      o.summary = 'Your complaint has been reopened.';
      o.reason = clip(ctx.reason, 500);
      o.nextSteps = ['The complaint goes back for review and assignment. You will be notified of the next step.']; break;
    case 'feedback_received':
      o.summary = 'Thank you. Your feedback has been recorded.'; break;
  }
  return o;
};
