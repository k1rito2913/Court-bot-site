import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import fastifyStatic from "@fastify/static";
import type { FastifyInstance } from "fastify";
import type { Logger } from "@court/shared";

// Где лежит собранная панель.
export function webDistCandidates(here = __dirname, override = process.env.WEB_DIST_DIR): string[] {
  if (override) return [resolve(override)];
  return [resolve(here, "..", "..", "web", "dist"), resolve(here, "..", "..", "..", "web", "dist")];
}

export async function registerWebStatic(app: FastifyInstance, logger: Logger, production = process.env.NODE_ENV === "production"): Promise<boolean> {
  const candidates = webDistCandidates();
  const root = candidates.find((dir) => existsSync(join(dir, "index.html")));

  if (!root) {
    const message = "Сборка панели не найдена — API работает без раздачи статики (npm run build:web)";
    if (production) logger.warn({ looked: candidates }, message);
    else logger.info({ looked: candidates }, message);
    return false;
  }

  await app.register(fastifyStatic, { root, prefix: "/", wildcard: false });

  app.setNotFoundHandler((request, reply) => {
    if (request.url.startsWith("/api/")) {
      return reply.code(404).send({ error: "NOT_FOUND", message: "Маршрут не найден" });
    }
    return reply.sendFile("index.html");
  });

  logger.info({ root }, "Панель раздаётся вместе с API");
  return true;
}
