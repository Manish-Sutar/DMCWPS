// Runs the REAL route modules (middleware included) without express: a tiny Router stub records routes, and call() executes the chain.
const Module = require('module'), env = require('./fakeEnv');
const routers = [];
const mkRouter = () => { const r = { mw: [], routes: [] };
  ['get', 'post', 'patch', 'put', 'delete'].forEach(m => { r[m] = (path, ...h) => { r.routes.push({ m: m.toUpperCase(), path, h }); return r; }; });
  r.use = (...h) => { r.mw.push(...h.filter(x => typeof x === 'function')); return r; }; routers.push(r); return r; };
const pass = () => (q, s, n) => n();
const expressStub = Object.assign(() => ({ use() {}, get() {}, set() {}, listen() {} }), { Router: mkRouter, json: pass });
const stubs = { express: expressStub, multer: Object.assign(() => ({ single: () => pass(), array: () => pass(), fields: () => pass() }), { memoryStorage: () => ({}), MulterError: class extends Error {} }), 'express-rate-limit': () => pass(), helmet: () => pass(), cors: () => pass(), dotenv: { config() {} },
  bcryptjs: { hashSync: () => 'h', hash: async () => 'h', compare: async () => true } };
exports.install = envOverrides => {
  env.install(envOverrides);
  const prev = Module._load;
  Module._load = function (request, parent, isMain) { return stubs[request] || prev.apply(this, arguments); };
  // jwt stub: the "token" IS the user id, so the real protect() middleware can be exercised
  const jwt = require('jsonwebtoken'); jwt.verify = t => { if (!t || t === 'bad') { const e = new Error('bad'); throw e; } return { id: t, exp: 9e9 }; }; jwt.sign = () => 'jwt';
};
const compile = p => { const keys = []; const re = new RegExp('^' + p.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '$'); return { re, keys }; };
exports.load = file => { routers.length = 0; delete require.cache[require.resolve('../../' + file)]; return require('../../' + file); };
exports.call = async (router, method, path, { token, body = {}, query = {}, file, headers = {} } = {}) => {
  for (const r of router.routes) {
    if (r.m !== method) continue; const { re, keys } = compile(r.path), m = re.exec(path); if (!m) continue;
    const req = { method, params: Object.fromEntries(keys.map((k, i) => [k, m[i + 1]])), body, query, file, ip: '203.0.113.7', headers: { authorization: token ? 'Bearer ' + token : '', ...headers }, get: h => (h.toLowerCase() === 'user-agent' ? 'TestBrowser/1.0' : headers[h]) };
    const out = { status: 200, body: undefined, headers: {} };
    const res = { status(c) { out.status = c; return this; }, json(b) { out.body = b; return this; }, set(h) { Object.assign(out.headers, h); return this; }, send(b) { out.body = b; return this; }, cookie() { return this; }, clearCookie() { return this; } };
    const chain = [...router.mw, ...r.h]; let i = 0, error = null; const pend = [];
    const next = e => { const p = (async () => { if (e) { error = e; return; } const f = chain[i++]; if (f && out.body === undefined && !error) await f(req, res, next); })(); pend.push(p); return p; };
    await next(); for (let n = 0; n < pend.length; n++) await pend[n];      // middleware may call next() without awaiting it: wait for the whole chain
    if (error) { out.status = error.status || 500; out.body = { message: error.message }; } return out;
  }
  throw new Error(`no route ${method} ${path}`);
};
