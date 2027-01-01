import { NextResponse } from "next/server";

// Лимит запросов.
type Bucket = { count: number; resetAt: number };
const buckets = new Map<string, Bucket>();
const MAX_KEYS = 10_000;

function trustedHops(): number {
  const raw = process.env.SITE_TRUSTED_PROXY_HOPS?.trim();
  const hops = raw ? Number(raw) : 1;
  return Number.isInteger(hops) && hops >= 0 && hops <= 10 ? hops : 1;
}

// IP клиента.
export function clientKey(req: Request) {
  const hops = trustedHops();
  if (hops === 0) return "direct";
  const chain = (req.headers.get("x-forwarded-for") || "")
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  if (!chain.length) return "unknown";
  return chain[Math.max(0, chain.length - hops)]!;
}

export function allowRequest(key: string, limit: number, windowMs: number) {
  const now = Date.now();
  const bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    buckets.delete(key);
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    if (buckets.size > MAX_KEYS) {
      for (const [k, b] of buckets) if (b.resetAt <= now) buckets.delete(k);
      for (const k of buckets.keys()) {
        if (buckets.size <= MAX_KEYS) break;
        if (k !== key) buckets.delete(k);
      }
    }
    return { ok: true, retryAfter: 0 };
  }
  bucket.count += 1;
  if (bucket.count > limit) return { ok: false, retryAfter: Math.ceil((bucket.resetAt - now) / 1000) };
  return { ok: true, retryAfter: 0 };
}

// Лимиты.
export const RATE_LIMITS = {
  auth: { limit: 20, windowMs: 60_000 },
  lookup: { limit: 60, windowMs: 60_000 },
  write: { limit: 60, windowMs: 60_000 },
  upload: { limit: 30, windowMs: 60_000 },
  render: { limit: 40, windowMs: 60_000 },
} as const;

export type RateLimitName = keyof typeof RATE_LIMITS;

export function rateLimit(req: Request, name: RateLimitName, scope = ""): NextResponse | null {
  const { limit, windowMs } = RATE_LIMITS[name];
  const key = `${name}:${scope}:${clientKey(req)}`;
  const result = allowRequest(key, limit, windowMs);
  if (result.ok) return null;
  return NextResponse.json(
    { error: "Слишком много запросов. Подождите немного и повторите." },
    { status: 429, headers: { "Retry-After": String(Math.max(1, result.retryAfter)) } },
  );
}
