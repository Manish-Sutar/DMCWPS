// Work-order creation and status now happen through POST /api/complaints/:id/actions/... (services/lifecycle.js).
// Only the officer directory (used by the admin "assign to" menu) remains here.
const r = require('express').Router(), User = require('../models/User'), { protect, role } = require('../middleware/auth'), wrap = require('../utils/wrap');
r.use(protect, role('admin'));
r.get('/officers', wrap(async (req, res) => res.json(await User.find({ role: { $in: ['officer', 'admin'] }, status: 'active' }).select('name department role').sort('name'))));
module.exports = r;
