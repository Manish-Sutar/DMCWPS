// Pure rules for "should this citizen get this e-mail, and at which address?" (no database access).
// Placeholder / demo addresses can never receive real mail: they bounce and only create failed rows.
const PLACEHOLDER_DOMAINS = ['dmwps.gov', 'example.com', 'example.org', 'example.net', 'test.com', 'localhost'];
const PLACEHOLDER_TLDS = ['invalid', 'test', 'example', 'local', 'localhost'];
exports.isPlaceholder = email => {
  const m = String(email || '').trim().toLowerCase().match(/^[^@\s]+@([^@\s]+)$/); if (!m) return true;
  const d = m[1]; return PLACEHOLDER_DOMAINS.some(x => d === x || d.endsWith('.' + x)) || PLACEHOLDER_TLDS.includes(d.split('.').pop());
};
/* decide({ user, complaint }) -> { status: null | 'skipped' | 'blocked', reason }
   null = the e-mail may be queued. Anything else = keep a row for the admin to see, but never send it. */
exports.decide = ({ user, complaint } = {}) => {
  if (!user || !user.email) return { status: 'skipped', reason: 'The citizen has no e-mail address' };
  if (exports.isPlaceholder(user.email)) return { status: 'skipped', reason: 'Demo or placeholder address: nothing is sent to it' };
  if (user.emailControl && user.emailControl.blocked) return { status: 'blocked', reason: 'E-mails to this citizen were stopped by an administrator' + (user.emailControl.reason ? ': ' + user.emailControl.reason : '') };
  if (complaint && complaint.emailMuted) return { status: 'blocked', reason: 'E-mails for this complaint were stopped by an administrator' + (complaint.emailMutedReason ? ': ' + complaint.emailMutedReason : '') };
  return { status: null, reason: '' };
};
