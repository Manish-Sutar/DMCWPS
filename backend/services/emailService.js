const cfg = require('../config');
let transport = null;
const API = () => cfg.email.provider === 'brevo' || cfg.email.provider === 'resend';
const getTransport = () => {
  if (!cfg.email.enabled || API()) return null;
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
exports._cfg = () => cfg;   // (tests only: the exact config object this module uses)
// Never keep credentials, long tokens or full addresses in stored/logged errors.
exports.sanitizeError = e => {
  let msg = String((e && e.message) || e || 'unknown error').replace(/[A-Za-z0-9+/=_-]{28,}/g, '***').replace(/[\w.+-]+@[\w.-]+/g, '<email>');
  if (cfg.email.pass) msg = msg.split(cfg.email.pass).join('***');
  return `${(e && (e.code || e.responseCode)) || 'ERROR'}: ${msg}`.slice(0, 240);
};
// "Name <addr@x.in>" -> { name, email }
exports.parseFrom = f => { const m = String(f || '').match(/^\s*(?:"?([^"<]*?)"?\s*)?<([^>]+)>\s*$/); return m ? { name: (m[1] || '').trim() || undefined, email: m[2].trim() } : { email: String(f || '').trim() }; };
// HTTPS providers (port 443): the only way to send from hosts that block SMTP, such as Render's free plan.
async function sendViaApi({ to, subject, html, text }) {
  const axios = require('axios'), e = cfg.email, from = exports.parseFrom(e.from), t = e.timeoutMs;
  try {
    if (e.provider === 'brevo') { const r = await axios.post('https://api.brevo.com/v3/smtp/email', { sender: from, to: [{ email: to }], subject, htmlContent: html, ...(text ? { textContent: text } : {}), ...(e.replyTo ? { replyTo: { email: e.replyTo } } : {}) }, { headers: { 'api-key': e.apiKey, 'content-type': 'application/json', accept: 'application/json' }, timeout: t }); return { messageId: r && r.data && r.data.messageId }; }
    const r = await axios.post('https://api.resend.com/emails', { from: e.from, to: [to], subject, html, ...(text ? { text } : {}), ...(e.replyTo ? { reply_to: e.replyTo } : {}), headers: { 'Auto-Submitted': 'auto-generated' } }, { headers: { Authorization: `Bearer ${e.apiKey}`, 'content-type': 'application/json' }, timeout: t }); return { messageId: r && r.data && r.data.id };
  } catch (err) {   // keep the provider's own explanation (e.g. "sender not verified") but never the key
    const status = err.response && err.response.status, why = err.response && err.response.data && (err.response.data.message || err.response.data.error || (err.response.data.errors && JSON.stringify(err.response.data.errors))) || err.message;
    throw Object.assign(new Error(`${e.provider} API ${status ? 'HTTP ' + status + ': ' : ''}${String(why).slice(0, 160)}`), { code: status ? `HTTP_${status}` : (err.code || 'NETWORK') });
  }
}
exports.send = async ({ to, subject, html, text }) => {
  if (cfg.email.enabled && API()) return sendViaApi({ to, subject, html, text });
  const t = getTransport();
  if (!t) throw Object.assign(new Error('Email is not configured (set EMAIL_PROVIDER=brevo + BREVO_API_KEY + EMAIL_FROM, or resend, smtp or gmail: see docs/EMAIL_SETUP.md)'), { code: 'NOT_CONFIGURED' });
  const info = await t.sendMail({ from: cfg.email.from, to, subject, html, text, ...(cfg.email.replyTo ? { replyTo: cfg.email.replyTo } : {}), headers: { 'Auto-Submitted': 'auto-generated' } });
  return { messageId: info && info.messageId };
};
