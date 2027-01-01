import { config as loadDotenv } from "dotenv";
import { z } from "zod";
import { parseDiscordIdList } from "./rules";

loadDotenv({ quiet: true });

// Пустая строка = не задано.
const optionalString = <T extends z.ZodTypeAny>(schema: T) =>
  z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? undefined : v), schema.optional());

const csv = (v: string | undefined): string[] =>
  (v ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  LOG_LEVEL: z.enum(["trace", "debug", "info", "warn", "error", "fatal"]).default("info"),

  DISCORD_BOT_TOKEN: z.string().min(1),
  DISCORD_CLIENT_ID: z.string().min(1),
  DISCORD_CLIENT_SECRET: optionalString(z.string()),
  DISCORD_DEV_GUILD_ID: optionalString(z.string()),
  DISCORD_CASE_COMMAND_ID: optionalString(z.string()),
  SYSTEM_ADMIN_DISCORD_IDS: optionalString(z.string()),

  DATABASE_URL: z.url(),
  REDIS_URL: z.url(),

  API_PORT: z.coerce.number().int().positive().default(3001),
  API_HOST: z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? undefined : v), z.string().min(1).default("127.0.0.1")),
  PUBLIC_WEB_URL: z.url().default("http://localhost:5173"),
  SITE_PUBLIC_URL: optionalString(z.url()),
  CALENDAR_PUBLIC_URL: optionalString(z.url()),
  // Отдельный адрес публичных форм, например https://forms.example.com. Пусто — формы на /f/ панели.
  FORMS_PUBLIC_URL: optionalString(z.url()),
  SITE_HEALTH_URL: optionalString(z.url()),
  COURT_GUILD_ID: optionalString(z.string()),
  OAUTH_REDIRECT_URI: optionalString(z.url()),
  SESSION_SECRET: optionalString(z.string().min(32)),
  SESSION_TTL_HOURS: z.coerce.number().int().positive().default(720),
  SESSION_MAX_AGE_HOURS: z.coerce.number().int().positive().default(2_160),
  RENDER_SECRET: optionalString(z.string().min(32)),
  CORS_ORIGINS: optionalString(z.string()),
  TRUST_PROXY: optionalString(z.string().max(500)),
  SESSION_COOKIE_SECURE: optionalString(z.enum(["true", "false"])),
  SESSION_COOKIE_SAMESITE: optionalString(z.enum(["lax", "none", "strict"])),
  SESSION_COOKIE_DOMAIN: optionalString(z.string()),

  WORKER_ENABLED: z
    .string()
    .default("true")
    .transform((v) => v === "true"),
  DEADLINE_SWEEP_CRON: z.string().default("*/1 * * * *"),
  NOTIFICATION_DISPATCH_CRON: z.string().default("*/1 * * * *"),
  JOB_LOCK_TTL_SECONDS: z.coerce.number().int().positive().default(600),
  AUDIT_TECH_RETENTION_DAYS: z.coerce.number().int().min(7).default(90),

  PARSER_MAX_RETRIES: z.coerce.number().int().min(0).default(3),
  PARSER_RETRY_BASE_DELAY_MS: z.coerce.number().int().positive().default(1_000),
  PARSER_USER_AGENT: z.string().default("CourtBot/1.0"),
  PARSER_MIN_REQUEST_INTERVAL_MS: z.coerce.number().int().min(0).default(1_000),
});

export type RawEnv = z.infer<typeof schema>;

export type AppRole = "bot" | "worker" | "api";

export interface AppEnv extends RawEnv {
  systemAdminDiscordIds: string[];
  corsOrigins: string[];
  isProduction: boolean;
  sessionCookie: { secure: boolean; sameSite: "lax" | "none" | "strict" };
}

let cached: AppEnv | null = null;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): AppEnv {
  if (cached) return cached;

  const parsed = schema.safeParse(source);
  if (!parsed.success) {
    const details = parsed.error.issues.map((i) => `  - ${i.path.join(".")}: ${i.message}`).join("\n");
    throw new Error(`Некорректная конфигурация окружения:\n${details}`);
  }

  const overHttps = parsed.data.PUBLIC_WEB_URL.startsWith("https://");
  const sameSite = parsed.data.SESSION_COOKIE_SAMESITE ?? "lax";

  cached = {
    ...parsed.data,
    systemAdminDiscordIds: parseDiscordIdList(parsed.data.SYSTEM_ADMIN_DISCORD_IDS),
    corsOrigins: csv(parsed.data.CORS_ORIGINS),
    isProduction: parsed.data.NODE_ENV === "production",
    sessionCookie: {
      secure:
        parsed.data.SESSION_COOKIE_SECURE === "true" ||
        (parsed.data.SESSION_COOKIE_SECURE !== "false" && overHttps) ||
        sameSite === "none",
      sameSite,
    },
  };
  return cached;
}

export function resetEnvCache(): void {
  cached = null;
}

// Переменные под процесс.
export function requireEnv(env: AppEnv, role: AppRole): void {
  const missing: string[] = [];

  if (role === "api" && !env.SESSION_SECRET) {
    missing.push(
      'SESSION_SECRET — node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))"',
    );
  }

  if (missing.length > 0) {
    throw new Error(
      `Для процесса «${role}» не заданы обязательные переменные:\n${missing.map((m) => `  - ${m}`).join("\n")}`,
    );
  }
}
