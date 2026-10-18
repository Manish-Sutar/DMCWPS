// Loads the backend modules once with fakes installed.
const env = require('./fakeEnv');
module.exports = (envOverrides) => {
  env.install(envOverrides);
  const r = p => require('../../' + p);
  return { env, notify: r('services/notify'), outbox: r('services/outbox'), lifecycle: r('services/lifecycle'), reference: r('services/reference'), cfg: r('config') };
};
