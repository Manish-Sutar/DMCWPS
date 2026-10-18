// What a CITIZEN may see. Whitelist-only: nothing is copied unless it is named here, so new internal fields can never leak by accident.
const sm = require('./stateMachine'), esc = require('./escalation');
const plain = d => (d && typeof d.toObject === 'function' ? d.toObject() : d);
const idOf = v => (v == null ? null : String(v._id || v));
// Can the citizen reopen right now? (window and appeal policy are enforced again on the server in the lifecycle service)
exports.reopenAllowed = (c, policy = {}, now = Date.now()) => {
  const days = policy.reopenWindowDays, base = (c.resolution && c.resolution.at) || c.closedAt || c.statusChangedAt || c.updatedAt;
  if (c.status === 'Rejected') return !!policy.appealsEnabled;
  if (!['Completed', 'Closed'].includes(c.status)) return false;
  return days > 0 && !!base && now - new Date(base).getTime() <= days * 86400000;
};
// An appeal needs: closed complaint, a Poor rating (1-2 stars) from this citizen, no earlier appeal, and the appeal window still open.
exports.appealAllowed = (c, fb, policy = {}, now = Date.now()) => c.status === 'Closed' && !c.appealStatus && !!fb && fb.rating <= 2 && (!c.closedAt || now - new Date(c.closedAt).getTime() <= (policy.appealWindowDays || 14) * 864e5);
exports.citizenActions = (c, policy = {}, now = Date.now(), extra = {}) => {
  const acts = sm.availableActions({ status: c.status, role: 'citizen', appealsEnabled: !!policy.appealsEnabled, resumeStatus: c.resumeStatus }).filter(a => (a !== 'reopen' || exports.reopenAllowed(c, policy, now)) && (a !== 'appeal' || exports.appealAllowed(c, extra.feedback, policy, now)));
  return acts.filter(a => ['provide_info', 'reopen', 'feedback', 'withdraw', 'appeal'].includes(a));
};
exports.citizenComplaint = (doc, policy = {}, now = Date.now(), extra = {}) => {
  const c = plain(doc), a = c.assignedTo && typeof c.assignedTo === 'object' ? c.assignedTo : null;
  return {
    id: String(c._id), referenceNo: c.referenceNo || null, workType: c.workType, description: c.description || '', address: c.address || '', latitude: c.latitude, longitude: c.longitude,
    severity: c.severity, status: c.status, createdAt: c.createdAt, updatedAt: c.updatedAt, statusChangedAt: c.statusChangedAt || c.updatedAt, imageUrl: c.imageUrl || null,
    priorityLevel: c.prediction && c.prediction.priorityLevel ? c.prediction.priorityLevel : null, escalated: !!c.escalated,
    assignment: c.assignedDepartment || c.assignedAt || a ? { department: c.assignedDepartment || (a && a.department) || null, assignedAt: c.assignedAt || null,
      officerName: policy.showOfficerName === false ? null : (a && a.name) || null, acknowledged: !!c.acknowledgedAt } : null,
    resolution: c.resolution && c.resolution.summary ? { summary: c.resolution.summary, imageUrl: c.resolution.imageUrl || null, at: c.resolution.at } : null,
    expectedBy: c.dueAt && !sm.CLOSED_STATES.includes(c.status) ? c.dueAt : null, overdue: esc.isOverdue(c, now), escalationLevel: esc.levelOf(c),
    appealStatus: c.appealStatus || null, supportCount: c.supportCount || 0, merged: !!c.mergedInto,
    actions: exports.citizenActions(c, policy, now, extra),
  };
};
const HIDDEN_FROM_CITIZEN = ['blocked', 'skipped', 'cancelled'];   // internal e-mail decisions are shown to staff only
exports.citizenEvent = (e, delivery, staff = false) => {
  const ev = plain(e), d = ev.data || {};
  return { id: String(ev._id), type: ev.type, title: ev.title, summary: ev.summary, reason: ev.reason || null, note: ev.note || null, nextSteps: ev.nextSteps || [], fromStatus: ev.fromStatus || null, toStatus: ev.toStatus || null, at: ev.at,
    assignment: d.assignment ? { department: d.assignment.department || null, officerName: d.assignment.officer || null, assignedAt: d.assignment.assignedAt || null } : null,
    resolution: d.resolution ? { summary: d.resolution.summary, imageUrl: d.resolution.imageUrl || null } : null,
    reply: d.reply ? { authorName: d.reply.authorName || null, text: d.reply.text || '', images: (d.reply.images || []).slice(0, 3) } : null,
    email: delivery ? (!staff && HIDDEN_FROM_CITIZEN.includes(delivery.state) ? 'portal_only' : delivery.state) : 'portal_only', emailSentAt: delivery && delivery.sentAt ? delivery.sentAt : null };
};
exports.idOf = idOf;
