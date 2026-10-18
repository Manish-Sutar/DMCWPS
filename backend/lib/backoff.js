// Exponential back-off with a cap and +/-20% jitter. attempt = number of attempts already made (>=1).
exports.delayMs = (attempt, { baseMs = 30000, maxMs = 3600000 } = {}, rnd = Math.random) => {
  const raw = Math.min(maxMs, baseMs * 2 ** Math.max(0, attempt - 1));
  return Math.round(raw * (0.8 + rnd() * 0.4));
};
// Decide what happens after a failed attempt.
exports.afterFailure = (attemptsMade, retry, now = Date.now(), rnd = Math.random) =>
  attemptsMade >= retry.max ? { status: 'failed', nextAttemptAt: null } : { status: 'pending', nextAttemptAt: new Date(now + exports.delayMs(attemptsMade, retry, rnd)) };
