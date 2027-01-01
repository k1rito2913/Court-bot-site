import type { AppEnv, Logger } from "@court/shared";
import type { PrismaClient, SystemLogger } from "@court/db";
import type { ApprovalMessenger, DiscordSync, MessageDelivery } from "@court/notifications";
import type { CaseInfoRepository } from "@court/core";
import type { ApprovalService } from "./approvals";
import type { RecoveryService } from "./recovery";
import type { DiscordDirectoryClient } from "@court/notifications";
import type { SessionService } from "./auth/session";
import type { DiscordOAuth } from "./auth/oauth";

// Контекст роутов.
export interface AppContext {
  prisma: PrismaClient;
  sessions: SessionService;
  oauth: DiscordOAuth;
  sync: DiscordSync;
  cases: CaseInfoRepository;
  approvals: ApprovalService;
  messenger: ApprovalMessenger;
  // Отправка в Discord ботом или вебхуком — ответы на формы.
  delivery: MessageDelivery;
  recovery: RecoveryService;
  discord: DiscordDirectoryClient;
  env: AppEnv;
  logger: Logger;
  journal: SystemLogger;
  deferOutboxSignal?: boolean;
}

declare module "fastify" {
  interface FastifyRequest {
    currentUser?: import("./auth/session").SessionUser;
    serverId?: string;
    accessRole?: import("@court/core").AccessRole;
    accessGrant?: import("@court/core").AccessGrant;
    auditWritten?: boolean;
    errorJournaled?: boolean;
    sessionUserId?: string;
  }
}
