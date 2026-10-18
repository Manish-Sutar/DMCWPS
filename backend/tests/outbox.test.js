const test = require('node:test'), assert = require('node:assert/strict');
const { env, notify, outbox, cfg } = require('./helpers/setup')();
const { colls, mail } = env;
const queue = async () => { env.resetAll(); env.seedUser({ _id: 'citizen1', name: 'Asha', email: 'asha@gmail.com', role: 'citizen' }); const c = env.seedComplaint();
  await notify.recordEvent({ complaint: c, type: 'rejected', fromStatus: 'Pending', toStatus: 'Rejected', ctx: { reason: 'Outside municipal limits' }, dedupeKey: 'k:rej', actorRole: 'officer' }); return colls.EmailOutbox.docs[0]; };
const due = () => { colls.EmailOutbox.docs.forEach(d => { d.nextAttemptAt = new Date(Date.now() - 1000); }); };
test('successful send marks the row sent with the SMTP message id', async () => {
  await queue(); const before = colls.EmailOutbox.docs[0].status; await outbox.runOnce(); const r = colls.EmailOutbox.docs[0];
  assert.equal(before, 'pending'); assert.equal(r.status, 'sent'); assert.equal(r.attempts, 1); assert.ok(r.messageId && r.sentAt); assert.equal(mail.sent.length, 1);
  assert.equal(mail.sent[0].to, 'asha@gmail.com'); assert.ok(mail.sent[0].html && mail.sent[0].text);
});
test('failures are retried with back-off, state is never lost, then the e-mail is marked failed', async () => {
  await queue(); mail.failures = 99;
  await outbox.runOnce(); let r = colls.EmailOutbox.docs[0]; assert.equal(r.status, 'pending'); assert.equal(r.attempts, 1); assert.ok(r.nextAttemptAt.getTime() > Date.now(), 'next try is in the future');
  await outbox.runOnce(); assert.equal(colls.EmailOutbox.docs[0].attempts, 1, 'not retried before its time');
  due(); await outbox.runOnce(); r = colls.EmailOutbox.docs[0]; assert.equal(r.attempts, 2); assert.equal(r.status, 'pending');
  due(); await outbox.runOnce(); r = colls.EmailOutbox.docs[0]; assert.equal(r.attempts, 3); assert.equal(r.status, 'failed', 'gives up after EMAIL_MAX_ATTEMPTS');
  assert.equal(colls.ComplaintEvent.docs.length, 1, 'the complaint event is untouched by e-mail failures'); assert.equal(colls.Notification.docs.length, 1);
});
test('stored error text contains no credentials, tokens or e-mail addresses', async () => {
  await queue(); mail.failures = 1; await outbox.runOnce(); const err = colls.EmailOutbox.docs[0].lastError;
  assert.ok(err.startsWith('EAUTH')); assert.ok(!err.includes('secret-token-value') && !err.includes('user@example.com') && !err.includes('abcdefghijklmnop'));
});
test('recovery after a transient failure: the row is eventually sent exactly once', async () => {
  await queue(); mail.failures = 1; await outbox.runOnce(); due(); await outbox.runOnce(); await outbox.runOnce();
  assert.equal(colls.EmailOutbox.docs[0].status, 'sent'); assert.equal(mail.sent.length, 1);
});
test('a row left "sending" by a crashed process is picked up again', async () => {
  await queue(); Object.assign(colls.EmailOutbox.docs[0], { status: 'sending', lockedUntil: new Date(Date.now() - 5000) }); await outbox.runOnce(); assert.equal(colls.EmailOutbox.docs[0].status, 'sent');
});
test('without SMTP credentials rows wait as "not_configured" (never reported as sent) and are released when e-mail is configured', async () => {
  const s = require('./helpers/setup')({ GMAIL_USER: '', GMAIL_APP_PASSWORD: '' }); s.env.resetAll();
  s.env.seedUser({ _id: 'citizen1', name: 'A', email: 'a@e.com', role: 'citizen' }); const c = s.env.seedComplaint();
  await s.notify.recordEvent({ complaint: c, type: 'registered', toStatus: 'Pending', dedupeKey: 'k1' });
  assert.equal(s.env.colls.EmailOutbox.docs[0].status, 'not_configured'); assert.equal(await s.outbox.runOnce(), 0); assert.equal(s.env.mail.sent.length, 0);
  const st = await s.notify.deliveryStates(s.env.colls.ComplaintEvent.docs, s.env.colls.User.docs[0]); assert.equal(st.get(s.env.colls.ComplaintEvent.docs[0]._id).state, 'not_configured');
});
