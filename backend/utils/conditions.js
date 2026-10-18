// State of the SIMULATOR (used only when the admin selects "Simulator" as the data source). Physical units; the ML scale is derived in lib/priority.js.
// legacy getters rainfall / traffic keep the old 0-40 / 0-35 point scale for anything that still reads them.
const pr = require('../lib/priority');
const state = { rainMm: 0, trafficIndex: 0, drift: false, loaded: false };
Object.defineProperty(state, 'rainfall', { enumerable: false, get: () => pr.rainPoints(state.rainMm, 1) });
Object.defineProperty(state, 'traffic', { enumerable: false, get: () => pr.trafficPoints(state.trafficIndex) });
module.exports = state;
