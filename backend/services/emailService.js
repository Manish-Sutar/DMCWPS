
const cfg = require('../config');
let transport = null;

const getTransport = () => {
  if (!cfg.email.enabled || cfg.email.provider === 'resend') return null;

  if (!transport) {
    const nodemailer = require('nodemailer');
    transport = nodemailer.createTransport(exports.transportOptions());
  }

  return transport;
};

// Existing SMTP/Gmail transport options
exports.transportOptions = (e = cfg.email) => {
  const base = {
    connectionTimeout: e.timeoutMs,
    greetingTimeout: e.timeoutMs,
    socketTimeout: e.timeoutMs
  };

  const o = e.provider === 'gmail'
    ? {
        service: 'gmail',
        auth: { user: e.user, pass: e.pass },
        ...base
      }
    : {
        host: e.host,
        port: e.port,
        secure: e.secure,
        requireTLS: !e.secure,
        tls: { minVersion: 'TLSv1.2' },
        ...(e.noAuth ? {} : { auth: { user: e.user, pass: e.pass } }),
        ...base
      };

  if (e.dkim) {
    o.dkim = {
      domainName: e.dkim.domainName,
      keySelector: e.dkim.keySelector,
      ...(e.dkim.privateKey
        ? { privateKey: e.dkim.privateKey }
        : { privateKey: require('fs').readFileSync(e.dkim.privateKeyFile, 'utf8') })
    };
  }

  return o;
};

exports.info = () => ({
  provider: cfg.email.provider,
  label: cfg.email.label,
  configured: cfg.email.enabled,
  from: cfg.email.from,
  replyTo: cfg.email.replyTo || null,
  dkim: !!cfg.email.dkim,
  warnings: cfg.email.warnings
});

exports.enabled = () => cfg.email.enabled;

// Hide credentials and personal details from logs.
exports.sanitizeError = e => {
  let msg = String((e && e.message) || e || 'unknown error')
    .replace(/[A-Za-z0-9+/=_-]{20,}/g, '***')
    .replace(/[\w.+-]+@[\w.-]+/g, '<email>');

  if (cfg.email.pass) msg = msg.split(cfg.email.pass).join('***');
  if (cfg.email.apiKey) msg = msg.split(cfg.email.apiKey).join('***');

  return `${(e && (e.code || e.responseCode)) || 'ERROR'}: ${msg}`.slice(0, 240);
};

exports.send = async ({ to, subject, html, text }) => {
  // Resend sends emails through HTTPS API, not SMTP.
  if (cfg.email.provider === 'resend') {
    if (!cfg.email.enabled) {
      throw Object.assign(
        new Error('Resend is not configured. Set RESEND_API_KEY and EMAIL_PROVIDER=resend.'),
        { code: 'NOT_CONFIGURED' }
      );
    }

    const axios = require('axios');

    const response = await axios.post(
      'https://api.resend.com/emails',
      {
        from: cfg.email.from,
        to: [to],
        subject,
        html,
        text,
        ...(cfg.email.replyTo ? { reply_to: cfg.email.replyTo } : {}),
        headers: { 'Auto-Submitted': 'auto-generated' }
      },
      {
        headers: {
          Authorization: `Bearer ${cfg.email.apiKey}`,
          'Content-Type': 'application/json'
        },
        timeout: cfg.email.timeoutMs
      }
    );

    return { messageId: response.data && response.data.id };
  }

  // Keep existing SMTP/Gmail delivery support.
  const t = getTransport();

  if (!t) {
    throw Object.assign(
      new Error('Email is not configured. Check EMAIL_PROVIDER and email environment variables.'),
      { code: 'NOT_CONFIGURED' }
    );
  }

  const info = await t.sendMail({
    from: cfg.email.from,
    to,
    subject,
    html,
    text,
    ...(cfg.email.replyTo ? { replyTo: cfg.email.replyTo } : {}),
    headers: { 'Auto-Submitted': 'auto-generated' }
  });

  return { messageId: info && info.messageId };
};
