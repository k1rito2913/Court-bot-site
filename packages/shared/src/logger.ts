import pino, { type Logger } from "pino";

// Скрытие секретов в логах.
const SECRET_KEYS = [
  "token",
  "access_token",
  "refresh_token",
  "password",
  "secret",
  "client_secret",
  "apiKey",
  "cookie",
  "authorization",
  "credentials",
  "DISCORD_BOT_TOKEN",
  "DISCORD_CLIENT_SECRET",
  "DATABASE_URL",
  "SESSION_SECRET",
  "RENDER_SECRET",
];

const SECRET_HEADERS = ["authorization", "cookie", "x-render-key", "set-cookie"];

export const REDACT_PATHS = [
  ...SECRET_KEYS.flatMap((key) => [key, `*.${key}`, `*.*.${key}`]),
  ...SECRET_HEADERS.flatMap((header) => [`headers["${header}"]`, `*.headers["${header}"]`, `*.*.headers["${header}"]`]),
];

function prettyTransport(): { transport: pino.TransportSingleOptions } | Record<string, never> {
  try {
    require.resolve("pino-pretty");
  } catch {
    return {};
  }

  return {
    transport: {
      target: "pino-pretty",
      options: { colorize: true, translateTime: "SYS:standard", ignore: "pid,hostname" },
    },
  };
}

export function createLogger(
  options: { level?: string; name: string; pretty?: boolean },
  destination?: pino.DestinationStream,
): Logger {
  const config = {
    name: options.name,
    level: options.level ?? "info",
    redact: { paths: REDACT_PATHS, censor: "[redacted]" },
    ...(options.pretty && !destination ? prettyTransport() : {}),
  };
  return destination ? pino(config, destination) : pino(config);
}

export type { Logger };
