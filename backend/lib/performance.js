// Officer performance (pure): average resolution time, on-time %, average rating, reopen rate - per officer, from resolved complaints.
const r1 = n => Math.round(n * 10) / 10;
/* rows: [{ officerId, officerName, department, createdAt, resolvedAt, dueAt, reopenCount, rating }]  (one row per resolved complaint) */
exports.summarize = rows => {
  const by = new Map();
  for (const r of rows) { const k = String(r.officerId); if (!by.has(k)) by.set(k, { officerId: k, name: r.officerName, department: r.department || '', resolved: 0, hours: [], onTime: 0, withDue: 0, ratings: [], reopened: 0 });
    const o = by.get(k); o.resolved++; o.hours.push((new Date(r.resolvedAt) - new Date(r.createdAt)) / 36e5);
    if (r.dueAt) { o.withDue++; if (new Date(r.resolvedAt) <= new Date(r.dueAt)) o.onTime++; }
    if (r.rating != null) o.ratings.push(r.rating); if (r.reopenCount > 0) o.reopened++; }
  return [...by.values()].map(o => ({ officerId: o.officerId, name: o.name, department: o.department, resolved: o.resolved,
    avgResolutionHours: o.hours.length ? r1(o.hours.reduce((a, b) => a + b, 0) / o.hours.length) : null,
    onTimePct: o.withDue ? Math.round(o.onTime / o.withDue * 100) : null, avgRating: o.ratings.length ? r1(o.ratings.reduce((a, b) => a + b, 0) / o.ratings.length) : null, ratings: o.ratings.length,
    reopenRatePct: Math.round(o.reopened / o.resolved * 100) })).sort((a, b) => b.resolved - a.resolved || String(a.name).localeCompare(String(b.name)));
};
