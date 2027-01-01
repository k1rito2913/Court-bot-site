import {
  DeadlineService,
  type CaseCardRepository,
  type DeadlineRepository,
  type NotificationOutbox,
} from "@court/core";
import type { Logger } from "@court/shared";

export interface DeadlineServerConfig {
  id: string;
  deadlineWarningHours: number;
  deadlineEscalationHours: number;
}

export interface DeadlineJobDeps {
  deadlines: DeadlineRepository;
  outbox: NotificationOutbox;
  cases: CaseCardRepository;
  logger: Logger;
  servers: DeadlineServerConfig[];
}

// Проверка сроков.
export async function runDeadlineSweep(deps: DeadlineJobDeps): Promise<void> {
  const resolveCase = async (caseId: string) => {
    const card = await deps.cases.getCard(caseId);
    if (!card) throw new Error(`Обращение ${caseId} не найдено`);

    const judge = card.assignees.find((a) => a.role === "JUDGE") ?? null;

    return {
      serverId: card.serverId,
      title: card.title,
      url: card.url,
      assigneeDiscordId: judge?.discordUserId ?? null,
    };
  };

  for (const server of deps.servers) {
    const service = new DeadlineService(
      {
        deadlines: deps.deadlines,
        outbox: deps.outbox,
        clock: { now: () => new Date() },
        logger: deps.logger,
      },
      {
        warningHours: server.deadlineWarningHours,
        escalationHours: server.deadlineEscalationHours,
        batchSize: 200,
        serverId: server.id,
      },
    );

    const result = await service.sweep(resolveCase);

    if (result.warned + result.overdue + result.escalated > 0) {
      deps.logger.info({ serverId: server.id, ...result }, "Проверка сроков ответа завершена");
    }
  }
}
