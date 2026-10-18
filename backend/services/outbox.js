// Background e-mail sender for the EmailOutbox collection: claim -> send -> mark sent, or schedule a retry with exponential back-off.
const EmailOutbox = require('../models/EmailOutbox'), User = require('../models/User'), Complaint = require('../models/Complaint'), cfg = require('../config'), email = require('./emailService'), { afterFailure } = require('../lib/backoff');
const settings = require('./settings'), emailControl = require('../lib/emailControl'), policy = require('../lib/notificationPolicy');
let running = false, kicked = false;
const stat = { lastRunAt: null, lastError: null, sent: 0, failed: 0 };
const log = (...a) => console.log('[Email]', ...a);
async function claim(now) {
  return EmailOutbox.findOneAndUpdate(
    { $or: [{ status: 'pending', nextAttemptAt: { $lte: now } }, { status: 'sending', lockedUntil: { $lt: now } }] }, // second clause recovers rows left "sending" by a crashed process
    { $set: { status: 'sending', lockedUntil: new Date(now.getTime() + cfg.email.timeoutMs + 20000) }, $inc: { attempts: 1 } }, { sort: { nextAttemptAt: 1 }, new: true });
}
// Decided at SEND time, so a block, a pause, a preference change or a new address made after queueing is always honoured.
async function gate(row) {
  const user = row.user ? await User.findById(row.user).select('email notificationPrefs emailControl') : null;
  if (!user) return { send: false, status: 'cancelled', reason: 'The account no longer exists' };
  if (row.type !== 'otp' && !policy.shouldEmail(row.type, user.notificationPrefs)) return { send: false, status: 'cancelled', reason: 'The citizen switched this kind of update off' };
  const complaint = row.complaint ? await Complaint.findById(row.complaint).select('emailMuted emailMutedReason') : null;
  const d = emailControl.decide({ user, complaint });
  return d.status ? { send: false, status: d.status, reason: d.reason } : { send: true, to: user.email };   // user.email = the CURRENT address
}
async function runOnce(limit = 20) {
  if (running || !email.enabled()) return 0;
  if ((await settings.getEmailControl()).paused) return 0;           // admin pressed "pause all e-mails": rows simply stay queued
  running = true; let n = 0;
  try {
    for (; n < limit; n++) {
      const row = await claim(new Date()); if (!row) break;
      const g = await gate(row);
      if (!g.send) { await EmailOutbox.updateOne({ _id: row._id }, { $set: { status: g.status, statusReason: g.reason, lockedUntil: null, attempts: Math.max(0, row.attempts - 1) } }); continue; }
      if (g.to !== row.to) { await EmailOutbox.updateOne({ _id: row._id }, { $set: { to: g.to } }); row.to = g.to; }
      try {
        const r = await email.send(row);
        await EmailOutbox.updateOne({ _id: row._id }, { $set: { status: 'sent', sentAt: new Date(), messageId: r.messageId, lastError: null, lockedUntil: null } }); stat.sent++;
      } catch (e) {
        const after = afterFailure(row.attempts, cfg.retry), msg = email.sanitizeError(e);
        await EmailOutbox.updateOne({ _id: row._id }, { $set: { status: after.status, nextAttemptAt: after.nextAttemptAt || row.nextAttemptAt, lastError: msg, lockedUntil: null } });
        stat.lastError = msg; if (after.status === 'failed') stat.failed++;
        log(`attempt ${row.attempts}/${cfg.retry.max} failed for ${row.type} (${String(row._id).slice(-6)}): ${msg}${after.status === 'pending' ? '; will retry' : '; giving up'}`);
      }
    }
  } finally { running = false; stat.lastRunAt = new Date().toISOString(); }
  return n;
}
exports.runOnce = runOnce;
exports.kick = () => { if (kicked || !require('./dbState').isUp()) return; kicked = true; setImmediate(() => { kicked = false; runOnce().catch(e => log('worker error:', e.message)); }); };
exports.reviveNotConfigured = async () => email.enabled() ? (await EmailOutbox.updateMany({ status: 'not_configured' }, { $set: { status: 'pending', nextAttemptAt: new Date() } })).modifiedCount : 0;
exports.stats = async () => {
  const rows = await EmailOutbox.aggregate([{ $group: { _id: '$status', n: { $sum: 1 } } }]);
  const oldest = await EmailOutbox.findOne({ status: 'pending' }).sort({ createdAt: 1 }).select('createdAt');
  return { ...Object.fromEntries(rows.map(r => [r._id, r.n])), oldestPendingSeconds: oldest ? Math.round((Date.now() - oldest.createdAt) / 1000) : 0, enabled: email.enabled(), worker: { ...stat } };
};
