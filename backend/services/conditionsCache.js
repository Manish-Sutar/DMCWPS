// Cache of rain forecast + traffic per ~3 km map cell. APIs are called slowly (one call per cell per provider every CONDITIONS_TTL_MINUTES, 10-15),
// never per complaint and never from the 10-second re-score. If a provider fails, the last known value is kept and flagged as stale.
const axios = require('axios'), cfg = require('../config'), geo = require('../lib/geo'), prov = require('../lib/providers');
const cells = new Map(), W = 'weather', T = 'traffic';
const health = { [W]: { up: null, since: null, lastError: null, lastOkAt: null }, [T]: { up: null, since: null, lastError: null, lastOkAt: null } };
const used = { day: '', [W]: 0, [T]: 0, skippedBudget: { [W]: 0, [T]: 0 } };
const NAME = { [W]: 'OpenWeatherMap', [T]: () => (cfg.external.trafficEffective === 'here' ? 'HERE' : 'Mapbox') };
const nameOf = k => (k === W ? NAME[W] : NAME[T]());
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: cfg.timezone });
const budgetOk = k => { const d = today(); if (used.day !== d) { used.day = d; used[W] = 0; used[T] = 0; } if (used[k] >= cfg.external.budget[k]) { used.skippedBudget[k]++; return false; } used[k]++; return true; };

// Quiet outage logging: one line when a provider goes down, one when it recovers.
function note(kind, ok, reason) {
  const h = health[kind];
  if (ok) { if (h.up === false) console.log(`[${nameOf(kind)}] reachable again after ${Math.round((Date.now() - new Date(h.since)) / 60000)} min; fresh values in use`); h.up = true; h.since = null; h.lastError = null; h.lastOkAt = new Date().toISOString(); }
  else { if (h.up !== false) { h.since = new Date().toISOString(); console.warn(`[${nameOf(kind)}] unavailable (${reason}). Keeping the last known value (marked stale). This is logged once until it recovers.`); } h.up = false; h.lastError = reason; }
}
exports.touch = (lat, lng) => {
  const c = geo.cellOf(lat, lng); let e = cells.get(c.key);
  if (!e) { e = { ...c, rain: null, traffic: null, noTraffic: false, tried: {}, seen: 0 }; cells.set(c.key, e); }
  e.seen = Date.now(); return e;
};
const entryState = (v, kind, e, now) => { // -> { ageSec, stale }
  if (!v) return null; const age = now - v.at, failedSince = e.tried[kind] && e.tried[kind].ok === false;
  return { ageSec: Math.round(age / 1000), stale: age > cfg.external.ttlMs * 2 || (failedSince && age > cfg.external.ttlMs) };
};
// Read-only: what the engine uses every 10 s.
exports.read = (lat, lng, now = Date.now()) => {
  const e = exports.touch(lat, lng);
  return { key: e.key, rain: e.rain && { mm: e.rain.mm, prob: e.rain.prob, ...entryState(e.rain, W, e, now) }, traffic: e.traffic && { index: e.traffic.index, ...entryState(e.traffic, T, e, now) }, noTrafficCoverage: e.noTraffic };
};
const due = (v, kind, e, now) => { const t = e.tried[kind]; if (t && now - t.at < cfg.external.ttlMs / 3) return false; return !v || now - v.at >= cfg.external.ttlMs; };
// One refresh pass: fetches only cells that are due, one request at a time.
exports.refreshDue = async (now = Date.now()) => {
  const x = cfg.external, out = { weather: 0, traffic: 0, failed: 0 };
  for (const [k, e] of cells) { if (now - e.seen > 24 * 3600e3) { cells.delete(k); continue; }
    if (x.weatherKey && due(e.rain, W, e, now) && budgetOk(W)) { e.tried[W] = { at: now, ok: null };
      try { const r = await prov.fetchWeather(axios, x.weatherKey, e.lat, e.lng, x.timeoutMs); e.rain = { mm: r.mm, prob: r.prob, at: Date.now() }; e.tried[W].ok = true; note(W, true); out.weather++; }
      catch (er) { e.tried[W].ok = false; note(W, false, er.message); out.failed++; } }
    if (x.trafficEffective !== 'estimate' && due(e.traffic, T, e, now) && budgetOk(T)) { e.tried[T] = { at: now, ok: null };
      try { const r = await prov.fetchTraffic(axios, x.trafficEffective, x.trafficKey, e.lat, e.lng, x.timeoutMs); e.tried[T].ok = true; note(T, true);
        if (r) { e.traffic = { index: r.index, at: Date.now() }; e.noTraffic = false; } else { e.noTraffic = true; e.tried[T].at = Date.now(); } out.traffic++; }   // no coverage: not an outage; the estimate is used for this cell
      catch (er) { e.tried[T].ok = false; note(T, false, er.message); out.failed++; } }
  }
  return out;
};
exports.status = (now = Date.now()) => ({ ttlMinutes: cfg.external.ttlMs / 60000,
  providers: { weather: { name: NAME[W], configured: !!cfg.external.weatherKey, ...health[W], callsToday: used[W], dailyBudget: cfg.external.budget[W], skippedForBudget: used.skippedBudget[W] },
    traffic: { name: cfg.external.trafficEffective === 'estimate' ? 'Rush-hour estimate (no key)' : nameOf(T), configured: cfg.external.trafficEffective !== 'estimate', ...health[T], callsToday: used[T], dailyBudget: cfg.external.budget[T], skippedForBudget: used.skippedBudget[T] } },
  warnings: cfg.external.warnings,
  cells: [...cells.values()].map(e => ({ key: e.key, lat: e.lat, lng: e.lng, rain: e.rain && { mm: e.rain.mm, prob: e.rain.prob, ...entryState(e.rain, W, e, now) }, traffic: e.traffic && { index: e.traffic.index, ...entryState(e.traffic, T, e, now) }, noTrafficCoverage: e.noTraffic })) });
exports._reset = () => { cells.clear(); for (const k of [W, T]) { Object.assign(health[k], { up: null, since: null, lastError: null, lastOkAt: null }); used[k] = 0; used.skippedBudget[k] = 0; } used.day = ''; };
