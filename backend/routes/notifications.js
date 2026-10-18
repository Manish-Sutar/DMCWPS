const r = require('express').Router(), mongoose = require('mongoose'), Notification = require('../models/Notification'), { protect } = require('../middleware/auth'), wrap = require('../utils/wrap');
r.use(protect);
const view = n => ({ id: String(n._id), complaintId: n.complaint ? String(n.complaint) : null, eventId: String(n.event), referenceNo: n.referenceNo, type: n.type, title: n.title, body: n.body, createdAt: n.createdAt, read: !!n.readAt });
// Every query is scoped to the signed-in user: there is no way to read someone else's notifications.
r.get('/', wrap(async (req, res) => {
  const page = Math.max(1, parseInt(req.query.page, 10) || 1), limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 20)), f = { user: req.user._id };
  if (req.query.unread === '1') f.readAt = { $exists: false };
  const [items, total, unread] = await Promise.all([Notification.find(f).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit), Notification.countDocuments(f), Notification.countDocuments({ user: req.user._id, readAt: { $exists: false } })]);
  res.set('Cache-Control', 'no-store'); res.json({ items: items.map(view), total, unread, page, pages: Math.max(1, Math.ceil(total / limit)) });
}));
r.get('/unread-count', wrap(async (req, res) => { res.set('Cache-Control', 'no-store'); res.json({ unread: await Notification.countDocuments({ user: req.user._id, readAt: { $exists: false } }) }); }));
r.post('/read', wrap(async (req, res) => {
  const f = { user: req.user._id, readAt: { $exists: false } };
  if (!req.body.all) { const ids = (Array.isArray(req.body.ids) ? req.body.ids : []).filter(i => mongoose.isValidObjectId(i)).slice(0, 100); if (!ids.length) return res.status(400).json({ message: 'Nothing to mark' }); f._id = { $in: ids }; }
  const out = await Notification.updateMany(f, { $set: { readAt: new Date() } });
  res.json({ updated: out.modifiedCount, unread: await Notification.countDocuments({ user: req.user._id, readAt: { $exists: false } }) });
}));
module.exports = r;
