import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { STYLE_SEAL_IMAGE } from "@court/core";
import { AppError, renderSecretFrom, signRenderToken } from "@court/shared";
import type { AppContext } from "../context";
import { createRateLimiter } from "../middleware/rate-limit";
import { SCOPES, type Guards } from "../middleware/rbac";

const body = z.object({
  content: z.string().max(400_000),
  style: z.string().max(40),
  placeholders: z.boolean().optional(),
  backgroundOnly: z.boolean().optional(),
});

const RENDER_PER_USER = { limit: 40, windowMs: 60_000 };

// Листы шаблонов.
export function registerRenderRoutes(app: FastifyInstance, ctx: AppContext, guards: Guards): void {
  const siteUrl = () =>
    (process.env.RENDER_SITE_URL || ctx.env.SITE_HEALTH_URL || ctx.env.SITE_PUBLIC_URL || "http://localhost:3100").replace(/\/+$/, "");
  const perUser = createRateLimiter(5_000);

  app.post(
    "/api/servers/:serverId/render/sheet",
    { preHandler: guards.requireServerAccess(SCOPES.docflowManage) },
    async (request, reply) => {
      const retryAfter = perUser(`render:${request.currentUser!.userId}`, RENDER_PER_USER.limit, RENDER_PER_USER.windowMs);
      if (retryAfter > 0) {
        reply.header("Retry-After", String(retryAfter));
        throw new AppError("Слишком много листов подряд. Подождите немного и повторите.", "RATE_LIMITED", 429);
      }

      const input = body.parse(request.body);
      let response: Response;
      try {
        response = await fetch(`${siteUrl()}/api/render/preview`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-render-key": signRenderToken(renderSecretFrom(ctx.env), "preview", "internal"),
          },
          body: JSON.stringify({ kind: "document", ...input }),
          signal: AbortSignal.timeout(60_000),
        });
      } catch {
        throw new AppError("Сайт не отвечает — лист нарисовать не удалось", "RENDER_UNAVAILABLE", 502);
      }
      const data = (await response.json().catch(() => ({}))) as { pages?: unknown; error?: string };
      if (!response.ok) throw new AppError(data.error || "Лист нарисовать не удалось", "RENDER_FAILED", 502);
      return { pages: data.pages ?? [] };
    },
  );

  // Картинки встроенного оформления (герб, печати) для редактора шаблонов: лежат на сайте, панель берёт их отсюда.
  app.get(
    "/api/servers/:serverId/render/asset/:name",
    { preHandler: guards.requireServerAccess(SCOPES.docflowManage) },
    async (request, reply) => {
      const { name } = z.object({ name: z.string().max(60) }).parse(request.params);
      if (!SHEET_ASSETS.has(name)) throw new AppError("Файл не найден", "NOT_FOUND", 404);
      let response: Response;
      try {
        response = await fetch(`${siteUrl()}/assets/${name}`, { signal: AbortSignal.timeout(20_000) });
      } catch {
        throw new AppError("Сайт не отвечает — картинку получить не удалось", "RENDER_UNAVAILABLE", 502);
      }
      if (!response.ok) throw new AppError("Файл не найден", "NOT_FOUND", 404);
      reply.header("Content-Type", response.headers.get("content-type") ?? "image/png");
      reply.header("Cache-Control", "private, max-age=86400");
      return reply.send(Buffer.from(await response.arrayBuffer()));
    },
  );
}

const SHEET_ASSETS = new Set(["court-emblem.png", "honorable-seal.svg", ...Object.values(STYLE_SEAL_IMAGE)]);
