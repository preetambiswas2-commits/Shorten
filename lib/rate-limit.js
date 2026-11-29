/** Create a per-key fixed-window rate limiter. */
// shortcut: in-memory per-process limiter, move to shared store when running multiple instances
export function createRateLimiter({ windowMs, maxRequests }) {
  const hits = new Map();

  return {
    check(key, nowMs = Date.now()) {
      if (hits.size > 5000) {
        for (const [entryKey, entry] of hits) {
          if (entry.resetAt <= nowMs) {
            hits.delete(entryKey);
          }
        }
      }

      const current = hits.get(key);
      if (!current || current.resetAt <= nowMs) {
        hits.set(key, { count: 1, resetAt: nowMs + windowMs });
        return { allowed: true, retryAfterSeconds: 0 };
      }

      if (current.count >= maxRequests) {
        return {
          allowed: false,
          retryAfterSeconds: Math.max(1, Math.ceil((current.resetAt - nowMs) / 1000)),
        };
      }

      current.count += 1;
      return { allowed: true, retryAfterSeconds: 0 };
    },
  };
}
