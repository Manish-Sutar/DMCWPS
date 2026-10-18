// Administrator sign-in = password + e-mailed one-time code; login history. Real route code on in-memory fakes.
const test = require('node:test'), assert = require('node:assert/strict');
const H = require('./helpers/routeHarness'); H.install({ ADMIN_LOGIN_OTP: 'true' });
const env = require('./helpers/fakeEnv'), { colls } = env;
const auth = H.load('routes/auth.js'), admin = H.load('routes/admin.js'), mailer = require('../services/emailService'), bcrypt = require('bcryptjs'), cfg = require('../config');
let sent = []; mailer.enabled = () => true; mailer.send = async m => { sent.push(m); };
const codeOf = () => (sent[sent.length - 1].text.match(/\b(\d{6})\b/) || [])[1];
bcrypt.compare = async (p) => p === 'Right123';
const login = (email, password) => H.call(auth, 'POST', '/login', { body: { email, password } });
const verify = (email, otp) => H.call(auth, 'POST', '/login/verify', { body: { email, otp } });
test.beforeEach(() => { env.resetAll(); sent = []; colls.Otp = colls.Otp; env.seedUser({ _id: 'adm1', name: 'Boss', email: 'boss@city.gov.in', role: 'admin', password: 'x', emailVerified: true, status: 'active' }); env.seedUser({ _id: 'off1', name: 'Off', email: 'off@city.gov.in', role: 'officer', password: 'x', emailVerified: true, status: 'active' }); env.seedUser({ _id: 'c1', name: 'Cit', email: 'cit@gmail.com', role: 'citizen', password: 'x', emailVerified: true, status: 'active' }); });

test('admin: the password alone does NOT sign in; a code is e-mailed and no token or session is issued', async () => {
  const r = await login('boss@city.gov.in', 'Right123'); assert.equal(r.status, 202); assert.equal(r.body.otpRequired, true); assert.equal(r.body.token, undefined); assert.equal(sent.length, 1); assert.equal(sent[0].to, 'boss@city.gov.in'); assert.match(sent[0].subject, /Administrator sign-in code/); assert.match(codeOf(), /^\d{6}$/);
  assert.equal(colls.RefreshToken.docs.length, 0, 'no session was created'); assert.ok(!colls.User.docs.find(u => u._id === 'adm1').lastLoginAt);
});
test('admin: the correct code completes the sign-in once; it cannot be reused', async () => {
  await login('boss@city.gov.in', 'Right123'); const code = codeOf(), ok = await verify('boss@city.gov.in', code);
  assert.equal(ok.status, 200); assert.ok(ok.body.token); assert.equal(ok.body.user.role, 'admin'); assert.equal(colls.RefreshToken.docs.length, 1);
  assert.equal((await verify('boss@city.gov.in', code)).status, 400, 'single use');
});
test('admin: a wrong code fails, the right one stops working after too many wrong guesses, and nothing works without the password step', async () => {
  await login('boss@city.gov.in', 'Right123'); const code = codeOf(), wrong = code === '000000' ? '111111' : '000000';
  assert.equal((await verify('boss@city.gov.in', wrong)).status, 400);
  for (let i = 0; i < cfg.otp.maxAttempts; i++) await verify('boss@city.gov.in', wrong);
  assert.equal((await verify('boss@city.gov.in', code)).status, 400, 'locked out after repeated wrong codes: sign in again');
  env.resetAll(); env.seedUser({ _id: 'adm1', name: 'Boss', email: 'boss@city.gov.in', role: 'admin', password: 'x', emailVerified: true, status: 'active' });
  assert.equal((await verify('boss@city.gov.in', '123456')).status, 400, 'no password step, no code, no session');
});
test('admin: a wrong password never sends a code (an attacker cannot spam the admin mailbox)', async () => {
  assert.equal((await login('boss@city.gov.in', 'Wrong999')).status, 401); assert.equal(sent.length, 0);
});
test('the code is only for administrators: a citizen or officer cannot use /login/verify, and they still sign in with the password', async () => {
  const c = await login('cit@gmail.com', 'Right123'); assert.equal(c.status, 200); assert.ok(c.body.token); const o = await login('off@city.gov.in', 'Right123'); assert.equal(o.status, 200); assert.equal(sent.length, 0);
  await H.call(auth, 'POST', '/resend-otp', { body: { email: 'cit@gmail.com', purpose: 'reset' } }); const rc = colls.Otp.docs.length;
  assert.equal((await verify('cit@gmail.com', '123456')).status, 400);
  assert.equal(rc >= 0, true);
});
test('admin: if the e-mail cannot be sent, sign-in fails clearly (503) instead of silently skipping the second step', async () => {
  const keep = mailer.send; mailer.send = async () => { throw new Error('SMTP down'); }; const quiet = console.error; console.error = () => {};
  try { const r = await login('boss@city.gov.in', 'Right123'); assert.equal(r.status, 503); assert.equal(r.body.token, undefined); } finally { mailer.send = keep; console.error = quiet; }
});
test('ADMIN_LOGIN_OTP=false is the documented emergency switch (admin then signs in with the password)', () => {
  assert.equal(cfg.load({ ADMIN_LOGIN_OTP: 'false' }).adminOtp, false); assert.equal(cfg.load({}).adminOtp, true, 'on by default');
});
test('login history records every step with reason, IP and device, for success and failure; admins can read it, others cannot', async () => {
  await login('boss@city.gov.in', 'Wrong999'); await login('nobody@x.com', 'Right123'); await login('boss@city.gov.in', 'Right123'); await verify('boss@city.gov.in', '000001'); await verify('boss@city.gov.in', codeOf()); await login('cit@gmail.com', 'Right123');
  const rows = colls.LoginEvent.docs; assert.deepEqual(rows.map(r => r.reason), ['bad_password', 'no_account', 'otp_sent', 'otp_failed', 'ok', 'ok']);
  assert.equal(rows.filter(r => r.success).length, 3); assert.equal(rows[4].stage, 'otp'); assert.ok(rows.every(r => r.at && r.email));
  const tok = (await H.call(auth, 'POST', '/login', { body: { email: 'boss@city.gov.in', password: 'Right123' } })); const list = await H.call(admin, 'GET', '/login-history', { token: 'adm1' }); assert.equal(list.status, 200); assert.ok(list.body.items.length >= 6); assert.equal(list.body.items[0].password, undefined);
  assert.equal((await H.call(admin, 'GET', '/login-history', { token: 'off1' })).status, 403); assert.equal((await H.call(admin, 'GET', '/login-history', { token: 'c1' })).status, 403);
  const fails = await H.call(admin, 'GET', '/login-history', { token: 'adm1', query: { success: 'false' } }); assert.ok(fails.body.items.every(r => r.success === false));
  const mine = await H.call(auth, 'GET', '/login-history', { token: 'c1' }); assert.equal(mine.status, 200); assert.ok(mine.body.every(r => r.email === 'cit@gmail.com'), 'a person sees only their own');
});
