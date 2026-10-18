const User = require('../models/User'), tokens = require('../services/tokens'), dbState = require('../services/dbState');
exports.protect = async (req, res, next) => {
  try {
    const t = (req.headers.authorization || '').replace(/^Bearer\s+/i, ''); // tokens are accepted ONLY in the Authorization header, never in URLs
    const { id } = tokens.verifyAccess(t);
    // Database down: say so (503) instead of hanging for 10 s and then signing everyone out with a misleading 401.
    if (!dbState.isUp()) return res.status(503).json({ message: 'The database is temporarily unreachable. Please try again in a moment.', code: 'DB_DOWN' });
    req.user = await User.findById(id).select('-password');
    if (!req.user) throw new Error('no user');
    if (req.user.status !== 'active') return res.status(403).json({ message: 'This account is not active. Please contact the municipal office.', code: 'ACCOUNT_INACTIVE' }); // checked on EVERY request, so suspension is immediate
    next();
  } catch (e) {
    const expired = e && e.name === 'TokenExpiredError';
    res.status(401).json({ message: expired ? 'Session expired. Please sign in again.' : 'Not authenticated', code: expired ? 'TOKEN_EXPIRED' : 'UNAUTHENTICATED' });
  }
};
exports.role = (...roles) => (req, res, next) => (roles.includes(req.user.role) ? next() : res.status(403).json({ message: 'Forbidden' }));
