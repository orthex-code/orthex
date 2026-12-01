// Simple fixed-window rate limiter kept in process memory (ported from newbrand).
// TODO: move to Redis (or similar) once there is more than one server instance.
type Bucket = { count: number; resetAt: number };

export function createRateLimiter(limit: number, windowMs: number) {
  const buckets = new Map<string, Bucket>();
  return {
    check(key: string, now = Date.now()): { ok: boolean; retryAfterMs: number } {
      const b = buckets.get(key);
      if (!b || now >= b.resetAt) {
        buckets.set(key, { count: 1, resetAt: now + windowMs });
        if (buckets.size > 10_000) {
          for (const [k, v] of buckets) if (now >= v.resetAt) buckets.delete(k);
        }
        return { ok: true, retryAfterMs: 0 };
      }
      if (b.count >= limit) return { ok: false, retryAfterMs: b.resetAt - now };
      b.count += 1;
      return { ok: true, retryAfterMs: 0 };
    },
  };
}
