/**
 * Lightweight in-memory sliding-window rate limiter to protect auth, AI, and upload endpoints.
 */
function createRateLimiter({ windowMs = 15 * 60 * 1000, max = 20, message = 'Too many requests. Please try again later.' } = {}) {
  const hits = new Map();

  const cleanup = setInterval(() => {
    const cutoff = Date.now() - windowMs;
    for (const [key, timestamps] of hits.entries()) {
      const fresh = timestamps.filter((ts) => ts > cutoff);
      if (fresh.length) {
        hits.set(key, fresh);
      } else {
        hits.delete(key);
      }
    }
  }, Math.min(windowMs, 60000));
  if (cleanup.unref) cleanup.unref();

  return function rateLimitMiddleware(req, res, next) {
    const ip = req.ip || req.socket?.remoteAddress || 'unknown';
    const now = Date.now();
    const cutoff = now - windowMs;

    const existing = (hits.get(ip) || []).filter((ts) => ts > cutoff);
    if (existing.length >= max) {
      return res.status(429).json({ ok: false, error: message });
    }

    existing.push(now);
    hits.set(ip, existing);
    next();
  };
}

module.exports = { createRateLimiter };
