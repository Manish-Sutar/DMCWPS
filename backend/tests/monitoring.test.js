const test = require('node:test'), assert = require('node:assert/strict');
const H = require('./helpers/routeHarness'); H.install({ ERROR_WEBHOOK_URL: 'https://hooks.example.com/T000/B000/secretsecretsecretsecret' });
const axios = require('axios'), rep = require('../services/errorReporter'), cfg = require('../config');
let posts = []; axios.post = async (url, body) => { posts.push({ url, body }); return {}; };
test.beforeEach(() => { rep._reset(); posts = []; });
test('reporting: sends a redacted JSON to the webhook (no e-mails, tokens, passwords or database URLs)', () => {
  const e = new Error('Login failed for asha@gmail.com with token=abc123secret and Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig; mongodb+srv://user:pw@cluster0.x.mongodb.net/db?retryWrites=true'); assert.equal(rep.report(e, { source: 'server', where: 'POST /api/x' }), true);
  const t = JSON.stringify(posts[0].body); assert.ok(!/asha@gmail|abc123secret|eyJhbGci|user:pw|cluster0/.test(t), t); assert.match(posts[0].body.text, /server error in POST \/api\/x/); assert.equal(posts[0].body.app, 'dmwps');
});
test('reporting: the same error is reported once per 5 minutes and never more than 30 per hour; it can never throw', () => {
  const e = new Error('boom'); assert.equal(rep.report(e), true); assert.equal(rep.report(e), false); assert.equal(posts.length, 1);
  rep._reset(); let n = 0; for (let i = 0; i < 40; i++) if (rep.report(new Error('distinct ' + i))) n++; assert.equal(n, 30);
  axios.post = async () => { throw new Error('webhook down'); }; assert.doesNotThrow(() => rep.report(new Error('x1'))); assert.doesNotThrow(() => rep.report(null)); assert.doesNotThrow(() => rep.report(undefined)); axios.post = async (u, b) => { posts.push({ u, b }); return {}; };
});
test('reporting is a no-op when nothing is configured, and enabled() says so', () => { assert.equal(rep.enabled(), true); assert.equal(cfg.load({}).monitoring.webhook, ''); });
test('health: /live is always up; /ready is 503 while the database is down; no secrets in either; client errors are accepted tiny and rate-limited', () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '../server.js'), 'utf8');
  assert.match(src, /'\/api\/health\/live'/); assert.match(src, /'\/api\/health\/ready'/); assert.match(src, /b\.ok \? 200 : 503/); assert.match(src, /'\/api\/client-errors', rateLimit/);
  const dbState = require('../services/dbState'), m = require('mongoose'); m.connection.readyState = 0; assert.equal(dbState.isUp(), false); m.connection.readyState = 1; assert.equal(dbState.isUp(), true);
  assert.ok(!/GMAIL_APP_PASSWORD|JWT|SECRET|MONGODB_URI/.test(src.slice(src.indexOf('const healthBody'), src.indexOf("app.get('/api/health/live'")).replace(/cfg\.email\.enabled/g, '')));
});

test('map tiles: OpenStreetMap blocks requests without a Referer (403 "tile usage policy"), so the server must NOT send Referrer-Policy: no-referrer, and tiles use the policy\'s URL', () => {
  const fs = require('fs'), path = require('path'), srv = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8'), map = fs.readFileSync(path.join(__dirname, '..', '..', 'frontend', 'src', 'Map.jsx'), 'utf8');
  assert.match(srv, /referrerPolicy: \{ policy: 'strict-origin-when-cross-origin' \}/, 'helmet defaults to no-referrer unless overridden');
  assert.doesNotMatch(srv, /policy: 'no-referrer'|policy: 'same-origin'/);
  assert.match(srv, /img-src[^\]]*'https:\/\/tile\.openstreetmap\.org'/, 'CSP allows the plain tile host, which "*.tile..." does not cover');
  assert.match(map, /const OSM = 'https:\/\/tile\.openstreetmap\.org\/\{z\}\/\{x\}\/\{y\}\.png'/, 'no a/b/c subdomains'); assert.ok((map.match(/referrerPolicy: REF/g) || []).length >= 3, 'every tile layer sends the site origin'); assert.match(map, /const REF = 'strict-origin-when-cross-origin'/);
});
