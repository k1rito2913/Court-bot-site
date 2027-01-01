import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { ZodError, type ZodType } from "zod";
import { botLogger } from "@/lib/bot/runtime";

// Ошибки API.
export class ApiError extends Error {
  readonly status: number;
  readonly code?: string;

  constructor(message: string, status = 400, code?: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

export const notFound = (what = "Запись не найдена") => new ApiError(what, 404);
export const conflict = (why: string, code?: string) => new ApiError(why, 409, code);

export const VERSION_CONFLICT = "VERSION_CONFLICT";

function log(): { error(details: object, message: string): void } {
  try {
    return botLogger();
  } catch {
    return console;
  }
}

export function logApiFailure(error: unknown, context: Record<string, unknown>) {
  const requestId = crypto.randomUUID().slice(0, 8);
  const details = {
    requestId,
    ...context,
    err: error instanceof Error ? error.message : String(error),
    stack: error instanceof Error ? error.stack : undefined,
  };
  try {
    log().error(details, "Ошибка API");
  } catch {
    console.error("[site] Ошибка API", details);
  }
  void import("@/lib/heartbeat")
    .then(({ recordSiteError }) =>
      recordSiteError(error, String(context.path ?? context.url ?? context.route ?? "API"), String(context.method ?? "")),
    )
    .catch(() => undefined);
  return requestId;
}

function requestContext(req: Request) {
  try {
    const url = new URL(req.url);
    return { method: req.method, path: url.pathname };
  } catch {
    return { method: req.method };
  }
}

// Служебные исключения Next не перехватываем.
export function isNextControlFlow(error: unknown) {
  const digest = (error as { digest?: unknown } | null)?.digest;
  return typeof digest === "string" && (digest === "DYNAMIC_SERVER_USAGE" || digest === "NEXT_NOT_FOUND" || digest.startsWith("NEXT_REDIRECT"));
}

export function apiFailure(error: unknown, req: Request): NextResponse {
  if (isNextControlFlow(error)) throw error;
  if (error instanceof ZodError) {
    const issues = error.issues.map((issue) => ({ field: issue.path.join(".") || "body", message: issue.message }));
    return NextResponse.json({ error: issues[0]?.message || "Проверьте заполнение полей", issues }, { status: 400 });
  }
  if (error instanceof ApiError) {
    if (error.status >= 500) logApiFailure(error, requestContext(req));
    return NextResponse.json(error.code ? { error: error.message, code: error.code } : { error: error.message }, { status: error.status });
  }
  // P2002 = 409.
  if (isUniqueViolation(error)) {
    return NextResponse.json({ error: "Такая запись уже есть — вероятно, её только что создали. Обновите страницу." }, { status: 409 });
  }
  const requestId = logApiFailure(error, requestContext(req));
  return NextResponse.json({ error: "Внутренняя ошибка сервера. Сообщите администратору код обращения.", requestId }, { status: 500 });
}

type Handler<C> = (req: Request, context: C) => Promise<Response> | Response;

type NextRouteContext<C> = C extends { params: infer P } ? Omit<C, "params"> & { params: Promise<P> } : C;

// Обёртка маршрута.
export function apiRoute<C = unknown>(handler: Handler<C>) {
  return async (req: Request, context: NextRouteContext<C>): Promise<Response> => {
    try {
      const withParams = context as { params?: unknown } | undefined;
      const resolved = withParams && typeof withParams === "object" && "params" in withParams ? { ...withParams, params: await withParams.params } : context;
      return await handler(req, resolved as C);
    } catch (error) {
      return apiFailure(error, req);
    }
  };
}

export async function parseBody<T>(req: Request, schema: ZodType<T>): Promise<T> {
  const raw = await req.json().catch(() => undefined);
  if (raw === undefined) throw new ApiError("Тело запроса должно быть корректным JSON", 400);
  return schema.parse(raw);
}

export function parseQuery<T>(req: Request, schema: ZodType<T>): T {
  return schema.parse(Object.fromEntries(new URL(req.url).searchParams));
}

export function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: unknown }).code === "P2002";
}

export async function withUniqueConflict<T>(message: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (isUniqueViolation(error)) throw conflict(message);
    throw error;
  }
}
