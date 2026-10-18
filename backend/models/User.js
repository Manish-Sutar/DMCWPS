const m = require('mongoose');
module.exports = m.model('User', new m.Schema({
  name: { type: String, required: true, trim: true, maxlength: 80 },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  password: { type: String, required: true },
  role: { type: String, enum: ['citizen', 'officer', 'admin'], default: 'citizen' }, department: String, senior: { type: Boolean, default: false },   // senior officers receive first-step escalations
  emailVerified: { type: Boolean, default: false },
  consent: { version: String, at: Date },     // consent to the privacy notice (citizens), with the version they accepted
  status: { type: String, enum: ['active', 'suspended', 'deactivated'], default: 'active' },
  failedLogins: { type: Number, default: 0 }, lockUntil: Date, lastLoginAt: Date, passwordChangedAt: Date,
  emailControl: { blocked: { type: Boolean, default: false }, reason: String, by: { type: m.Schema.Types.ObjectId, ref: 'User' }, at: Date }, // set ONLY by an administrator: stops every complaint e-mail to this person
  notificationPrefs: { emailOptionalUpdates: { type: Boolean, default: true }, language: { type: String, enum: ['en', 'hi', 'mr'], default: 'en' } },
}, { timestamps: true }));
