import type { FastifyInstance } from "fastify";
import { AppError, type AppEnv } from "@court/shared";

const MUTATING = new Set(["POST", "PUT", "PATCH", "DELETE"]);

// Проверка Origin (CSRF).
export function registerOriginGuard(app: FastifyInstance, env: AppEnv): void {
  const allowed = new Set(
    // Со страницы форм отправляют ответы и начинают вход через Discord.
    [env.PUBLIC_WEB_URL, env.FORMS_PUBLIC_URL, ...env.corsOrigins].filter((v): v is string => Boolean(v)).map(normalize),
  );

  app.addHook("onRequest", async (request) => {
    if (!MUTATING.has(request.method)) return;

    const origin = request.headers.origin;
    if (!origin) return;

    if (!allowed.has(normalize(origin))) {
      throw new AppError("Запрос с недопустимого источника", "FORBIDDEN_ORIGIN", 403);
    }
  });
}

function normalize(value: string): string {
  try {
    const url = new URL(value);
    return `${url.protocol}//${url.host}`;
  } catch {
    return value;
  }
}
