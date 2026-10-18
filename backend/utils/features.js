const BASE = { 'Road Damage': { infra: 70, wx: 35 }, 'Drainage Overflow': { infra: 60, wx: 70 }, 'Water Supply Leak': { infra: 65, wx: 25 },
  'Streetlight Failure': { infra: 45, wx: 15 }, 'Garbage Overflow': { infra: 35, wx: 20 }, 'Fallen Tree': { infra: 50, wx: 60 } };
const SEV = { Low: 25, Medium: 55, High: 85 }, CENTER = [19.9975, 73.7898]; // Nashik centre
const clamp = v => Math.max(0, Math.min(100, Math.round(v)));
const j = n => (Math.random() - 0.5) * 2 * n;
exports.WORK_TYPES = Object.keys(BASE);
exports.buildFeatures = c => {
  const b = BASE[c.workType] || { infra: 50, wx: 30 };
  const d = Math.hypot(c.latitude - CENTER[0], c.longitude - CENTER[1]);
  const loc = Math.max(10, 100 - d * 900);
  return {
    infrastructure_condition: clamp(b.infra + j(12)), traffic_score: clamp(30 + loc * 0.5 + (c.trafficImpact ? 20 : 0) + j(8)),
    population_density: clamp(loc * 0.9 + j(10)), weather_severity: clamp(b.wx + j(10)), event_score: clamp(Math.random() * 40),
    location_importance: clamp(loc), emergency_route: c.emergencyRoute ? 100 : 0, complaint_severity: SEV[c.severity] || 55,
  };
};
