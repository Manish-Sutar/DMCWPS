// Map grid helpers. External data (rain, traffic) is fetched once per ~3 km cell, never per complaint.
const STEP_LAT = 0.027, STEP_LNG = 0.0287;        // ≈ 3 km at Indian latitudes
const FINE = 0.003;                                // ≈ 330 m: "same spot" clustering of similar complaints
const r4 = n => Math.round(n * 1e4) / 1e4;
exports.cellOf = (lat, lng) => { const i = Math.floor(lat / STEP_LAT), j = Math.floor(lng / STEP_LNG); return { key: `${i}:${j}`, lat: r4((i + .5) * STEP_LAT), lng: r4((j + .5) * STEP_LNG) }; };
exports.fineCell = (lat, lng) => [Math.floor(lat / FINE), Math.floor(lng / FINE)];
exports.haversineM = (a, b, c, d) => { const R = 6371000, t = x => x * Math.PI / 180, dl = t(c - a), dg = t(d - b), h = Math.sin(dl / 2) ** 2 + Math.cos(t(a)) * Math.cos(t(c)) * Math.sin(dg / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(h)); };
// Local clock parts in the configured time zone (rush hour is a local-time idea, not a server-time one).
exports.localParts = (date = new Date(), tz = 'Asia/Kolkata') => {
  try { const f = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: 'numeric', hourCycle: 'h23', weekday: 'short' }).formatToParts(date), h = +f.find(p => p.type === 'hour').value, w = f.find(p => p.type === 'weekday').value;
    return { hour: h % 24, weekend: w === 'Sat' || w === 'Sun' }; } catch { return { hour: date.getHours(), weekend: [0, 6].includes(date.getDay()) }; }
};
