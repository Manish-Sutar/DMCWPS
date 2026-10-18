const m = require('mongoose');
module.exports = m.model('Prediction', new m.Schema({
  complaint: { type: m.Schema.Types.ObjectId, ref: 'Complaint' },
  infrastructureCondition: Number, trafficScore: Number, weatherScore: Number, emergencyRouteScore: Number,
  riskScore: Number, priorityScore: Number, previousPriorityScore: Number, priorityLevel: String,
  scoredBy: { type: String, enum: ['ml', 'fallback'] }, // which engine produced this score
  explanation: [{ feature: String, label: String, impact: Number }],
  // Priority engine state: priorityScore = mlBase + rules (type rules, waiting time, status, repeated reports). Kept so a re-score never needs the ML service just to apply a rule.
  mlBase: Number, mlAt: Date, mlStale: { type: Boolean, default: false }, rulesTotal: Number, breakdown: [m.Schema.Types.Mixed],
  env: m.Schema.Types.Mixed,                                  // rain / traffic / data age / sources used for this score
  inputsHash: String, loggedScore: Number, scoredAt: Date,    // loggedScore: the score at the last logged (meaningful) change
  history: { type: [m.Schema.Types.Mixed], default: [] },     // last ~30 meaningful changes: { at, score, level, note }
}, { timestamps: true }));
