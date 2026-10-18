// External data providers. parse*() are pure and unit-tested with fixtures; fetch*() do the HTTP call (axios) and never log the API key.
// Response shapes follow the providers' public documentation; they have NOT been verified against the live services from this build.
const num = v => typeof v === 'number' && Number.isFinite(v);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// OpenWeatherMap 5-day / 3-hour forecast: list[].dt (unix s), list[].pop (0-1), list[].rain['3h'] (mm). We take the next 24 h (8 slots).
exports.parseOpenWeather = (json, nowMs = Date.now()) => {
  if (!json || !Array.isArray(json.list)) throw new Error('OpenWeather: unexpected response (no forecast list)');
  const slots = json.list.filter(x => num(x.dt) && x.dt * 1000 > nowMs - 3 * 3600e3).sort((a, b) => a.dt - b.dt).slice(0, 8);
  if (!slots.length) throw new Error('OpenWeather: forecast list is empty');
  const mm = slots.reduce((a, x) => a + (x.rain && num(x.rain['3h']) ? x.rain['3h'] : 0), 0), prob = slots.reduce((a, x) => Math.max(a, num(x.pop) ? x.pop : 0), 0);
  return { mm: Math.round(mm * 10) / 10, prob: Math.round(clamp(prob, 0, 1) * 100) / 100, slots: slots.length };
};
// Mapbox Directions (driving-traffic): legs[].annotation.congestion_numeric (0-100, null = unknown) or congestion labels.
const LABEL = { low: 10, moderate: 40, heavy: 70, severe: 95 };
exports.parseMapbox = json => {
  const legs = json && json.routes && json.routes[0] && json.routes[0].legs;
  if (!Array.isArray(legs)) { if (json && (json.code === 'NoRoute' || json.code === 'NoSegment')) return null; throw new Error('Mapbox: unexpected response' + (json && json.code ? ` (${json.code})` : '')); }
  const vals = [];
  for (const l of legs) { const a = l.annotation || {};
    if (Array.isArray(a.congestion_numeric)) a.congestion_numeric.forEach(v => num(v) && vals.push(v));
    else if (Array.isArray(a.congestion)) a.congestion.forEach(v => LABEL[v] != null && vals.push(LABEL[v])); }
  return vals.length ? { index: Math.round(vals.reduce((a, b) => a + b, 0) / vals.length) } : null; // null = no live traffic coverage here (not an outage)
};
// HERE Traffic Flow v7: results[].currentFlow.jamFactor (0-10).
exports.parseHere = json => {
  if (!json || !Array.isArray(json.results)) throw new Error('HERE: unexpected response (no results)');
  const j = json.results.map(r => r && r.currentFlow && r.currentFlow.jamFactor).filter(num).slice(0, 60);
  return j.length ? { index: Math.round(clamp(j.reduce((a, b) => a + b, 0) / j.length * 10, 0, 100)) } : null;
};
const safe = e => { const s = e.response ? `HTTP ${e.response.status}${e.response.data && e.response.data.message ? ' ' + String(e.response.data.message).slice(0, 120) : ''}` : (e.code || e.message || 'request failed'); return String(s).replace(/(key|token|appid)=[^&\s]+/gi, '$1=***'); };
exports.safeError = safe;
exports.fetchWeather = async (axios, key, lat, lng, timeout) => {
  try { const { data } = await axios.get('https://api.openweathermap.org/data/2.5/forecast', { params: { lat, lon: lng, appid: key, units: 'metric' }, timeout }); return exports.parseOpenWeather(data); }
  catch (e) { throw new Error(safe(e)); }
};
exports.fetchTraffic = async (axios, provider, key, lat, lng, timeout) => {
  try {
    if (provider === 'here') { const { data } = await axios.get('https://data.traffic.hereapi.com/v7/flow', { params: { in: `circle:${lat},${lng};r=1500`, locationReferencing: 'shape', apiKey: key }, timeout }); return exports.parseHere(data); }
    const d = 0.006, coords = `${lng},${lat - d};${lng},${lat + d}`;   // a ~1.3 km probe along the road network through the cell centre
    const { data } = await axios.get(`https://api.mapbox.com/directions/v5/mapbox/driving-traffic/${coords}`, { params: { access_token: key, overview: 'simplified', geometries: 'geojson', annotations: 'congestion_numeric,congestion' }, timeout }); return exports.parseMapbox(data);
  } catch (e) { throw new Error(safe(e)); }
};
