import type { AuthenticationRateLimiter } from "../interfaces/auth-rate-limit.js";

interface Bucket {
  pending: number;
  attempts: number[];
  windowMs: number;
}

export function createAuthenticationRateLimiter(
  capacity: number, sweepMs: number, clock = Date.now,
): AuthenticationRateLimiter {
  const buckets = new Map<string, Bucket>();
  let nextSweep = 0;
  return {
    reserve(key, limit, windowMs) {
      const now = clock();
      if (now >= nextSweep) {
        for (const [id, bucket] of buckets) {
          const latest = bucket.attempts.at(-1);
          if (!bucket.pending && (latest === undefined || latest + bucket.windowMs <= now)) buckets.delete(id);
        }
        nextSweep = now + sweepMs;
      }

      let bucket = buckets.get(key);
      if (!bucket) {
        if (buckets.size >= capacity) return { retryAfter: Math.ceil(sweepMs / 1000) };
        bucket = { pending: 0, attempts: [], windowMs };
        buckets.set(key, bucket);
      }
      bucket.attempts = bucket.attempts.filter((time) => time + windowMs > now);
      if (bucket.pending + bucket.attempts.length >= limit) {
        const reset = (bucket.attempts[0] ?? now) + windowMs;
        return { retryAfter: Math.max(1, Math.ceil((reset - now) / 1000)) };
      }

      bucket.pending++;
      const reserved = bucket;
      let finished = false;
      return {
        finish(countAttempt) {
          if (finished) return;
          finished = true;
          reserved.pending--;
          if (countAttempt) reserved.attempts.push(clock());
          if (!reserved.pending && !reserved.attempts.length) buckets.delete(key);
        },
      };
    },
  };
}
