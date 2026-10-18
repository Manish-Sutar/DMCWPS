const m = require('mongoose');
module.exports = m.model('Counter', new m.Schema({ _id: String, seq: { type: Number, default: 0 } }));
