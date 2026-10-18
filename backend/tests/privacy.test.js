// Privacy: consent, notice, download my data, delete my account, retention, breach clocks.
const test = require('node:test'), assert = require('node:assert/strict');
const H = require('./helpers/routeHarness'); H.install({ CLOUDINARY_CLOUD_NAME: 'c', CLOUDINARY_API_KEY: 'k', CLOUDINARY_API_SECRET: 's', PRIVACY_CONTROLLER_NAME: 'Nashik Municipal Corporation', PRIVACY_CONTACT_EMAIL: 'privacy@nmc.example.in' });
const env = require('./helpers/fakeEnv'), { colls } = env, auth = H.load('routes/auth.js'), admin = H.load('routes/admin.js');
const privacy = require('../services/privacy'), plib = require('../lib/privacy'), settings = require('../services/settings'), cfg = require('../config'), bcrypt = require('bcryptjs'), mailer = require('../services/emailService');
let removed = []; require('cloudinary').v2.uploader.destroy = async id => { removed.push(id); };
bcrypt.compare = async p => p === 'Right123'; mailer.enabled = () => false;
const seed = () => { env.resetAll(); removed = [];
  env.seedUser({ _id: 'c1', name: 'Asha Patil', email: 'asha@gmail.com', role: 'citizen', password: 'x', emailVerified: true, status: 'active', consent: { version: plib.VERSION, at: new Date() } }); env.seedUser({ _id: 'c2', name: 'Bala', email: 'bala@gmail.com', role: 'citizen', password: 'x', emailVerified: true, status: 'active' });
  env.seedUser({ _id: 'adm1', name: 'Boss', email: 'boss@city.gov.in', role: 'admin', password: 'x', emailVerified: true, status: 'active' }); env.seedUser({ _id: 'off1', name: 'Officer', email: 'off@city.gov.in', role: 'officer', password: 'x', emailVerified: true, status: 'active' }); };
const mkC = (id, over = {}) => env.seedComplaint({ _id: id, referenceNo: 'R-' + id, citizen: 'c1', description: 'Pothole near my house, call me on 98xxxxxx', imageUrl: 'https://res.cloudinary.com/x/mine.jpg', imagePublicId: 'dmwps/mine', attachments: [{ url: 'https://res.cloudinary.com/x/more.jpg', publicId: 'dmwps/more' }], activity: [{ at: new Date(), type: 'status', by: 'c1', byName: 'Asha Patil', text: 'Filed' }, { at: new Date(), type: 'note', by: 'off1', byName: 'Officer', text: 'Internal note: reporter is difficult' }], ...over });

