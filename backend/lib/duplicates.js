// Pure helpers for "is this already reported?" (distance, ranking, what a citizen may see about someone else's complaint).
const geo = require('./geo');
exports.RADIUS_M = 200;
// Candidates are open complaints of the SAME type near the point; closest first. Only non-identifying fields leave the server.
exports.rank = (list, { lat, lng, workType, userId, radius = exports.RADIUS_M }) => list
  .filter(c => c.workType === workType && c.latitude != null && !['Completed', 'Closed', 'Rejected', 'Merged', 'Withdrawn'].includes(c.status))
  .map(c => ({ c, d: Math.round(geo.haversineM(lat, lng, c.latitude, c.longitude)) })).filter(x => x.d <= radius).sort((a, b) => a.d - b.d)
  .map(({ c, d }) => ({ id: String(c._id), referenceNo: c.referenceNo, workType: c.workType, status: c.status, address: c.address || '', distanceM: d, supportCount: c.supportCount || 0, reportedAt: c.createdAt, mine: !!userId && String(c.citizen && c.citizen._id || c.citizen) === String(userId), imageUrl: c.imageUrl || null }));
