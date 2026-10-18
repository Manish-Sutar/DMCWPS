// Safe, repeatable migration for databases created by earlier versions (v1.x). Run once:  npm run migrate
//  - existing accounts are marked verified + active (they signed in before OTP verification existed)
//  - complaints without a reference number get one (oldest first)
//  - complaints without a timeline get a "registered" event (no e-mail is sent for historical data)
//  - indexes are (re)built
require('dotenv').config();
const mongoose = require('mongoose'), User = require('../models/User'), Complaint = require('../models/Complaint'), ComplaintEvent = require('../models/ComplaintEvent'), reference = require('../services/reference');
(async () => {
  await mongoose.connect(process.env.MONGO_URI || process.env.MONGODB_URI || 'mongodb://localhost:27017/dmwps');
  const u = await User.updateMany({ emailVerified: { $exists: false } }, { $set: { emailVerified: true, status: 'active' } });
  const s = await User.updateMany({ status: { $exists: false } }, { $set: { status: 'active' } });
  let refs = 0, evs = 0;
  for (const c of await Complaint.find({ referenceNo: { $exists: false } }).sort('createdAt').select('_id createdAt')) { await Complaint.updateOne({ _id: c._id }, { $set: { referenceNo: await reference.next(c.createdAt) } }); refs++; }
  for (const c of await Complaint.find({}).select('_id createdAt citizen status referenceNo workType address description')) {
    if (await ComplaintEvent.exists({ complaint: c._id })) continue;
    await ComplaintEvent.create({ complaint: c._id, type: 'registered', toStatus: 'Pending', title: 'Complaint registered', summary: `Complaint registered with reference number ${c.referenceNo}.`, at: c.createdAt, actorRole: 'citizen', actorId: c.citizen, dedupeKey: `${c._id}:registered`, suppressDelivery: true, notifiedAt: new Date() }); evs++;
  }
  await Promise.all([User, Complaint, ComplaintEvent].map(m => m.syncIndexes()));
  console.log(`Migration done: ${u.modifiedCount + s.modifiedCount} user(s) updated, ${refs} reference number(s) assigned, ${evs} timeline entr${evs === 1 ? 'y' : 'ies'} created.`);
  await mongoose.disconnect();
})().catch(e => { console.error('Migration failed:', e.message); process.exit(1); });