test('privacy notice: versioned, names the controller and contact, lists retention and rights (template, not legal advice)', () => {
  const n = plib.notice(cfg, { closedComplaintsDays: 1095, notificationsDays: 365, emailLogDays: 90 }), txt = JSON.stringify(n);
  assert.equal(n.version, plib.VERSION); assert.match(txt, /Nashik Municipal Corporation/); assert.match(txt, /privacy@nmc.example.in/); assert.match(txt, /1095 days/); assert.match(txt, /Delete my account/); assert.match(txt, /GPS location/); assert.ok(n.sections.length >= 7);
});
test('sign-up needs explicit consent and stores which version was accepted; existing citizens without consent are asked on next sign-in', async () => {
  seed(); const base = { name: 'New Person', email: 'new@gmail.com', password: 'Secret123' };
  const no = await H.call(auth, 'POST', '/register', { body: base }); assert.equal(no.status, 400); assert.equal(no.body.code, 'CONSENT_REQUIRED'); assert.equal(colls.User.docs.find(u => u.email === 'new@gmail.com'), undefined, 'no account without consent');
  assert.equal((await H.call(auth, 'POST', '/register', { body: { ...base, consent: 'yes' } })).status, 400, 'must be literally true');
  const ok = await H.call(auth, 'POST', '/register', { body: { ...base, consent: true } }); assert.equal(ok.status, 202); const u = colls.User.docs.find(x => x.email === 'new@gmail.com'); assert.equal(u.consent.version, plib.VERSION); assert.ok(u.consent.at);
  const old = await H.call(auth, 'POST', '/login', { body: { email: 'bala@gmail.com', password: 'Right123' } }); assert.equal(old.body.user.needsConsent, true); const fine = await H.call(auth, 'POST', '/login', { body: { email: 'asha@gmail.com', password: 'Right123' } }); assert.equal(fine.body.user.needsConsent, false);
  assert.equal((await H.call(auth, 'POST', '/consent', { token: 'c2', body: {} })).status, 400); const acc = await H.call(auth, 'POST', '/consent', { token: 'c2', body: { accept: true } }); assert.equal(acc.body.user.needsConsent, false); assert.equal(colls.User.docs.find(x => x._id === 'c2').consent.version, plib.VERSION);
});
test('download my data: own complaints, timeline and replies, ratings, sign-ins; never another person\'s data, staff notes or password hash', async () => {
  seed(); mkC('k1'); mkC('k2', { citizen: 'c2', description: 'SOMEONE ELSES SECRET' });
  colls.ComplaintEvent._insert({ complaint: 'k1', type: 'info_provided', title: 'Information received', at: new Date(), data: { reply: { authorName: 'Asha Patil', text: 'It is by the temple', images: ['https://x/y.jpg'] } }, email: 'none' });
  colls.Feedback._insert({ complaint: 'k1', citizen: 'c1', rating: 2, comment: 'slow' }); colls.LoginEvent._insert({ user: 'c1', email: 'asha@gmail.com', stage: 'password', success: true, reason: 'ok', ip: '203.0.113.7', at: new Date() }); colls.Notification._insert({ user: 'c1', title: 'Hello', body: 'b', createdAt: new Date() });
  const r = await H.call(auth, 'GET', '/my-data', { token: 'c1' }); assert.equal(r.status, 200); assert.equal(r.headers['Content-Disposition'], 'attachment; filename="my-data.json"'); const d = JSON.parse(r.body), t = r.body;
  assert.equal(d.complaints.length, 1); assert.equal(d.complaints[0].referenceNo, 'R-k1'); assert.equal(d.complaints[0].timeline[0].reply.text, 'It is by the temple'); assert.equal(d.ratings[0].rating, 2); assert.equal(d.signIns[0].ip, '203.0.113.7'); assert.equal(d.notifications.length, 1); assert.equal(d.profile.email, 'asha@gmail.com');
  for (const bad of ['SOMEONE ELSES', 'reporter is difficult', '"password":', 'bala@gmail']) assert.ok(!t.includes(bad), 'leaked: ' + bad);
});
test('delete my account: wrong password or missing DELETE refused; staff cannot self-delete', async () => {
  seed(); mkC('k1'); assert.equal((await H.call(auth, 'POST', '/delete-account', { token: 'c1', body: { password: 'Right123' } })).status, 400); assert.equal((await H.call(auth, 'POST', '/delete-account', { token: 'c1', body: { password: 'wrong', confirm: 'DELETE' } })).status, 401);
  assert.equal((await H.call(auth, 'POST', '/delete-account', { token: 'off1', body: { password: 'Right123', confirm: 'DELETE' } })).status, 403); assert.equal((await H.call(auth, 'POST', '/delete-account', { token: 'adm1', body: { password: 'Right123', confirm: 'DELETE' } })).status, 403);
  assert.ok(colls.User.docs.find(u => u._id === 'c1'), 'nothing was removed'); assert.equal(colls.Complaint.docs.length, 1);
});
test('delete my account: personal data and photos go; the municipal work record stays, anonymised, and open work continues', async () => {
  seed(); mkC('open1', { status: 'In Progress', assignedTo: 'off1' }); mkC('done1', { status: 'Closed' }); mkC('other', { citizen: 'c2', description: 'Bala complaint', supportCount: 1 }); colls.Support._insert({ complaint: 'other', user: 'c1' }); colls.Support._insert({ complaint: 'open1', user: 'c2' });
  colls.ComplaintEvent._insert({ complaint: 'open1', type: 'info_provided', actorRole: 'citizen', reason: 'my private reason', data: { reply: { text: 'secret reply' } }, at: new Date() }); colls.ComplaintEvent._insert({ complaint: 'open1', type: 'assigned', actorRole: 'officer', reason: 'staff reason stays', at: new Date() });
  colls.Notification._insert({ user: 'c1', title: 'x' }); colls.EmailOutbox._insert({ user: 'c1', to: 'asha@gmail.com', subject: 's', dedupeKey: 'd1' }); colls.LoginEvent._insert({ user: 'c1', email: 'asha@gmail.com' }); colls.Feedback._insert({ complaint: 'done1', citizen: 'c1', rating: 5, comment: 'thanks Asha' }); colls.RefreshToken._insert({ user: 'c1' });
  const r = await H.call(auth, 'POST', '/delete-account', { token: 'c1', body: { password: 'Right123', confirm: 'DELETE' } }); assert.equal(r.status, 200); assert.equal(r.body.complaintsKept, 2);
  assert.equal(colls.User.docs.find(u => u._id === 'c1'), undefined); assert.ok(colls.User.docs.find(u => u._id === 'c2'), 'other people untouched');
  const c = colls.Complaint.docs.find(x => x._id === 'open1'); assert.equal(c.citizen, null); assert.equal(c.citizenRemoved, true); assert.match(c.description, /removed at the citizen/); assert.equal(c.imageUrl, null); assert.deepEqual(c.attachments, []); assert.equal(c.status, 'In Progress'); assert.equal(String(c.assignedTo), 'off1');
  assert.ok(c.activity.every(a => !/Asha/.test(a.byName)), 'name removed from the audit trail'); assert.ok(c.activity.some(a => /Internal note/.test(a.text)), 'staff notes stay'); assert.deepEqual(removed.sort(), ['dmwps/mine', 'dmwps/mine', 'dmwps/more', 'dmwps/more'], 'her photos were deleted from storage');
  const e = colls.ComplaintEvent.docs; assert.equal(e.find(x => x.type === 'info_provided').reason, ''); assert.equal(e.find(x => x.type === 'info_provided').data.reply, null); assert.equal(e.find(x => x.type === 'assigned').reason, 'staff reason stays');
  assert.equal(colls.Notification.docs.length, 0); assert.equal(colls.EmailOutbox.docs.length, 0); assert.equal(colls.LoginEvent.docs.length, 0); assert.equal(colls.RefreshToken.docs.length, 0); assert.equal(colls.Support.docs.filter(s => s.user === 'c1').length, 0); assert.equal(colls.Complaint.docs.find(x => x._id === 'other').supportCount, 0, 'supporter count corrected');
  assert.equal(colls.Feedback.docs[0].citizen, null); assert.equal(colls.Feedback.docs[0].comment, ''); assert.equal(colls.Complaint.docs.find(x => x._id === 'other').description, 'Bala complaint');
  assert.doesNotMatch(JSON.stringify(colls.Complaint.docs.filter(x => x.citizenRemoved)), /Asha|98xxxxxx/);
});
test('retention: dry run only counts; closed complaints past the limit are removed with everything attached; open ones, recent ones and the default (keep) are safe', async () => {
  seed(); const old = new Date(Date.now() - 1200 * 864e5), recent = new Date(Date.now() - 10 * 864e5);
  mkC('old-closed', { status: 'Closed', closedAt: old }); mkC('recent-closed', { status: 'Closed', closedAt: recent }); mkC('old-open', { status: 'In Progress', createdAt: old }); mkC('old-withdrawn', { status: 'Withdrawn', closedAt: old });
  colls.Notification._insert({ user: 'c1', complaint: 'old-closed', createdAt: old }); colls.Notification._insert({ user: 'c1', complaint: 'recent-closed', createdAt: recent }); colls.EmailOutbox._insert({ user: 'c1', complaint: 'recent-closed', status: 'sent', createdAt: old, dedupeKey: 'a' }); colls.EmailOutbox._insert({ user: 'c1', status: 'pending', createdAt: old, dedupeKey: 'b' });
  assert.equal((await privacy.runRetention({})).complaints, 0, 'default = keep closed complaints');
  await settings.setRetention({ closedComplaintsDays: 1095 }, 'adm1'); const dry = await privacy.runRetention({ dryRun: true }); assert.equal(dry.complaints, 2); assert.equal(colls.Complaint.docs.length, 4, 'a dry run deletes nothing');
  const real = await privacy.runRetention({}); assert.equal(real.complaints, 2); assert.deepEqual(colls.Complaint.docs.map(c => c._id).sort(), ['old-open', 'recent-closed'], 'only closed ones older than the limit');
  assert.equal(colls.Notification.docs.length, 1, 'old notification removed (also by cascade), recent kept'); assert.deepEqual(colls.EmailOutbox.docs.map(m => m.status), ['pending'], 'old sent log removed, waiting e-mail kept');
  assert.deepEqual(removed.sort(), ['dmwps/mine', 'dmwps/mine', 'dmwps/more', 'dmwps/more'], 'photos of removed complaints deleted from storage');
});
test('retention settings are validated; only admins can read/change them and run the sweep', async () => {
  seed(); await assert.rejects(settings.setRetention({ closedComplaintsDays: 5 }, 'a'), /0 \(off|30 to 3650/); await assert.rejects(settings.setRetention({ notificationsDays: 0 }, 'a'), /30 to 3650/); await assert.rejects(settings.setRetention({ emailLogDays: 'abc' }, 'a'), /30 to 3650|use 0/);
  assert.equal((await settings.setRetention({ closedComplaintsDays: 0, notificationsDays: 400 }, 'a')).notificationsDays, 400);
  for (const [m, p] of [['GET', '/retention'], ['PUT', '/retention'], ['POST', '/retention/run'], ['GET', '/breaches'], ['POST', '/breaches']]) assert.equal((await H.call(admin, m, p, { token: 'off1', body: {} })).status, 403, p);
  assert.equal((await H.call(admin, 'GET', '/retention', { token: 'adm1' })).status, 200);
});
test('breach register: the 6-hour (CERT-In) and 72-hour (Board report) clocks, overdue flags, step tracking; the future cannot be entered', async () => {
  seed(); const aware = new Date(Date.now() - 7 * 36e5), p = plib.progress({ awareAt: aware, steps: {} });
  assert.equal(p.overdue.certIn, true); assert.equal(p.overdue.boardDetailed, false); assert.ok(p.hoursLeft.boardDetailed > 64 && p.hoursLeft.boardDetailed < 66); assert.equal(plib.progress({ awareAt: aware, steps: { cert: { done: true } } }).overdue.certIn, false);
  assert.equal(plib.progress({ awareAt: new Date(Date.now() - 80 * 36e5), steps: {} }).overdue.boardDetailed, true); assert.equal(plib.STEPS.length, 7); assert.ok(plib.STEPS.some(s => /72 hours/.test(s.h)) && plib.STEPS.some(s => /6 hours/.test(s.h)));
  assert.equal((await H.call(admin, 'POST', '/breaches', { token: 'adm1', body: { title: 'x' } })).status, 400); assert.equal((await H.call(admin, 'POST', '/breaches', { token: 'adm1', body: { title: 'Leak', awareAt: new Date(Date.now() + 864e5) } })).status, 400);
  const quiet = console.warn; console.warn = () => {}; const c = await H.call(admin, 'POST', '/breaches', { token: 'adm1', body: { title: 'Database dump exposed', description: 'Backup left public', awareAt: aware.toISOString(), affectedCount: 120, dataTypes: ['names', 'emails'] } }); console.warn = quiet;
  assert.equal(c.status, 201); assert.equal(c.body.overdue.certIn, true); const id = c.body.id, step = await H.call(admin, 'PATCH', '/breaches/' + id, { token: 'adm1', body: { step: 'cert', note: 'Reported, ack 123' } }); assert.equal(step.body.steps.cert.done, true); assert.equal(step.body.overdue.certIn, false); assert.equal(step.body.stepsDone, 1);
  assert.equal((await H.call(admin, 'PATCH', '/breaches/' + id, { token: 'adm1', body: { step: 'bogus' } })).status, 400); assert.equal((await H.call(admin, 'PATCH', '/breaches/' + id, { token: 'adm1', body: { step: 'cert', done: false } })).body.steps.cert.done, false);
});
