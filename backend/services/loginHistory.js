// Records sign-in attempts. Never blocks or breaks a login: a failed write is only logged.
const LoginEvent = require('../models/LoginEvent');
exports.record = async (req, { user, email, success, stage = 'password', reason }) => {
  try { await LoginEvent.create({ user: user && user._id, email: String(email || (user && user.email) || '').slice(0, 254), role: user && user.role, success: !!success, stage, reason, ip: String(req.ip || '').slice(0, 64), userAgent: String((req.get && req.get('user-agent')) || '').slice(0, 200), at: new Date() }); }
  catch (e) { console.error('[LoginHistory] could not record:', e.message); }
};
exports.view = e => ({ id: e._id, email: e.email, role: e.role, success: e.success, stage: e.stage, reason: e.reason, ip: e.ip, userAgent: e.userAgent, at: e.at });
