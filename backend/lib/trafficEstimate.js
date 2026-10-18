// No-key traffic fallback: a congestion index (0-100) from the time of day, day of week and the kind of road.
// It is an estimate, always labelled as such; it exists so the priority engine never lacks a traffic value.
const CURVE = [5, 4, 3, 3, 4, 8, 18, 38, 66, 80, 68, 50, 45, 44, 40, 45, 58, 76, 90, 84, 58, 34, 20, 10]; // index by local hour
const ROAD = { main: 1, collector: .72, local: .38, unknown: .6 };
const clamp = v => Math.max(0, Math.min(100, Math.round(v)));
// Road type: citizen-provided when known, otherwise inferred from what we know about the complaint.
exports.roadTypeOf = c => (['main', 'collector', 'local'].includes(c && c.roadType) ? c.roadType : c && (c.emergencyRoute || ((c.features && c.features.location_importance) || 0) >= 80) ? 'main' : c && c.trafficImpact ? 'collector' : 'unknown');
exports.roadBusy = type => ROAD[type] || ROAD.unknown;
exports.estimate = ({ hour, weekend = false, roadType = 'unknown' }) => clamp(CURVE[((hour % 24) + 24) % 24] * (weekend ? .7 : 1) * (ROAD[roadType] || ROAD.unknown));
exports.level = i => (i >= 75 ? 'Severe' : i >= 50 ? 'Heavy' : i >= 25 ? 'Moderate' : 'Light');
exports.CURVE = CURVE;
