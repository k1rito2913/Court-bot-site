import type { Logger } from "@court/shared";
import type { PrismaClient, Prisma } from "./generated/client";

export type LogLevel = "debug" | "info" | "warn" | "error";

export interface SystemLogEntry {
  level: LogLevel;
  source: string;
  message: string;
  serverId?: string | null;
  context?: Record<string, unknown>;
}

const PERSISTED: LogLevel[] = ["info", "warn", "error"];

const SECRET_KEYS = /token|secret|password|apikey|cookie|authorization|credential|dsn|url$/i;

function sanitizeValue(value: unknown, depth: number): unknown {
  if (typeof value === "string") return value.length > 1_000 ? `${value.slice(0, 1_000)}…` : value;
  if (!value || typeof value !== "object" || value instanceof Date) return value;
  if (depth >= 5) return "[вложенные данные]";
  if (Array.isArray(value)) return value.slice(0, 50).map((item) => sanitizeValue(item, depth + 1));
  return sanitize(value as Record<string, unknown>, depth + 1);
}

function sanitize(context: Record<string, unknown>, depth = 0): Record<string, unknown> {
  const clean: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(context)) {
    clean[key] = SECRET_KEYS.test(key) ? "[скрыто]" : sanitizeValue(value, depth);
  }

  return clean;
}

// Журнал системы.
export class SystemLogger {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly logger: Logger,
    private readonly source: string,
  ) {}

  child(source: string): SystemLogger {
    return new SystemLogger(this.prisma, this.logger, source);
  }

  debug(message: string, context: Record<string, unknown> = {}): void {
    this.write({ level: "debug", source: this.source, message, context });
  }

  info(message: string, context: Record<string, unknown> = {}): void {
    this.write({ level: "info", source: this.source, message, context });
  }

  warn(message: string, context: Record<string, unknown> = {}): void {
    this.write({ level: "warn", source: this.source, message, context });
  }

  error(message: string, context: Record<string, unknown> = {}): void {
    this.write({ level: "error", source: this.source, message, context });
  }

  private write(entry: SystemLogEntry): void {
    const context = sanitize(entry.context ?? {});
    this.logger[entry.level]({ source: entry.source, ...context }, entry.message);

    if (!PERSISTED.includes(entry.level)) return;

    void this.prisma.systemLog
      .create({
        data: {
          level: entry.level,
          source: entry.source,
          message: entry.message.slice(0, 2_000),
          serverId: entry.serverId ?? null,
          context: context as Prisma.InputJsonValue,
        },
      })
      .catch((err: unknown) => {
        this.logger.warn(
          { err: err instanceof Error ? err.message : String(err) },
          "Не удалось записать системный журнал",
        );
      });
  }

  async purgeOlderThan(days: number): Promise<number> {
    const result = await this.prisma.systemLog.deleteMany({
      where: { createdAt: { lte: new Date(Date.now() - days * 86_400_000) } },
    });
    return result.count;
  }
}
