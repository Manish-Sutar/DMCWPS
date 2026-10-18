// The notification pipeline. recordEvent() is idempotent (unique dedupeKey) and the database is the source of truth:
//   1. ComplaintEvent  = permanent citizen-visible timeline entry
//   2. Notification    = portal notification (one per event per citizen, enforced by a unique index)
//   3. EmailOutbox     = durable e-mail row, sent by services/outbox.js with retries
//   4. Socket.IO push  = optimisation only; clients always reconcile from the database
// If any step after (1) fails, event.notifiedAt stays empty and the sweeper (services/jobs.js) finishes the work later.
const ComplaintEvent = require('../models/ComplaintEvent'), Notification = require('../models/Notification'), EmailOutbox = require('../models/EmailOutbox');
const Complaint = require('../models/Complaint'), User = require('../models/User'), Support = require('../models/Support');
const emailControl = require('../lib/emailControl');
const cfg = require('../config'), policy = require('../lib/notificationPolicy'), tpl = require('../lib/emailTemplates'), socket = require('./socket'), outbox = require('./outbox');
const isDup = e => e && (e.code === 11000 || /E11000/.test(String(e.message)));
const POLICY_VIEW = () => ({ ...cfg.policy });

async function processEvent(ev) {
  const c = await Complaint.findById(ev.complaint).select('referenceNo workType address createdAt citizen status description emailMuted emailMutedReason');
  const mark = () => ComplaintEvent.updateOne({ _id: ev._id }, { $set: { notifiedAt: new Date() } });
  if (!c) return mark();
  const user = ev.suppressDelivery ? null : await User.findById(c.citizen).select('email name notificationPrefs emailControl');
  if (!user) return mark();
  const r = await Notification.updateOne({ event: ev._id, user: user._id },
    { $setOnInsert: { complaint: c._id, type: ev.type, title: ev.title, body: ev.summary, referenceNo: c.referenceNo } }, { upsert: true });
  if (user.email && policy.shouldEmail(ev.type, user.notificationPrefs)) {
    const content = { type: ev.type, title: ev.title, summary: ev.summary, reason: ev.reason, note: ev.note, nextSteps: ev.nextSteps || [], details: ev.data || {} };
    const mail = tpl.renderComplaintEmail({ content, complaint: c, complaintId: c._id, from: ev.fromStatus, to: ev.toStatus, at: ev.at, clientUrl: cfg.clientUrl, supportText: cfg.supportText, appName: cfg.appName, timezone: cfg.timezone });
    const gate = emailControl.decide({ user, complaint: c });   // the address is read from the citizen's CURRENT account, never copied from anywhere else
    await EmailOutbox.updateOne({ dedupeKey: `email:${ev._id}` }, { $setOnInsert: { event: ev._id, complaint: c._id, user: user._id, to: user.email, type: ev.type, subject: mail.subject, html: mail.html, text: mail.text,
      status: gate.status || (cfg.email.enabled ? 'pending' : 'not_configured'), statusReason: gate.reason || undefined, attempts: 0, nextAttemptAt: new Date() } }, { upsert: true });
    if (!gate.status) outbox.kick();
  }
  await notifySupporters(ev, c).catch(e => console.error('[Notify] supporters step failed:', e.message));
  await mark();
  if (r.upsertedCount > 0) { // push only the first time, so reprocessing never produces a duplicate pop-up
    socket.emitToUser(user._id, 'notification:new', { id: String(r.upsertedId), eventId: String(ev._id), complaintId: String(c._id), referenceNo: c.referenceNo, type: ev.type, title: ev.title, body: ev.summary, at: ev.at });
    socket.emitToUser(user._id, 'complaint:update', { complaintId: String(c._id), status: ev.toStatus || c.status, eventId: String(ev._id), at: ev.at });
  }
}
// People who added support (or whose duplicate was merged in) hear about the milestones that matter: resolved / closed / rejected / withdrawn / merged.
async function notifySupporters(ev, c) {
  if (ev.suppressDelivery || !policy.SUPPORTER_EVENTS.includes(ev.type)) return;
  const sup = await Support.find({ complaint: c._id }).limit(500); if (!sup.length) return;
  const content = policy.describeForSupporter(ev.type, { reason: ev.reason, mergedInto: ev.data && ev.data.mergedInto });
  for (const s of sup) {
    if (String(s.user) === String(c.citizen)) continue;
    const user = await User.findById(s.user).select('email name notificationPrefs emailControl'); if (!user) continue;
    const r = await Notification.updateOne({ event: ev._id, user: user._id }, { $setOnInsert: { complaint: c._id, type: ev.type, title: content.title, body: content.summary, referenceNo: c.referenceNo } }, { upsert: true });
    if (user.email && policy.shouldEmail(ev.type, user.notificationPrefs)) {
      const mail = tpl.renderComplaintEmail({ content, complaint: c, complaintId: c._id, from: ev.fromStatus, to: ev.toStatus, at: ev.at, clientUrl: cfg.clientUrl, supportText: cfg.supportText, appName: cfg.appName, timezone: cfg.timezone });
      const gate = emailControl.decide({ user, complaint: c });   // current account address, same gates as for the reporter
      await EmailOutbox.updateOne({ dedupeKey: `email:${ev._id}:${user._id}` }, { $setOnInsert: { event: ev._id, complaint: c._id, user: user._id, to: user.email, type: ev.type, subject: mail.subject, html: mail.html, text: mail.text, status: gate.status || (cfg.email.enabled ? 'pending' : 'not_configured'), statusReason: gate.reason || undefined, attempts: 0, nextAttemptAt: new Date() } }, { upsert: true });
      if (!gate.status) outbox.kick();
    }
    if (r.upsertedCount > 0) socket.emitToUser(user._id, 'notification:new', { id: String(r.upsertedId), eventId: String(ev._id), complaintId: String(c._id), referenceNo: c.referenceNo, type: ev.type, title: content.title, body: content.summary, at: ev.at });
  }
}
/* recordEvent({ complaint, type, fromStatus, toStatus, ctx, actorRole, actorId, at, dedupeKey, suppressDelivery }) */
async function recordEvent(o) {
  const c = o.complaint, at = o.at || new Date();
  const content = policy.describe(o.type, { ...(o.ctx || {}), complaint: c, from: o.fromStatus, to: o.toStatus, policy: POLICY_VIEW(), at });
  const doc = { complaint: c._id, type: o.type, fromStatus: o.fromStatus, toStatus: o.toStatus, title: content.title, summary: content.summary, reason: content.reason, note: content.note,
    nextSteps: content.nextSteps, data: content.details, actorRole: o.actorRole, actorId: o.actorId, at, dedupeKey: o.dedupeKey, suppressDelivery: !!o.suppressDelivery };
  let ev, created = true;
  try { ev = await ComplaintEvent.create(doc); } catch (e) { if (!isDup(e)) throw e; ev = await ComplaintEvent.findOne({ dedupeKey: o.dedupeKey }); created = false; }
  if (!ev.notifiedAt) { try { await processEvent(ev); } catch (e) { console.error('[Notify] delivery step failed, the sweeper will retry:', e.message); } }
  return { event: ev, created };
}
// Turn the events stored atomically on the complaint into timeline entries, then remove them from the embedded outbox.
async function flushPending(complaintId) {
  const c = await Complaint.findById(complaintId).select('+pendingEvents referenceNo workType address createdAt description status citizen');
  if (!c) return 0;
  let n = 0;
  for (const pe of c.pendingEvents || []) {
    await recordEvent({ complaint: c, type: pe.type, fromStatus: pe.fromStatus, toStatus: pe.toStatus, ctx: pe.ctx, actorRole: pe.actorRole, actorId: pe.actorId, at: new Date(pe.at), dedupeKey: pe.dedupeKey, suppressDelivery: pe.suppressDelivery });
    await Complaint.updateOne({ _id: c._id }, { $pull: { pendingEvents: { dedupeKey: pe.dedupeKey } } }); n++;
  }
  return n;
}
// Called by the sweeper: finish anything a crash or a database hiccup left half-done.
async function sweep(limit = 50) {
  let fixed = 0; const cutoff = new Date(Date.now() - 20000);
  for (const c of await Complaint.find({ 'pendingEvents.0': { $exists: true } }).select('_id').limit(limit)) fixed += await flushPending(c._id).catch(e => { console.error('[Notify] flush failed:', e.message); return 0; });
  for (const ev of await ComplaintEvent.find({ notifiedAt: { $exists: false }, at: { $lt: cutoff } }).limit(limit)) { await processEvent(ev).then(() => fixed++).catch(e => console.error('[Notify] reprocess failed:', e.message)); }
  return fixed;
}
// What should the citizen see as "e-mail status" for each event?  never claims more than is known.
async function deliveryStates(events, user) {
  const rows = await EmailOutbox.find({ event: { $in: events.map(e => e._id) }, ...(user && user._id ? { user: user._id } : {}) }).select('event status attempts sentAt');
  const by = new Map(rows.map(r => [String(r.event), r]));
  const RAW = ['sent', 'failed', 'not_configured', 'blocked', 'skipped', 'cancelled'];
  return new Map(events.map(e => {
    const r = by.get(String(e._id)); let state;
    if (r) state = RAW.includes(r.status) ? r.status : 'pending';
    else if (policy.emailMode(e.type) === 'none' || e.suppressDelivery) state = 'portal_only';
    else if (!policy.shouldEmail(e.type, user && user.notificationPrefs)) state = 'off_by_preference';
    else state = e.notifiedAt ? 'portal_only' : 'pending';
    return [String(e._id), { state, sentAt: r && r.sentAt }];
  }));
}
module.exports = { recordEvent, processEvent, flushPending, sweep, deliveryStates, isDup };
