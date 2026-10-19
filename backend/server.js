require('dotenv').config();
const http = require('http'), express = require('express'), cors = require('cors'), helmet = require('helmet'), multer = require('multer'), mongoose = require('mongoose');
const cfg = require('./config'), User = require('./models/User'), ml = require('./utils/ml'), settings = require('./services/settings'), wrap = require('./utils/wrap');
const app = express();
if (cfg.prod) app.set('trust proxy', 1);                           // behind a reverse proxy the rate limiter must see the real client IP
// The page itself is served by this server too (single free service), so the security headers apply to it: allow only what the app really loads.
// referrerPolicy: helmet's default is "no-referrer", which stops the browser telling OpenStreetMap which site a map tile request comes from.
// OpenStreetMap's tile servers then answer 403 "Access blocked: App is not following the tile usage policy". Sending the site's address (origin only) fixes it.
app.use(helmet({ referrerPolicy: { policy: 'strict-origin-when-cross-origin' }, contentSecurityPolicy: { useDefaults: true, directives: {
  'img-src': ["'self'", 'data:', 'blob:', 'https://res.cloudinary.com', 'https://tile.openstreetmap.org', 'https://*.tile.openstreetmap.org', 'https://server.arcgisonline.com'],   // photos (Cloudinary) and map tiles
  'connect-src': ["'self'", 'wss:'] } } }));
app.use(cors({ origin: (o, cb) => cb(null, !o || cfg.origins.includes(o.replace(/\/+$/, ''))), credentials: true }));
app.use(express.json({ limit: '100kb' }));
app.use('/api/auth', require('./routes/auth'));
app.use('/api/complaints', require('./routes/complaints'));
app.use('/api/notifications', require('./routes/notifications'));
app.use('/api/dashboard', require('./routes/dashboard'));
app.use('/api/work', require('./routes/work'));
app.use('/api/admin', require('./routes/admin'));
app.get('/api/config', wrap(async (req, res) => res.json({ pollMs: cfg.pollMs, dataSource: (await settings.getPriority()).dataSource, sla: await settings.getSla(), languages: ['en', 'hi', 'mr'],
  policy: { allowResubmission: cfg.policy.allowResubmission, appealsEnabled: cfg.policy.appealsEnabled, reopenWindowDays: cfg.policy.reopenWindowDays } })));
