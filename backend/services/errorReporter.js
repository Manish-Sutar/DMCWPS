// Error reporting hook. Every unexpected error goes to the console AND (optionally) to:
//   * ERROR_WEBHOOK_URL : a JSON POST (Slack/Discord/Teams "incoming webhook", your own collector, a Zapier/Make hook...)
//   * SENTRY_DSN        : Sentry, if the optional package "@sentry/node" is installed (npm i @sentry/node)
// Safe by design: messages are redacted (e-mails, tokens, long secrets), identical errors are reported at most once per 5 minutes, at most 30 reports per hour,
// reporting can never throw, and it never blocks a request.
const axios = require('axios'), cfg = require('../config');
const seen = new Map(); let hour = { at: 0, n: 0 }, sentry = null, sentryTried = false, webhookDownLogged = false;
const redact = t => String(t == null ? '' : t).replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer ***').replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '<email>').replace(/\b(?:key|token|secret|password|pass|appid|apikey|access_token)=[^&\s"']+/gi, '$1=***').replace(/[A-Za-z0-9+/_=-]{32,}/g, '***').replace(/mongodb(\+srv)?:\/\/[^\s"']+/gi, 'mongodb://***').slice(0, 2000);
exports.redact = redact;
exports.fingerprint = e => `${(e && e.name) || 'Error'}|${String((e && e.message) || e).slice(0, 80)}|${String((e && e.stack) || '').split('\n')[1] || ''}`.trim();
const settings = () => cfg.monitoring || { webhook: process.env.ERROR_WEBHOOK_URL || '', dsn: process.env.SENTRY_DSN || '', env: process.env.NODE_ENV || 'development' };
exports.enabled = () => { const m = settings(); return !!(m.webhook || m.dsn); };
exports.report = (err, ctx = {}) => {
  try {
    const now = Date.now(), fp = exports.fingerprint(err), last = seen.get(fp);
    if (seen.size > 500) seen.clear();
    if (last && now - last < 5 * 60000) return false;                        // same error again: already reported
    if (now - hour.at > 3600000) hour = { at: now, n: 0 }; if (hour.n >= 30) return false; hour.n++; seen.set(fp, now);
    const m = settings(), payload = { app: 'dmwps', env: m.env, at: new Date(now).toISOString(), source: ctx.source || 'server', where: ctx.where || null, name: (err && err.name) || 'Error', message: redact(err && err.message || err), stack: redact(err && err.stack).split('\n').slice(0, 8).join('\n'), status: ctx.status || null };
    if (m.webhook) axios.post(m.webhook, { text: `[${payload.env}] ${payload.source} error${payload.where ? ' in ' + payload.where : ''}: ${payload.name}: ${payload.message}`, ...payload }, { timeout: 5000 })
      .then(() => { webhookDownLogged = false; }).catch(e => { if (!webhookDownLogged) { webhookDownLogged = true; console.warn('[Monitoring] error webhook not reachable:', redact(e.message)); } });
    if (m.dsn) {
      if (!sentry && !sentryTried) { sentryTried = true; try { sentry = require('@sentry/node'); sentry.init({ dsn: m.dsn, environment: m.env }); } catch (e) { console.warn('[Monitoring] SENTRY_DSN is set but the package "@sentry/node" is not installed (npm i @sentry/node). Continuing without Sentry.'); } }
      if (sentry) sentry.captureException(err instanceof Error ? err : new Error(payload.message));
    }
    return true;
  } catch (e) { return false; }
};
exports._reset = () => { seen.clear(); hour = { at: 0, n: 0 }; };
exports.installProcessHandlers = () => {
  process.on('unhandledRejection', r => { console.error('[unhandledRejection]', r); exports.report(r instanceof Error ? r : new Error(String(r)), { source: 'server', where: 'unhandledRejection' }); });
  process.on('uncaughtException', e => { console.error('[uncaughtException]', e); exports.report(e, { source: 'server', where: 'uncaughtException' }); setTimeout(() => process.exit(1), 1500).unref(); });   // state is unknown after this: exit and let the process manager restart us
};
