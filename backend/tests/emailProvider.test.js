const test = require('node:test'), assert = require('node:assert/strict');
const S = require('./helpers/setup')({}); const { load } = require('../config'), mailer = require('../services/emailService');
test('provider defaults: Gmail when only GMAIL_* is set (unchanged), SMTP when SMTP_HOST is set', () => {
  const g = load({ GMAIL_USER: 'a@gmail.com', GMAIL_APP_PASSWORD: 'abcd efgh ijkl mnop' }).email; assert.equal(g.provider, 'gmail'); assert.equal(g.enabled, true); assert.equal(g.pass, 'abcdefghijklmnop'); assert.match(g.from, /a@gmail.com/);
  assert.equal(load({}).email.enabled, false);
  const s = load({ SMTP_HOST: 'smtp.eu.example.net', SMTP_USER: 'apikey', SMTP_PASS: 'secret', EMAIL_FROM: 'DMWPS <no-reply@city.gov.in>' }).email; assert.equal(s.provider, 'smtp'); assert.equal(s.enabled, true); assert.equal(s.port, 587); assert.equal(s.secure, false); assert.equal(s.warnings.length, 0);
});
test('SMTP needs host, a from-address on your own domain and credentials; otherwise it stays OFF with a clear warning', () => {
  const e = load({ EMAIL_PROVIDER: 'smtp', SMTP_HOST: 'smtp.x.net', SMTP_USER: 'u', SMTP_PASS: 'p' }).email; assert.equal(e.enabled, false); assert.ok(e.warnings.some(w => /EMAIL_FROM/.test(w)));
  assert.equal(load({ SMTP_HOST: 'smtp.x.net', EMAIL_FROM: 'a@b.in' }).email.enabled, false, 'no credentials'); assert.equal(load({ SMTP_HOST: 'smtp.x.net', EMAIL_FROM: 'a@b.in', SMTP_NO_AUTH: 'true' }).email.enabled, true, 'IP-trusted relay');
  assert.ok(load({ SMTP_HOST: 'h', SMTP_USER: 'u', SMTP_PASS: 'p', EMAIL_FROM: 'portal@gmail.com' }).email.warnings.some(w => /free-mail/.test(w)), 'warns about SPF/DKIM/DMARC alignment');
  assert.ok(load({ EMAIL_PROVIDER: 'sendgrid-api' }).email.warnings.some(w => /not supported/.test(w)));
});
test('port 465 means implicit TLS; port 587 always demands STARTTLS; credentials never go in clear text', () => {
  const base = { SMTP_HOST: 'h', SMTP_USER: 'u', SMTP_PASS: 'p', EMAIL_FROM: 'a@b.in' };
  const a = mailer.transportOptions(load({ ...base, SMTP_PORT: '465' }).email); assert.equal(a.secure, true); assert.equal(a.port, 465);
  const b = mailer.transportOptions(load({ ...base }).email); assert.equal(b.secure, false); assert.equal(b.requireTLS, true); assert.equal(b.tls.minVersion, 'TLSv1.2'); assert.deepEqual(b.auth, { user: 'u', pass: 'p' });
  assert.equal(mailer.transportOptions(load({ GMAIL_USER: 'a@gmail.com', GMAIL_APP_PASSWORD: 'x' }).email).service, 'gmail'); assert.equal(mailer.transportOptions(load({ ...base, SMTP_NO_AUTH: '1' }).email).auth, undefined);
});
test('DKIM signing is only switched on when complete; the private key is read from the env (with \\n) or a file', () => {
  const base = { SMTP_HOST: 'h', SMTP_USER: 'u', SMTP_PASS: 'p', EMAIL_FROM: 'a@b.in' };
  const d = load({ ...base, EMAIL_DKIM_DOMAIN: 'city.gov.in', EMAIL_DKIM_SELECTOR: 'dmwps', EMAIL_DKIM_PRIVATE_KEY: '-----BEGIN PRIVATE KEY-----\\nABC\\n-----END PRIVATE KEY-----' }).email;
  assert.equal(d.dkim.domainName, 'city.gov.in'); assert.match(d.dkim.privateKey, /\nABC\n/); assert.equal(mailer.transportOptions(d).dkim.keySelector, 'dmwps');
  const part = load({ ...base, EMAIL_DKIM_DOMAIN: 'city.gov.in' }).email; assert.equal(part.dkim, null); assert.ok(part.warnings.some(w => /DKIM/.test(w)));
});
test('Reply-To is optional; test mail goes only to the admin\'s own address; secrets never appear in info()', async () => {
  const e = load({ SMTP_HOST: 'h', SMTP_USER: 'u', SMTP_PASS: 'TOPSECRETPASSWORD', EMAIL_FROM: 'a@b.in', EMAIL_REPLY_TO: 'help@b.in' }).email; assert.equal(e.replyTo, 'help@b.in');
  assert.ok(!JSON.stringify(mailer.info()).includes('TOPSECRET')); assert.deepEqual(Object.keys(mailer.info()).sort(), ['configured', 'dkim', 'from', 'label', 'provider', 'replyTo', 'warnings']);
  const H = require('./helpers/routeHarness'); H.install({ GMAIL_USER: 'x@gmail.com', GMAIL_APP_PASSWORD: 'pw' }); const env = require('./helpers/fakeEnv'); env.resetAll(); env.seedUser({ _id: 'adm1', name: 'A', email: 'boss@city.gov.in', role: 'admin', status: 'active' });
  const admin = H.load('routes/admin.js'), m = require('../services/emailService'); const sent = []; m.enabled = () => true; m.send = async x => sent.push(x);
  const r = await H.call(admin, 'POST', '/email/test', { token: 'adm1', body: { to: 'victim@elsewhere.com' } }); assert.equal(r.status, 200); assert.equal(sent.length, 1); assert.equal(sent[0].to, 'boss@city.gov.in', 'a body "to" is ignored: no way to use this to mail strangers');
  m.send = async () => { throw new Error('535 Authentication failed for boss@city.gov.in'); }; const f = await H.call(admin, 'POST', '/email/test', { token: 'adm1' }); assert.equal(f.status, 502); assert.ok(!/boss@city/.test(f.body.message));
});
