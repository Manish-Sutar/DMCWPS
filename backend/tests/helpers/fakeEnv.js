// Tests must NEVER append to the real research dataset (dataset/live_data.csv): log to a throw-away file instead.
process.env.LIVE_DATA_FILE = process.env.LIVE_DATA_FILE || require('path').join(require('os').tmpdir(), `dmwps-test-live-${process.pid}.csv`);
// Test harness: replaces mongoose models and third-party packages (which cannot be installed offline) with small in-memory fakes,
// so the REAL lifecycle / notification / outbox code runs end-to-end. This is NOT a MongoDB test: it checks our logic, not the database driver.
const Module = require('module'), path = require('path');
let n = 0; const nid = () => 'id' + (++n).toString().padStart(4, '0');
const clone = o => (o === undefined ? undefined : JSON.parse(JSON.stringify(o, function (k, v) { const raw = this[k]; return raw instanceof Date ? { $d: raw.toISOString() } : v; }), (k, v) => (v && v.$d ? new Date(v.$d) : v)));
const get = (o, p) => p.split('.').reduce((a, k) => (a == null ? undefined : a[k]), o);
const setPath = (o, p, v) => { const ks = p.split('.'); let t = o; ks.slice(0, -1).forEach(k => { t = t[k] = t[k] || {}; }); t[ks[ks.length - 1]] = v; };
const eq = (a, b) => (a instanceof Date && b instanceof Date ? a.getTime() === b.getTime() : String(a) === String(b));
function matches(doc, f) {
  return Object.entries(f || {}).every(([k, cond]) => {
    if (k === '$or') return cond.some(c => matches(doc, c));
    const v = get(doc, k);
    if (cond && typeof cond === 'object' && !(cond instanceof Date) && !Array.isArray(cond) && Object.keys(cond).some(x => x.startsWith('$'))) {
      return Object.entries(cond).every(([op, x]) => op === '$exists' ? (x ? v !== undefined && v !== null : v === undefined || v === null) : op === '$in' ? x.some(y => eq(y, v)) : op === '$nin' ? !x.some(y => eq(y, v))
        : op === '$ne' ? !eq(v, x) : op === '$lt' ? v < x : op === '$lte' ? v <= x : op === '$gt' ? v > x : op === '$gte' ? v >= x : true);
    }
    if (k.endsWith('.0') && cond && cond.$exists) return Array.isArray(get(doc, k.slice(0, -2))) && get(doc, k.slice(0, -2)).length > 0;
    return cond === null ? v == null : eq(v, cond);
  });
}
class Query { constructor(fn) { this.fn = fn; } select() { return this; } sort() { return this; } limit() { return this; } skip() { return this; } populate() { return this; } lean() { return this; }
  then(a, b) { return Promise.resolve().then(this.fn).then(a, b); } catch(b) { return this.then(undefined, b); } }
