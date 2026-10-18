// npm run create-admin -- admin@example.com "Full Name" "StrongPassword1"
// Creates (or promotes) an administrator directly in the database. Public sign-up can never create administrators.
require('dotenv').config();
const mongoose = require('mongoose'), bcrypt = require('bcryptjs'), User = require('../models/User');
const [email, name, password] = process.argv.slice(2);
(async () => {
  if (!email || !name || !password) throw new Error('Usage: npm run create-admin -- <email> "<name>" "<password>"');
  if (password.length < 8 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) throw new Error('Password must be at least 8 characters with a letter and a number');
  await mongoose.connect(process.env.MONGO_URI || process.env.MONGODB_URI || 'mongodb://localhost:27017/dmwps');
  const hash = await bcrypt.hash(password, 10), e = email.toLowerCase().trim();
  await User.updateOne({ email: e }, { $set: { name, password: hash, role: 'admin', emailVerified: true, status: 'active' } }, { upsert: true, setDefaultsOnInsert: true });
  console.log(`Administrator ready: ${e}`); await mongoose.disconnect();
})().catch(e => { console.error(e.message); process.exit(1); });
