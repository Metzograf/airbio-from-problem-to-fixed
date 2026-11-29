interface Bucket {
  timestamps: number[];
}

const GLOBAL_RATE_LIMIT_KEY = "__arbioRateLimitBuckets__";
const MAX_BUCKETS = 2000;

function getBuckets(): Map<string, Bucket> {
  const g = globalThis as Record<string, unknown>;
  if (!(g[GLOBAL_RATE_LIMIT_KEY] instanceof Map)) {
    g[GLOBAL_RATE_LIMIT_KEY] = new Map<string, Bucket>();
  }
  return g[GLOBAL_RATE_LIMIT_KEY] as Map<string, Bucket>;
}

function extractClientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  const realIp = request.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;
  return "local";
}

function pruneBuckets(buckets: Map<string, Bucket>, now: number, windowMs: number): void {
  if (buckets.size <= MAX_BUCKETS) return;
  for (const [k, b] of buckets) {
    const fresh = b.timestamps.filter((t) => now - t < windowMs);
    if (fresh.length === 0) {
      buckets.delete(k);
    } else {
      b.timestamps = fresh;
    }
  }
  // If still above cap under extreme cardinality, drop oldest entries.
  while (buckets.size > MAX_BUCKETS) {
    const oldestKey = buckets.keys().next().value;
    if (oldestKey === undefined) break;
    buckets.delete(oldestKey);
  }
}

export interface RateLimitOptions {
  /** Route or bucket namespace (e.g. "operator-session"). */
  key: string;
  /** Maximum requests allowed within `windowMs`. */
  limit: number;
  /** Sliding window length in milliseconds. */
  windowMs: number;
}

export type RateLimitResult =
  | { allowed: true }
  | { allowed: false; retryAfterSeconds: number };

/**
 * In-memory sliding-window rate limiter keyed by route + client IP.
 * Best-effort per server instance; combine with edge/WAF rate limits in production.
 */
export function checkRateLimit(
  request: Request,
  options: RateLimitOptions,
  now: number = Date.now()
): RateLimitResult {
  const buckets = getBuckets();
  const ip = extractClientIp(request);
  const bucketKey = `${options.key}:${ip}`;
  const existing = buckets.get(bucketKey);
  const cutoff = now - options.windowMs;
  const recent = existing ? existing.timestamps.filter((t) => t > cutoff) : [];

  if (recent.length >= options.limit) {
    const oldest = recent[0] ?? now;
    const retryAfterSeconds = Math.max(1, Math.ceil((oldest + options.windowMs - now) / 1000));
    buckets.set(bucketKey, { timestamps: recent });
    return { allowed: false, retryAfterSeconds };
  }

  recent.push(now);
  buckets.set(bucketKey, { timestamps: recent });
  pruneBuckets(buckets, now, options.windowMs);
  return { allowed: true };
}

export function rateLimitResponse(retryAfterSeconds: number): Response {
  return Response.json(
    { error: "Too many requests. Please wait a moment and try again." },
    {
      status: 429,
      headers: { "Retry-After": String(retryAfterSeconds) },
    }
  );
}

/** Test helper to reset in-memory buckets. */
export function resetRateLimitsForTesting(): void {
  getBuckets().clear();
}
