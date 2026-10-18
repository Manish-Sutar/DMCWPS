// Keeps queued e-mails pointed at the citizen's CURRENT address (never at an old or demo one).
const EmailOutbox = require('../models/EmailOutbox');
exports.retarget = async (userId, newEmail) => {
  const r = await EmailOutbox.updateMany({ user: userId, status: { $in: ['pending', 'not_configured', 'failed'] } }, { $set: { to: newEmail } });
  try { require('./outbox').kick(); } catch (e) { /* worker not available in this context */ }
  return r.modifiedCount || 0;
};
