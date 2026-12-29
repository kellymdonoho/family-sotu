// Best-effort per-instance throttling; Vercel instances do not share this state.
export function createRateLimiter() {
  const attemptsByKey = new Map();

  return function checkRateLimit(key, limit, windowMs, now = Date.now()) {
    const cutoff = now - windowMs;
    const recent = (attemptsByKey.get(key) || []).filter((timestamp) => timestamp > cutoff);
    if (recent.length >= limit) {
      attemptsByKey.set(key, recent);
      return {
        allowed: false,
        retryAfterSeconds: Math.max(1, Math.ceil((recent[0] + windowMs - now) / 1000)),
      };
    }

    recent.push(now);
    attemptsByKey.set(key, recent);
    return { allowed: true, retryAfterSeconds: 0 };
  };
}

export const checkRateLimit = createRateLimiter();
