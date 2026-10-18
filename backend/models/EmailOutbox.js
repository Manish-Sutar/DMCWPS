const m = require('mongoose');
// Durable email queue (transactional-outbox pattern). A row is created together with the notification and sent by a background worker.
// blocked = stopped by an admin | skipped = placeholder/demo address | cancelled = removed from the queue by an admin (or the citizen switched that update off)
// status: pending -> sending -> sent | pending (retry with back-off) | failed (gave up) | not_configured (SMTP credentials missing)
// "sent" means the mail server ACCEPTED the message; inbox delivery cannot be proven by SMTP.
const s = new m.Schema({
  event: { type: m.Schema.Types.ObjectId, ref: 'ComplaintEvent' }, complaint: { type: m.Schema.Types.ObjectId, ref: 'Complaint' }, user: { type: m.Schema.Types.ObjectId, ref: 'User' },
  to: { type: String, required: true }, subject: String, html: String, text: String, type: String,
  status: { type: String, enum: ['pending', 'sending', 'sent', 'failed', 'not_configured', 'blocked', 'skipped', 'cancelled'], default: 'pending' },
  attempts: { type: Number, default: 0 }, nextAttemptAt: { type: Date, default: Date.now }, lockedUntil: Date,
  lastError: String, statusReason: String, messageId: String, sentAt: Date, dedupeKey: { type: String, required: true },
}, { timestamps: true });
s.index({ dedupeKey: 1 }, { unique: true });
s.index({ status: 1, nextAttemptAt: 1 });
s.index({ event: 1 });
module.exports = m.model('EmailOutbox', s);
