const cfg = require('../config');
let transport = null;
const getTransport = () => {
  if (!cfg.email.enabled) return null;
  if (!transport) {
    const nodemailer = require('nodemailer'); // loaded lazily so the server can start (and tests can run) without SMTP configured
    transport = nodemailer.createTransport(exports.transportOptions());
  }
  return transport;
};
// Options for nodemailer. Exposed so it can be checked without sending anything.
exports.transportOptions = (e = cfg.email) => {
  const base = { connectionTimeout: e.timeoutMs, greetingTimeout: e.timeoutMs, socketTimeout: e.timeoutMs };
  const o = e.provider === 'gmail' ? { service: 'gmail', auth: { user: e.user, pass: e.pass }, ...base }
    : { host: e.host, port: e.port, secure: e.secure, requireTLS: !e.secure, tls: { minVersion: 'TLSv1.2' }, ...(e.noAuth ? {} : { auth: { user: e.user, pass: e.pass } }), ...base };   // STARTTLS is mandatory on port 587: credentials are never sent in clear text
  if (e.dkim) o.dkim = { domainName: e.dkim.domainName, keySelector: e.dkim.keySelector, ...(e.dkim.privateKey ? { privateKey: e.dkim.privateKey } : { privateKey: require('fs').readFileSync(e.dkim.privateKeyFile, 'utf8') }) };
  return o;
};
exports.info = () => ({ provider: cfg.email.provider, label: cfg.email.label, configured: cfg.email.enabled, from: cfg.email.from, replyTo: cfg.email.replyTo || null, dkim: !!cfg.email.dkim, warnings: cfg.email.warnings });
exports.enabled = () => cfg.email.enabled;
// Never keep credentials, long tokens or full addresses in stored/logged errors.
exports.sanitizeError = e => {
  let msg = String((e && e.message) || e || 'unknown error').replace(/[A-Za-z0-9+/=_-]{20,}/g, '***').replace(/[\w.+-]+@[\w.-]+/g, '<email>');
  if (cfg.email.pass) msg = msg.split(cfg.email.pass).join('***');
  return `${(e && (e.code || e.responseCode)) || 'ERROR'}: ${msg}`.slice(0, 240);
};
exports.send = async ({ to, subject, html, text }) => {
  const t = getTransport();
  if (!t) throw Object.assign(new Error('Email is not configured (see EMAIL_PROVIDER, SMTP_HOST / SMTP_USER / SMTP_PASS / EMAIL_FROM, or GMAIL_USER / GMAIL_APP_PASSWORD in .env)'), { code: 'NOT_CONFIGURED' });
  const info = await t.sendMail({ from: cfg.email.from, to, subject, html, text, ...(cfg.email.replyTo ? { replyTo: cfg.email.replyTo } : {}), headers: { 'Auto-Submitted': 'auto-generated' } });
  return { messageId: info && info.messageId };
};
