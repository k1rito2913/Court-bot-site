import * as core from "@court/core";
import * as db from "@court/db";
import type { PrismaClient } from "@court/db";
import { DiscordDirectoryClient, type ApprovalMessenger, type DirectoryMember, type DiscordSync } from "@court/notifications";
import { createDiscordSync } from "@court/notifications/discord-sync";
import { createLogger, type Logger } from "@court/shared";

export type BotPrisma = PrismaClient;
export type { DirectoryMember };

export const botDb = () => db;
export const botCore = () => core;

type Discord = { sync: Pick<DiscordSync, "caseChanged">; messenger: ApprovalMessenger };

const store = globalThis as unknown as {
  __courtBot?: { prisma?: PrismaClient; logger?: Logger; discord?: Discord; directory?: DiscordDirectoryClient | null; sessions?: db.SessionService };
};
const state = (store.__courtBot ??= {});

// Сессии.
export function botSessions(): db.SessionService {
  if (!state.sessions) {
    const ttlHours = Number(process.env.SESSION_TTL_HOURS) > 0 ? Number(process.env.SESSION_TTL_HOURS) : 720;
    const maxAgeHours = Number(process.env.SESSION_MAX_AGE_HOURS) > 0 ? Number(process.env.SESSION_MAX_AGE_HOURS) : undefined;
    state.sessions = new db.SessionService(botPrisma(), ttlHours, botLogger(), maxAgeHours);
  }
  return state.sessions;
}

export function botLogger(): Logger {
  if (!state.logger) {
    state.logger = createLogger({ name: "site", level: process.env.LOG_LEVEL || "info", pretty: process.env.NODE_ENV !== "production" });
  }
  return state.logger;
}

export function botPrisma(): PrismaClient {
  if (!state.prisma) {
    if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL не задан: сайт работает только с БД court-bot.");
    state.prisma = db.getPrisma(process.env.DATABASE_URL, botLogger());
  }
  return state.prisma;
}

// Ошибки Discord не ломают действие.
function safe<T extends object>(target: T | null, label: string): T {
  return new Proxy({} as T, {
    get(_t, prop) {
      return async (...args: unknown[]) => {
        const fn = target ? (target as Record<string | symbol, unknown>)[prop] : undefined;
        if (typeof fn !== "function") return null;
        try {
          return await (fn as (...a: unknown[]) => unknown).apply(target, args);
        } catch (error) {
          botLogger().warn({ err: error instanceof Error ? error.message : String(error), op: `${label}.${String(prop)}` }, "Discord: действие не выполнено");
          return null;
        }
      };
    },
  });
}

export function botDiscord(): Discord {
  if (!state.discord) {
    let composition: Discord | null = null;
    if (process.env.DISCORD_BOT_TOKEN) {
      try {
        composition = createDiscordSync(botPrisma(), process.env.DISCORD_BOT_TOKEN, botLogger(), process.env.DISCORD_CASE_COMMAND_ID || null);
      } catch (error) {
        botLogger().warn({ err: error instanceof Error ? error.message : String(error) }, "Discord-синхронизация недоступна");
      }
    }
    state.discord = {
      sync: safe(composition?.sync ?? null, "sync"),
      messenger: safe(composition?.messenger ?? null, "messenger"),
    };
  }
  return state.discord;
}

export function botDiscordDirectory(): DiscordDirectoryClient | null {
  if (!process.env.DISCORD_BOT_TOKEN) return null;
  if (state.directory === undefined) state.directory = new DiscordDirectoryClient(process.env.DISCORD_BOT_TOKEN, botLogger());
  return state.directory;
}
