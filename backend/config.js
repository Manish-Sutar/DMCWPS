// Central, validated configuration. Everything comes from environment variables (see .env.example).
const bool = (v, d) => (v === undefined || v === '' ? d : /^(1|true|yes|on)$/i.test(String(v)));
const int = (v, d, min = -Infinity, max = Infinity) => { const n = parseInt(v, 10); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : d; };
const DEV_SECRET = 'dmwps-dev-only-secret-change-me';
// E-mail sender. EMAIL_PROVIDER=smtp (any transactional service: SendGrid, Amazon SES, Mailgun, Brevo, Postmark, your own server... on YOUR domain) or gmail.
// Default: smtp when SMTP_HOST is set, otherwise gmail (the original behaviour).
function emailCfg(env, gUser, gPass) {
  const warnings = [], host = (env.SMTP_HOST || '').trim(), brevoKey = (env.BREVO_API_KEY || '').trim(), resendKey = (env.RESEND_API_KEY || '').trim();
  const auto = brevoKey ? 'brevo' : resendKey ? 'resend' : host ? 'smtp' : 'gmail', wanted = String(env.EMAIL_PROVIDER || auto).trim().toLowerCase();
  const provider = ['smtp', 'gmail', 'brevo', 'resend'].includes(wanted) ? wanted : (warnings.push(`EMAIL_PROVIDER="${wanted}" is not supported (use brevo, resend, smtp or gmail); using ${auto}`), auto);
  const timeoutMs = int(env.EMAIL_TIMEOUT_MS, 15000, 3000, 60000), replyTo = (env.EMAIL_REPLY_TO || '').trim();
  // Hosts such as Render's FREE plan block outbound SMTP (ports 25/465/587). The HTTPS providers (brevo, resend) use port 443 and are not blocked.
  if (env.RENDER && (provider === 'smtp' || provider === 'gmail')) warnings.push('Running on Render: its FREE plan blocks outbound SMTP (ports 25, 465, 587), so e-mail (and every OTP code) will time out. Use EMAIL_PROVIDER=brevo (BREVO_API_KEY) or resend (RESEND_API_KEY), which send over HTTPS, or upgrade to a paid Render instance');
  if (provider === 'brevo' || provider === 'resend') {
    const key = provider === 'brevo' ? brevoKey : resendKey, from = (env.EMAIL_FROM || '').trim();
    if (!key) warnings.push(`EMAIL_PROVIDER=${provider} needs ${provider === 'brevo' ? 'BREVO_API_KEY' : 'RESEND_API_KEY'}`);
    if (!from) warnings.push(`EMAIL_PROVIDER=${provider} needs EMAIL_FROM, a sender address you have verified with ${provider === 'brevo' ? 'Brevo' : 'Resend'} (e.g. DMWPS <you@yourdomain.in>)`);
    return { provider, enabled: !!(key && from), user: '', pass: key, apiKey: key, host: provider === 'brevo' ? 'api.brevo.com' : 'api.resend.com', label: provider === 'brevo' ? 'Brevo (HTTPS API)' : 'Resend (HTTPS API)', from, replyTo, dkim: null, timeoutMs, warnings };
  }
  let dkim = null; const key = (env.EMAIL_DKIM_PRIVATE_KEY || '').replace(/\\n/g, '\n').trim(), keyFile = (env.EMAIL_DKIM_PRIVATE_KEY_FILE || '').trim();
  if (env.EMAIL_DKIM_DOMAIN && env.EMAIL_DKIM_SELECTOR && (key || keyFile)) dkim = { domainName: env.EMAIL_DKIM_DOMAIN.trim(), keySelector: env.EMAIL_DKIM_SELECTOR.trim(), privateKey: key || undefined, privateKeyFile: keyFile || undefined };
  else if (env.EMAIL_DKIM_DOMAIN || env.EMAIL_DKIM_SELECTOR || key || keyFile) warnings.push('DKIM signing needs EMAIL_DKIM_DOMAIN, EMAIL_DKIM_SELECTOR and EMAIL_DKIM_PRIVATE_KEY (or _FILE); it is NOT active');
  if (provider === 'gmail') return { provider, enabled: !!(gUser && gPass), user: gUser, pass: gPass, host: 'smtp.gmail.com', label: 'Gmail', from: env.EMAIL_FROM || (gUser ? `DMWPS Municipal Portal <${gUser}>` : ''), replyTo, dkim, timeoutMs, warnings };
  const port = int(env.SMTP_PORT, 587, 1, 65535), secure = /^(1|true|yes|on)$/i.test(String(env.SMTP_SECURE == null ? (port === 465) : env.SMTP_SECURE)), user = (env.SMTP_USER || '').trim(), pass = (env.SMTP_PASS || '').trim(), noAuth = /^(1|true|yes|on)$/i.test(String(env.SMTP_NO_AUTH || ''));
  const from = (env.EMAIL_FROM || '').trim();
  if (!host) warnings.push('EMAIL_PROVIDER=smtp needs SMTP_HOST');
  if (!from) warnings.push('EMAIL_PROVIDER=smtp needs EMAIL_FROM, an address on YOUR domain (e.g. DMWPS <no-reply@yourdomain.in>)');
  if (host && !noAuth && !(user && pass)) warnings.push('SMTP_USER / SMTP_PASS are missing (set SMTP_NO_AUTH=true only for a relay that trusts your server IP)');
  if (/@(gmail|yahoo|outlook|hotmail)\./i.test(from)) warnings.push('EMAIL_FROM uses a free-mail domain: mail relayed through another provider will fail SPF/DKIM/DMARC checks and land in spam. Use an address on your own domain');
  return { provider, enabled: !!(host && from && (noAuth || (user && pass))), user, pass, host, port, secure, noAuth, label: host, from, replyTo, dkim, timeoutMs, warnings };
}
function external(env) {
  const wanted = String(env.TRAFFIC_PROVIDER || 'mapbox').trim().toLowerCase(), warnings = [];
  const provider = ['mapbox', 'here'].includes(wanted) ? wanted : (warnings.push(`TRAFFIC_PROVIDER="${wanted}" is not supported (use mapbox or here); using mapbox`), 'mapbox');
  const weatherKey = (env.OPENWEATHER_API_KEY || '').trim(), mapboxToken = (env.MAPBOX_TOKEN || '').trim(), hereKey = (env.HERE_API_KEY || '').trim();
  const trafficKey = provider === 'here' ? hereKey : mapboxToken;
  return { dataSource: /^live$/i.test(String(env.DATA_SOURCE || '')) ? 'live' : 'simulator', weatherKey, mapboxToken, hereKey, trafficProvider: provider, trafficKey,
    // with no traffic key the system still has a value: a rush-hour / road-type estimate (lib/trafficEstimate.js)
    trafficEffective: trafficKey ? provider : 'estimate', warnings,
    ttlMs: int(env.CONDITIONS_TTL_MINUTES, 12, 10, 15) * 60000, budget: { weather: int(env.WEATHER_DAILY_BUDGET, 800, 10), traffic: int(env.TRAFFIC_DAILY_BUDGET, 3000, 10) }, timeoutMs: int(env.EXTERNAL_TIMEOUT_MS, 8000, 2000, 30000) };
}
function load(env = process.env) {
  const prod = env.NODE_ENV === 'production';
  const access = env.JWT_ACCESS_SECRET || env.JWT_SECRET || '', refresh = env.JWT_REFRESH_SECRET || env.JWT_SECRET || '';
  if (prod && (!access || !refresh || access === refresh)) throw new Error('In production set JWT_ACCESS_SECRET and JWT_REFRESH_SECRET (two different long random strings)');
  if (prod && (access.length < 32 || refresh.length < 32)) throw new Error('JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must each be at least 32 characters in production (generate one with: node -e "console.log(require(\'crypto\').randomBytes(48).toString(\'hex\'))")');
  const user = (env.GMAIL_USER || '').trim(), pass = (env.GMAIL_APP_PASSWORD || '').replace(/\s+/g, '');
  return {
    prod, appName: 'DMWPS - Municipal Complaint Portal', timezone: env.TIMEZONE || 'Asia/Kolkata',
    clientUrl: (env.CLIENT_URL || env.CLIENT_ORIGIN?.split(',')[0] || 'http://localhost:5173').trim().replace(/\/+$/, ''),
    origins: (env.CLIENT_ORIGIN || env.CLIENT_URL || 'http://localhost:5173,http://127.0.0.1:5173').split(',').map(s => s.trim().replace(/\/+$/, '')).filter(Boolean),
    supportText: env.SUPPORT_TEXT || 'Reply is not monitored. For help, sign in to the portal or contact your municipal help desk.',
    jwt: { accessSecret: access || DEV_SECRET + '-a', refreshSecret: refresh || DEV_SECRET + '-r', accessTtl: env.ACCESS_TOKEN_TTL || '15m', refreshDays: int(env.REFRESH_TOKEN_DAYS, 7, 1, 90) },
    email: emailCfg(env, user, pass),
    retry: { max: int(env.EMAIL_MAX_ATTEMPTS, 5, 1, 12), baseMs: int(env.EMAIL_RETRY_BASE_MS, 30000, 1000), maxMs: int(env.EMAIL_RETRY_MAX_MS, 3600000, 1000) },
    // Administrators sign in with password + a one-time code e-mailed to their account. Turn off ONLY as an emergency (e.g. e-mail is broken): ADMIN_LOGIN_OTP=false
    adminOtp: bool(env.ADMIN_LOGIN_OTP, true), loginHistoryDays: int(env.LOGIN_HISTORY_DAYS, 180, 7, 3650),
    otp: { ttlMs: int(env.OTP_TTL_MINUTES, 10, 1, 60) * 60000, cooldownMs: int(env.OTP_RESEND_COOLDOWN_SECONDS, 60, 5, 600) * 1000, maxAttempts: int(env.OTP_MAX_ATTEMPTS, 5, 1, 10) },
    lockout: { maxFailures: int(env.LOGIN_MAX_FAILURES, 5, 3, 20), lockMs: int(env.LOGIN_LOCK_MINUTES, 15, 1, 1440) * 60000 },
    // Rejection / reopening policy. Nothing is promised to citizens unless it is switched on here.
    policy: { allowResubmission: bool(env.ALLOW_RESUBMISSION, true), appealsEnabled: bool(env.APPEALS_ENABLED, false),
      appealText: (env.APPEAL_POLICY_TEXT || '').trim(), reopenWindowDays: int(env.REOPEN_WINDOW_DAYS, 14, 0, 365), appealWindowDays: int(env.APPEAL_WINDOW_DAYS, 14, 1, 365), autoCloseDays: int(env.AUTO_CLOSE_DAYS, 7, 0, 365),
      showOfficerName: bool(env.SHOW_OFFICER_NAME, true) },
    sla: { Critical: int(env.SLA_CRITICAL_HOURS, 4, 1), High: int(env.SLA_HIGH_HOURS, 24, 1), Medium: int(env.SLA_MEDIUM_HOURS, 72, 1), Low: int(env.SLA_LOW_HOURS, 168, 1) },
    pollMs: int(env.CLIENT_POLL_MS, 10000, 3000, 120000),
    jobs: { enabled: bool(env.BACKGROUND_JOBS, true), slaEscalation: bool(env.SLA_AUTO_ESCALATION, true), escalationStep2Hours: int(env.ESCALATION_STEP2_HOURS, 24, 1, 720) },
    // Priority engine: external data (rain forecast + traffic) is fetched slowly per ~3 km map cell and cached; the engine re-scores from the cache.
    privacy: { controller: (env.PRIVACY_CONTROLLER_NAME || 'The Municipal Corporation').trim(), contactEmail: (env.PRIVACY_CONTACT_EMAIL || '').trim(), grievanceOfficer: (env.GRIEVANCE_OFFICER || '').trim() },
    monitoring: { webhook: (env.ERROR_WEBHOOK_URL || '').trim(), dsn: (env.SENTRY_DSN || '').trim(), env: env.APP_ENV || env.NODE_ENV || 'development' },
    external: external(env),
    priority: { tickMs: int(env.PRIORITY_TICK_MS, 10000, 3000, 300000), fullPassEvery: int(env.PRIORITY_FULL_PASS_TICKS, 6, 1, 60), minDelta: int(env.PRIORITY_MIN_DELTA, 5, 1, 30), hysteresis: 2 },
  };
}
module.exports = load();
module.exports.load = load;
