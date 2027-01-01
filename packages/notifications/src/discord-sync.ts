import type { CaseInfoRepository } from "@court/core";
import { ApprovalMessenger } from "./approvals";
import { DiscordRestDelivery } from "./delivery";
import { NotificationDispatcher } from "./dispatcher";
import { DiscordRecoveryClient } from "./recovery-client";
import { DiscordSync } from "./sync";
import {
  PrismaCaseCardRepository,
  PrismaChannelBindingRepository,
  PrismaNotificationRepository,
  PrismaRoleBindingRepository,
  PrismaStaffBoardRepository,
  PrismaWorkloadRepository,
  SafeArtifactRecorder,
  SqlDiscordArtifactRepository,
  prismaExecutor,
  type PrismaClient,
} from "@court/db";
import type { Logger } from "@court/shared";

export interface DiscordComposition {
  sync: DiscordSync;
  messenger: ApprovalMessenger;
  cases: CaseInfoRepository & PrismaCaseCardRepository;
  dispatcher: NotificationDispatcher;
  delivery: DiscordRestDelivery;
  discord: DiscordRecoveryClient;
  artifacts: SqlDiscordArtifactRepository;
}

// Синхронизация с Discord.
export function createDiscordSync(
  prisma: PrismaClient,
  botToken: string,
  logger: Logger,
  caseCommandId?: string | null,
): DiscordComposition {
  const artifacts = new SqlDiscordArtifactRepository(prismaExecutor(prisma));
  const delivery = new DiscordRestDelivery(botToken, new SafeArtifactRecorder(artifacts, logger));
  const bindings = new PrismaChannelBindingRepository(prisma);
  const cases = new PrismaCaseCardRepository(prisma);
  const roles = new PrismaRoleBindingRepository(prisma);

  const sync = new DiscordSync({
    delivery,
    bindings,
    staff: new PrismaStaffBoardRepository(prisma),
    workload: new PrismaWorkloadRepository(prisma),
    cases,
    caseInfo: cases,
    caseCommandId,
    logger,
  });

  return {
    cases,
    sync,
    delivery,
    artifacts,
    discord: new DiscordRecoveryClient(botToken),
    messenger: new ApprovalMessenger({
      delivery,
      bindings,
      roles,
      caseInfo: cases,
      cases,
      logger,
    }),
    dispatcher: new NotificationDispatcher(
      {
        notifications: new PrismaNotificationRepository(prisma),
        sync,
        delivery,
        cases,
        roles,
        logger,
      },
      {
        batchSize: 1,
        concurrency: 1,
        maxAttempts: 5,
        retryBaseDelayMs: 10_000,
        caseCommandId: caseCommandId ?? null,
      },
    ),
  };
}
