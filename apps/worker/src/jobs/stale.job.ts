import {
  StaleCaseService,
  supervisorRoleIds,
  type NotificationOutbox,
  type RoleBindingRepository,
  type StaleRepository,
} from "@court/core";
import type { Logger } from "@court/shared";
import type { PrismaClient } from "@court/db";

export interface StaleJobDeps {
  prisma: PrismaClient;
  cases: StaleRepository;
  roles: RoleBindingRepository;
  outbox: NotificationOutbox;
  logger: Logger;
}

// Обращения без движения.
export async function runStaleSweep(deps: StaleJobDeps): Promise<void> {
  const servers = await deps.prisma.server.findMany({
    where: { deletedAt: null, isActive: true },
    select: { id: true, staleReminderHours: true, staleRepeatHours: true },
  });

  for (const server of servers) {
    const supervisors = await supervisorRoleIds(deps.roles, server.id);

    const service = new StaleCaseService(
      {
        cases: deps.cases,
        outbox: deps.outbox,
        clock: { now: () => new Date() },
        logger: deps.logger,
      },
      {
        thresholdHours: server.staleReminderHours,
        repeatHours: server.staleRepeatHours,
        batchSize: 100,
      },
    );

    await service.sweep(server.id, supervisors);
  }
}
