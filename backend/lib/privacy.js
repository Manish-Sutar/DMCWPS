// Privacy notice (versioned) and breach-response rules. A TEMPLATE for the municipal body to review with its legal adviser: it is not legal advice.
exports.VERSION = '2026-10-v1';
exports.notice = (cfg, retention = {}) => {
  const who = cfg.privacy.controller, contact = cfg.privacy.contactEmail, g = cfg.privacy.grievanceOfficer;
  return { version: exports.VERSION, title: 'Privacy Notice', controller: who, sections: [
    { h: 'Who is responsible for your data', p: [`${who} ("we") runs this complaint portal and decides why and how your personal data is used.`, `Contact for privacy questions: ${contact || '(set PRIVACY_CONTACT_EMAIL)'}${g ? `. Grievance officer: ${g}` : ''}.`] },
    { h: 'What we collect', p: ['Your name, e-mail address and password (stored only as a one-way hash).', 'What you report: the problem type, description, address / landmark, map location, photos you upload, your replies, ratings and appeals.', 'Technical sign-in records: date and time, IP address and browser type of each sign-in attempt (to protect your account).', 'Photos: hidden data inside photos, such as the GPS location written by a phone camera, is removed before a photo is stored. The location you mark on the map is what we use.'] },
    { h: 'Why we use it', p: ['To register, prioritise, carry out and close your complaint, to tell you about its progress by notification and e-mail, and to improve city services.', 'To keep the service secure (sign-in checks, abuse prevention) and to meet legal duties.', 'We do not sell your data and do not use it for advertising.'] },
    { h: 'Who can see it', p: ['Municipal staff who handle complaints (officers and administrators). Other citizens never see your name or contact details; if you add support to someone else\'s report, they do not see you.', 'Service providers who run the portal for us: photo storage (Cloudinary), e-mail delivery, hosting and the database. They process data only to provide the service.'] },
    { h: 'How long we keep it', p: [retention.closedComplaintsDays ? `Closed complaints are deleted ${retention.closedComplaintsDays} days after they close.` : 'Closed complaints are kept as municipal records until the municipal body sets a retention period.', `Notifications are kept ${retention.notificationsDays || 365} days, e-mail delivery logs ${retention.emailLogDays || 90} days, sign-in records ${cfg.loginHistoryDays} days.`, 'If you delete your account, your personal details, photos and replies are removed; the location, type and outcome of your complaint stay as an anonymous municipal work record.'] },
    { h: 'Your rights', p: ['See and download your data (Profile > Privacy > Download my data).', 'Correct your details (Profile).', 'Delete your account (Profile > Privacy > Delete my account).', `Withdraw consent, or complain about how your data is handled: write to ${contact || 'the contact above'}. If you are not satisfied you may approach the Data Protection Board of India.`] },
    { h: 'Children', p: ['This portal is meant for adults. If you are under 18, please use it only with a parent or guardian.'] },
    { h: 'If something goes wrong', p: ['If a personal data breach affects you we will tell you without delay, what happened and what you can do, and we will report it to the authorities as the law requires.'] },
  ] };
};
// Breach response (India: Digital Personal Data Protection Act 2023 and Rules 2025; CERT-In directions). Verify dates and duties with your legal adviser.
exports.STEPS = [
  { key: 'contain', h: 'Contain it', d: 'Stop the leak: rotate passwords / JWT secrets / API keys, disable the affected accounts or keys, take the affected system offline if needed. Keep logs and evidence; do not delete anything.' },
  { key: 'record', h: 'Record what you know', d: 'When it was discovered, what data (names, e-mails, complaint text, photos), how many people, how it happened, what is still unknown.' },
  { key: 'cert', h: 'Report to CERT-In (within 6 hours)', d: 'Cyber security incidents must be reported to CERT-In within 6 hours of noticing (incident@cert-in.org.in). Keep the logs for 180 days.' },
  { key: 'board', h: 'Tell the Data Protection Board without delay', d: 'Under the DPDP Rules the Board must be intimated without delay: what happened, when, where, the likely impact and what you are doing about it.' },
  { key: 'people', h: 'Tell every affected person without delay', d: 'Plain language: what happened, which of their data, the likely consequences, what you have done, what they should do, and who to contact.' },
  { key: 'report72', h: 'Send the detailed report to the Board within 72 hours', d: 'Within 72 hours of becoming aware: the nature, extent, timing and location, the cause and who was behind it (if known), the steps taken, and the notices sent to people.' },
  { key: 'fix', h: 'Fix the cause and review', d: 'Patch the weakness, check other systems, update this checklist, brief the staff. Record the lessons.' },
];
exports.deadlines = (awareAt) => { const t = new Date(awareAt).getTime(); return { certIn: new Date(t + 6 * 3600e3), boardDetailed: new Date(t + 72 * 3600e3) }; };
exports.progress = (inc, now = Date.now()) => {
  const d = exports.deadlines(inc.awareAt), done = k => !!(inc.steps && inc.steps[k] && inc.steps[k].done), left = x => Math.round((x.getTime() - now) / 36e5 * 10) / 10;
  return { deadlines: { certIn: d.certIn, boardDetailed: d.boardDetailed }, hoursLeft: { certIn: done('cert') ? null : left(d.certIn), boardDetailed: done('report72') ? null : left(d.boardDetailed) },
    overdue: { certIn: !done('cert') && now > d.certIn.getTime(), boardDetailed: !done('report72') && now > d.boardDetailed.getTime() }, stepsDone: exports.STEPS.filter(s => done(s.key)).length, stepsTotal: exports.STEPS.length };
};
