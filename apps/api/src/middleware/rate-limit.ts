import type { FastifyInstance, FastifyRequest } from "fastify";

// Лимит запросов.
type Bucket = { count: number; resetAt: number };
type Rule = { name: string; limit: number; windowMs: number; match: (url: string, method: string) => boolean };

const MAX_KEYS = 20_000;

const RULES: Rule[] = [
  { name: "auth", limit: 20, windowMs: 60_000, match: (url) => url.startsWith("/api/auth/discord") },
  { name: "render", limit: 30, windowMs: 60_000, match: (url) => url.startsWith("/api/render/") || /^\/api\/servers\/[^/]+\/render\//.test(url) },
  { name: "client-log", limit: 30, windowMs: 60_000, match: (url) => url.startsWith("/api/logs/client") },
  // Ответы на формы и изображения к ним принимаются без входа — лимит жёстче.
  { name: "form-submit", limit: 20, windowMs: 60_000, match: (url, method) => method === "POST" && url.startsWith("/api/public/forms/") },
  { name: "public", limit: 120, windowMs: 60_000, match: (url) => url.startsWith("/api/public/") },
  { name: "api", limit: 1_200, windowMs: 60_000, match: (url) => url.startsWith("/api/") },
];

export function createRateLimiter(maxKeys = MAX_KEYS) {
  const buckets = new Map<string, Bucket>();

  return (key: string, limit: number, windowMs: number, now = Date.now()): number => {
    const bucket = buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      buckets.delete(key);
      buckets.set(key, { count: 1, resetAt: now + windowMs });
      if (buckets.size > maxKeys) {
        for (const [k, b] of buckets) if (b.resetAt <= now) buckets.delete(k);
        for (const k of buckets.keys()) {
          if (buckets.size <= maxKeys) break;
          if (k !== key) buckets.delete(k);
        }
      }
      return 0;
    }
    bucket.count += 1;
    return bucket.count > limit ? Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)) : 0;
  };
}

export function registerRateLimit(app: FastifyInstance): void {
  const allow = createRateLimiter();

  app.addHook("onRequest", async (request: FastifyRequest, reply) => {
    const url = request.url;
    if (url === "/api/health" || url === "/api/live" || url === "/api/ready") return;
    const rule = RULES.find((r) => r.match(url, request.method));
    if (!rule) return;

    const retryAfter = allow(`${rule.name}:${request.ip}`, rule.limit, rule.windowMs);
    if (retryAfter > 0) {
      return reply
        .code(429)
        .header("Retry-After", String(retryAfter))
        .send({ error: "RATE_LIMITED", message: "Слишком много запросов. Подождите немного и повторите." });
    }
  });
}