const dbState = require('./services/dbState'), errors = require('./services/errorReporter'), pkg = require('./package.json'), rateLimit = require('express-rate-limit');
// Uptime checks. /live = the process is running (never touches the database); /ready = it can really serve requests (503 while MongoDB is down).
// Point an uptime monitor (UptimeRobot, Better Stack, a load balancer) at /api/health/ready. No secrets are exposed.
app.get('/api/privacy-notice', wrap(async (req, res) => res.set('Cache-Control', 'public, max-age=300').json(require('./lib/privacy').notice(cfg, await settings.getRetention()))));
const startedAt = Date.now();
const healthBody = () => { const up = dbState.isUp(), d = dbState.status(); return { ok: up, status: up ? 'ready' : 'degraded', version: pkg.version, uptimeSec: Math.round((Date.now() - startedAt) / 1000), database: up ? 'connected' : 'disconnected', databaseDownSince: d.downSince, ml: { available: ml.state.available, disabled: ml.disabled() }, email: { configured: cfg.email.enabled }, monitoring: { errorReporting: errors.enabled() } }; };
app.get('/api/health/live', (_, res) => res.set('Cache-Control', 'no-store').json({ ok: true, status: 'live', version: pkg.version, uptimeSec: Math.round((Date.now() - startedAt) / 1000) }));
app.get('/api/health/ready', (_, res) => { const b = healthBody(); res.set('Cache-Control', 'no-store').status(b.ok ? 200 : 503).json(b); });
// Public health used by the admin Health page banner (kept for compatibility): same data, 503 while the database is down.
app.get('/api/health', (_, res) => { const b = healthBody(); res.set('Cache-Control', 'no-store').status(b.ok ? 200 : 503).json(b); });
// Browser errors (React crashes, uncaught errors) are forwarded to the same hook. Tiny, rate-limited, never trusted.
app.post('/api/client-errors', rateLimit({ windowMs: 60000, limit: 10, standardHeaders: true, legacyHeaders: false, message: { message: 'Too many reports' } }), (req, res) => {
  const b = req.body || {}, str = (v, n) => (typeof v === 'string' ? v.slice(0, n) : ''); const e = new Error(str(b.message, 300) || 'Client error'); e.name = str(b.name, 60) || 'ClientError'; e.stack = str(b.stack, 1500);
  errors.report(e, { source: 'browser', where: str(b.page, 120).replace(/[?#].*$/, '') }); res.status(204).end();
});
// Serve the built frontend (frontend/dist) when it exists: ONE service, same origin, so cookies and Socket.IO just work. SERVE_FRONTEND=false turns it off.
const path = require('path'), fs = require('fs'), DIST = path.join(__dirname, '..', 'frontend', 'dist');
if (process.env.SERVE_FRONTEND !== 'false' && fs.existsSync(path.join(DIST, 'index.html'))) {
  app.use(express.static(DIST, { index: false, setHeaders: (res, p) => res.setHeader('Cache-Control', /[\\/]assets[\\/]/.test(p) ? 'public, max-age=31536000, immutable' : 'no-cache') }));
  app.get(/^\/(?!api\/|socket\.io\/).*/, (req, res) => res.set('Cache-Control', 'no-cache').sendFile(path.join(DIST, 'index.html')));
  console.log('[Web] serving the built frontend from', DIST);
}
app.use((err, req, res, next) => {
  if (err instanceof multer.MulterError) return res.status(400).json({ message: err.code === 'LIMIT_FILE_SIZE' ? 'Image must be smaller than 5 MB' : 'Invalid upload: ' + err.message });
  if (err.name === 'ValidationError' || err.name === 'CastError') return res.status(400).json({ message: err.message });
  if (err.type === 'entity.too.large') return res.status(413).json({ message: 'Request is too large' });
  if (err.type === 'entity.parse.failed') return res.status(400).json({ message: 'Invalid JSON' });
  const status = err.status && err.status >= 400 && err.status < 600 ? err.status : 500;
  if (status >= 500) { console.error(err); errors.report(err, { source: 'server', where: `${req.method} ${String(req.path).replace(/[0-9a-f]{24}/g, ':id')}`, status }); }
  res.status(status).json({ message: status === 500 && cfg.prod ? 'Server error' : err.message });
});

async function connect() {
  const uri = process.env.MONGO_URI || process.env.MONGODB_URI || 'mongodb://localhost:27017/dmwps';
  try { await mongoose.connect(uri, { serverSelectionTimeoutMS: cfg.prod ? 15000 : 2500 }); console.log('MongoDB connected'); }   // production: Atlas can need several seconds on a cold start (a short timeout would stop the server)
  catch (e) {
    if (cfg.prod) { console.error('Could not connect to MongoDB:', e.message); process.exit(1); }
    console.log('MongoDB not reachable -> starting in-memory database (data resets on restart)');
    try { const { MongoMemoryServer } = require('mongodb-memory-server'); const mem = await MongoMemoryServer.create(); await mongoose.connect(mem.getUri('dmwps')); }
    catch (err) { console.error('\nCould not start any database. Install MongoDB Community locally, or set MONGO_URI in backend/.env to a MongoDB Atlas connection string.\n', err.message); process.exit(1); }
  }
}
(async () => {
  errors.installProcessHandlers();
  await connect();
  if (cfg.adminOtp && cfg.prod && !cfg.email.enabled) console.warn('[Config] ADMIN_LOGIN_OTP is on but e-mail is NOT configured: administrators cannot sign in. Configure e-mail, or (emergency only) set ADMIN_LOGIN_OTP=false.');
  dbState.watch();                                                  // print one message when MongoDB drops and one when it returns; background jobs pause meanwhile
  await mongoose.syncIndexes().catch(e => console.warn('Index sync warning:', e.message));
  // No demo accounts and no demo complaints are ever created. Anything left over from older versions is removed here.
  await require('./services/demoCleanup').run().catch(e => console.warn('[Cleanup] could not finish:', e.message));
  if (!(await User.exists({ role: 'admin' }))) {
    const ae = (process.env.ADMIN_EMAIL || '').trim().toLowerCase(), ap = process.env.ADMIN_PASSWORD || '';
    if (ae && ap.length >= 8 && !require('./lib/emailControl').isPlaceholder(ae)) {   // optional first-admin bootstrap from backend/.env
      await User.create({ name: process.env.ADMIN_NAME || 'Administrator', email: ae, password: await require('bcryptjs').hash(ap, 10), role: 'admin', department: 'Administration', emailVerified: true });
      console.log(`Administrator created from ADMIN_EMAIL: ${ae}  (remove ADMIN_PASSWORD from .env now)`);
    } else console.warn('No administrator exists yet. Create the first one with:  npm run create-admin -- you@example.com "Your Name" "StrongPassword1"   (or set ADMIN_EMAIL / ADMIN_PASSWORD in backend/.env)');
  }
  const server = http.createServer(app), port = process.env.PORT || 5000;
  require('./services/socket').init(server, User);
  server.listen(port, () => {
    console.log(`DMWPS API on http://localhost:${port}`);
    cfg.email.warnings.forEach(w => console.warn('[Email]', w));
    cfg.email.enabled ? console.log(`[Email] ${cfg.email.provider === 'gmail' ? 'Gmail' : 'SMTP ' + cfg.email.host + ':' + cfg.email.port} configured; sending as ${String(cfg.email.from).replace(/^.*</, '<').replace(/^([^<])/, '$1')}${cfg.email.dkim ? '; DKIM signing on' : ''}`) : console.warn('[Email] NOT configured (EMAIL_PROVIDER / SMTP_* or GMAIL_*): notifications are saved and shown in the portal, e-mails wait in the queue' + (cfg.prod ? '' : '; OTP codes are printed here in development'));
    require('./utils/cloudinary').configured() || console.warn('[Cloudinary] not configured - complaints with photos will be rejected until CLOUDINARY_* are set in backend/.env');
    ml.probe().then(ok => ok || console.warn('[ML] not reachable yet - fallback scoring is active; it switches to ML automatically once the service is up'));
    require('./services/jobs').start();
    require('./services/priorityEngine').start();
  });
  const stop = sig => () => { console.log(`${sig} received, shutting down`); server.close(() => mongoose.disconnect().finally(() => process.exit(0))); setTimeout(() => process.exit(1), 8000).unref(); };
  process.on('SIGINT', stop('SIGINT')); process.on('SIGTERM', stop('SIGTERM'));
})();
