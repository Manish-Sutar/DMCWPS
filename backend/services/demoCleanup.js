// Removes the built-in DEMO accounts (admin@/officer@/citizen@dmwps.gov, password123) and every complaint that is not real:
// demo-owned, simulator-made or flagged isDemo. A real person is never touched: an account is only removed when its e-mail is one of
// the three demo addresses AND its password is still the publicly known demo password.
const bcrypt = require('bcryptjs'), User = require('../models/User'), Complaint = require('../models/Complaint');
const Notification = require('../models/Notification'), EmailOutbox = require('../models/EmailOutbox'), RefreshToken = require('../models/RefreshToken'), Otp = require('../models/Otp');
const purge = require('./purge');
const DEMO = ['admin@dmwps.gov', 'officer@dmwps.gov', 'citizen@dmwps.gov'];
exports.DEMO_EMAILS = DEMO;
exports.run = async ({ log = console.log, broad = false } = {}) => {
  const out = { complaints: 0, accounts: 0, skipped: [] };
  const found = [];
  for (const u of await User.find({ email: { $in: DEMO } })) if (await bcrypt.compare('password123', u.password)) found.push(u);
  const demoIds = found.map(u => u._id), demoAdmin = found.some(u => u.role === 'admin');
  // never remove the last way into the system
  const realAdmins = await User.countDocuments({ role: 'admin', status: 'active', _id: { $nin: demoIds } });
  out.complaints = await purge.removeComplaints(await purge.demoFilter({ strict: !broad }));
  for (const u of found) {
    if (u.role === 'admin' && realAdmins === 0) { out.skipped.push(u.email); continue; }
    await Promise.all([Notification.deleteMany({ user: u._id }), EmailOutbox.deleteMany({ user: u._id }), RefreshToken.deleteMany({ user: u._id }), Otp.deleteMany({ email: u.email })]);
    await User.deleteOne({ _id: u._id }); out.accounts++;
  }
  if (out.skipped.length) log(`[Cleanup] The demo administrator was KEPT because no other administrator exists yet. Create yours with: npm run create-admin -- you@example.com "Your Name" "StrongPassword1" then restart.`);
  if (out.complaints || out.accounts) log(`[Cleanup] Removed ${out.accounts} demo account(s) and ${out.complaints} demo/simulated complaint(s).`);
  return out;
};
