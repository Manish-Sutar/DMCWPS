// MongoDB connection state. Background jobs call isUp() and skip while the database is unreachable; this prints ONE message when it goes
// down and ONE when it comes back (instead of a stack trace every few seconds).
const mongoose = require('mongoose');
const st = { up: true, since: null, lastError: null, downSince: null, skipped: 0 };
const conn = () => mongoose.connection || {};
exports.isUp = () => conn().readyState === 1;
exports.mark = (up, reason) => {
  if (up === st.up) return;
  st.up = up;
  if (!up) { st.downSince = new Date().toISOString(); st.lastError = reason || null;
    console.error(`[DB] MongoDB is unreachable${reason ? ` (${reason})` : ''}. E-mail sending, live priority updates and the sweeper are PAUSED until it returns. See docs/TROUBLESHOOTING.md -> "Database unreachable".`); }
  else { console.log(`[DB] MongoDB connection restored${st.downSince ? ` (was down since ${st.downSince})` : ''}. Background jobs resumed.`); st.downSince = null; st.lastError = null; }
};
exports.watch = () => {
  const c = conn(); if (typeof c.on !== 'function') return;
  c.on('disconnected', () => exports.mark(false, 'connection lost'));
  c.on('error', e => exports.mark(false, e && e.message));
  c.on('connected', () => exports.mark(true)); c.on('reconnected', () => exports.mark(true));
  st.up = exports.isUp();
};
// Jobs use this: returns false (and counts a skip) when the database is down.
exports.guard = () => { const up = exports.isUp(); if (!up) { st.skipped++; exports.mark(false, st.lastError || 'connection lost'); } else exports.mark(true); return up; };
exports.status = () => ({ connected: exports.isUp(), downSince: st.downSince, lastError: st.lastError, jobsSkipped: st.skipped });
