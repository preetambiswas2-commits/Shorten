/** Create a per-key fixed-window rate limiter with O(1) bounded-map eviction. */
// shortcut: in-memory per-process limiter, move to shared store when running multiple instances
export function createRateLimiter({ windowMs, maxRequests, maxEntries = 10_000 }) {
  const hits = new Map();
  let checks = 0;

  return {
    check(key, nowMs = Date.now()) {
      const current = hits.get(key);
      if (current && current.resetAt > nowMs) {
        if (current.count >= maxRequests) {
          return {
            allowed: false,
            retryAfterSeconds: Math.max(1, Math.ceil((current.resetAt - nowMs) / 1000)),
          };
        }
        current.count += 1;
        return { allowed: true, retryAfterSeconds: 0 };
      }

      if (current) {
        hits.delete(key);
      } else if (hits.size >= maxEntries) {
        // Amortize expired-entry sweep on cap saturation so sustained IP floods stay O(1) per check
        if ((++checks & 63) === 0) {
          for (const [entryKey, entry] of hits) {
            if (entry.resetAt <= nowMs) hits.delete(entryKey);
          }
        }
        while (hits.size >= maxEntries) {
          hits.delete(hits.keys().next().value);
        }
      }

      hits.set(key, { count: 1, resetAt: nowMs + windowMs });
      return { allowed: true, retryAfterSeconds: 0 };
    },
  };
}