class Coll {
  constructor(name, unique = []) { this.name = name; this.unique = unique; this.docs = []; this.failNextCreate = 0; }
  reset() { this.docs = []; this.failNextCreate = 0; }
  _insert(d) {
    for (const keys of this.unique) if (this.docs.some(x => keys.every(k => get(x, k) !== undefined && eq(get(x, k), get(d, k))))) throw Object.assign(new Error('E11000 duplicate key ' + this.name), { code: 11000 });
    const doc = clone(d); doc._id = doc._id || nid(); this.docs.push(doc); return doc;
  }
  async create(d) { if (this.failNextCreate > 0) { this.failNextCreate--; throw new Error('simulated database failure'); } return clone(this._insert(d)); }
  // Real Mongoose documents have save() / deleteOne(); give the fake documents the same two instance methods.
  _attach(stored) { if (!stored) return null; const d = clone(stored);
    Object.defineProperty(d, 'save', { enumerable: false, value: async () => { Object.assign(stored, clone(d)); return d; } });
    Object.defineProperty(d, 'deleteOne', { enumerable: false, value: async () => { this.docs = this.docs.filter(x => x !== stored); } }); return d; }
  findById(id) { return new Query(() => this._attach(this.docs.find(d => eq(d._id, id)))); }
  findOne(f) { return new Query(() => this._attach(this.docs.find(d => matches(d, f)))); }
  find(f) { return new Query(() => this.docs.filter(d => matches(d, f)).map(clone)); }
  exists(f) { return new Query(() => (this.docs.some(d => matches(d, f)) ? { _id: 1 } : null)); }
  countDocuments(f) { return new Query(() => this.docs.filter(d => matches(d, f)).length); }
  deleteOne(f) { return new Query(() => { const i = this.docs.findIndex(d => matches(d, f || {})); if (i >= 0) this.docs.splice(i, 1); return { deletedCount: i >= 0 ? 1 : 0 }; }); }
  deleteMany(f) { return new Query(() => { this.docs = this.docs.filter(d => !matches(d, f || {})); }); }
  _apply(doc, u, inserting) {
    for (const [op, body] of Object.entries(u)) for (const [k, v] of Object.entries(body)) {
      if (op === '$set') setPath(doc, k, clone(v)); else if (op === '$setOnInsert') { if (inserting) setPath(doc, k, clone(v)); }
      else if (op === '$inc') setPath(doc, k, (get(doc, k) || 0) + v);
      else if (op === '$push') { const arr = get(doc, k) || []; (v && v.$each ? v.$each : [v]).forEach(x => arr.push(clone(x))); setPath(doc, k, v && v.$slice ? arr.slice(v.$slice) : arr); }
      else if (op === '$pull') { setPath(doc, k, (get(doc, k) || []).filter(x => !matches(x, v))); }
    }
  }
  updateOne(f, u, o = {}) { return new Query(() => {
    let d = this.docs.find(x => matches(x, f)), up = null;
    if (!d && o.upsert) { const base = {}; Object.entries(f).forEach(([k, v]) => { if (!k.startsWith('$') && (typeof v !== 'object' || v === null)) setPath(base, k, v); }); d = this._insert(base); up = d._id; this._apply(d, u, true); return { matchedCount: 0, modifiedCount: 0, upsertedCount: 1, upsertedId: up }; }
    if (!d) return { matchedCount: 0, modifiedCount: 0, upsertedCount: 0 };
    this._apply(d, u, false); return { matchedCount: 1, modifiedCount: 1, upsertedCount: 0 }; }); }
  updateMany(f, u) { return new Query(() => { const t = this.docs.filter(x => matches(x, f)); t.forEach(d => this._apply(d, u, false)); return { modifiedCount: t.length }; }); }
  findOneAndUpdate(f, u, o = {}) { return new Query(() => {
    let d = this.docs.find(x => matches(x, f));
    if (!d && o.upsert) { const base = {}; Object.entries(f).forEach(([k, v]) => { if (!k.startsWith('$') && (typeof v !== 'object' || v === null)) setPath(base, k, v); }); d = this._insert(base); this._apply(d, u, true); return clone(d); }
    if (!d) return null; const before = clone(d); this._apply(d, u, false); return clone(o.new ? d : before); }); }
}
const colls = {};
const def = (name, unique) => (colls[name] = new Coll(name, unique));
def('Complaint', [['referenceNo']]); def('ComplaintEvent', [['dedupeKey']]); def('Notification', [['event', 'user']]); def('EmailOutbox', [['dedupeKey']]);
def('User', [['email']]); def('Work'); def('Feedback', [['complaint', 'citizen']]); def('Counter'); def('Setting'); def('Otp'); def('RefreshToken'); def('Prediction'); def('StaffAlert'); def('LoginEvent'); def('BreachIncident'); def('Support', [['complaint', 'user']]); def('Appeal', [['complaint']]);
const FILES = { Complaint: 'Complaint', ComplaintEvent: 'ComplaintEvent', Notification: 'Notification', EmailOutbox: 'EmailOutbox', User: 'User', MunicipalWork: 'Work', Feedback: 'Feedback', Counter: 'Counter', Setting: 'Setting', Otp: 'Otp', RefreshToken: 'RefreshToken', Prediction: 'Prediction', StaffAlert: 'StaffAlert', Support: 'Support', Appeal: 'Appeal', LoginEvent: 'LoginEvent', BreachIncident: 'BreachIncident' };
// nodemailer fake: transport.sendMail() follows a script so retry behaviour can be tested
const mail = { sent: [], failures: 0, calls: 0 };
const stubs = {
  nodemailer: { createTransport: () => ({ sendMail: async m => { mail.calls++; if (mail.failures > 0) { mail.failures--; const e = new Error('Invalid login: 535 5.7.8 secret-token-value-123456789012345 rejected for user@example.com'); e.code = 'EAUTH'; throw e; } mail.sent.push(m); return { messageId: '<m' + mail.sent.length + '@test>' }; } }) },
  cloudinary: { v2: { config() {}, uploader: { upload_stream: (o, cb) => ({ end: () => cb(null, { secure_url: 'https://res.cloudinary.com/x/image/upload/v1/p.jpg', public_id: 'dmwps/p' }) }), destroy: async () => ({}) } } },
  jsonwebtoken: { sign: () => 'jwt', verify: () => ({ id: 'x', exp: 9e9 }) }, axios: {}, mongoose: { Schema: class {}, model: () => ({}), isValidObjectId: v => typeof v === 'string' && v.length > 0, connection: { readyState: 1 } },
};
const orig = Module._load;
exports.install = (env = {}) => {
  Object.assign(process.env, { GMAIL_USER: 'portal@example.com', GMAIL_APP_PASSWORD: 'abcd efgh ijkl mnop', CLIENT_URL: 'http://localhost:5173', EMAIL_RETRY_BASE_MS: '1000', EMAIL_MAX_ATTEMPTS: '3', NODE_ENV: 'test', ...env });
  Module._load = function (request, parent, isMain) {
    if (stubs[request]) return stubs[request];
    if (request === 'socket.io') return { Server: class {} };
    const full = Module._resolveFilename(request, parent, isMain).replace(/\\/g, '/');
    const m = full.match(/\/models\/(\w+)\.js$/); if (m && FILES[m[1]]) return colls[FILES[m[1]]];
    return orig.apply(this, arguments);
  };
  for (const k of Object.keys(require.cache)) if (k.includes('/backend/') && !k.includes('/tests/')) delete require.cache[k];
};
exports.colls = colls; exports.mail = mail;
exports.resetAll = () => { Object.values(colls).forEach(c => c.reset()); mail.sent.length = 0; mail.failures = 0; mail.calls = 0; n = 0; };
exports.seedComplaint = (over = {}) => colls.Complaint._insert({ referenceNo: 'DMWPS-2026-000001', citizen: 'citizen1', workType: 'Road Damage', address: 'College Road', status: 'Pending', createdAt: new Date(), description: 'Big pothole', rev: 0, activity: [], pendingEvents: [], ...over });
exports.seedUser = (o) => colls.User._insert({ status: 'active', emailVerified: true, notificationPrefs: { emailOptionalUpdates: true }, ...o });
