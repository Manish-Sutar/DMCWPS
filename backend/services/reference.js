const Counter = require('../models/Counter');
exports.format = (year, seq) => `DMWPS-${year}-${String(seq).padStart(6, '0')}`;
// Atomic per-year counter -> unique, human-friendly reference numbers (DMWPS-2026-000123).
exports.next = async (date = new Date()) => {
  const year = date.getFullYear();
  for (let i = 0; i < 3; i++) {
    try { const c = await Counter.findOneAndUpdate({ _id: `complaint-${year}` }, { $inc: { seq: 1 } }, { upsert: true, new: true }); return exports.format(year, c.seq); }
    catch (e) { if (!(e && e.code === 11000) || i === 2) throw e; } // two first-ever requests can race on the upsert; retry once
  }
};
