// npm run remove-demo  -> deletes the built-in demo accounts and all demo / simulated complaints. Real accounts and real complaints are never touched.
require('dotenv').config();
const mongoose = require('mongoose');
(async () => {
  await mongoose.connect(process.env.MONGO_URI || process.env.MONGODB_URI || 'mongodb://localhost:27017/dmwps');
  const r = await require('../services/demoCleanup').run(); console.log(`Done: ${r.accounts} demo account(s) and ${r.complaints} demo complaint(s) removed.`);
  await mongoose.disconnect();
})().catch(e => { console.error(e.message); process.exit(1); });
