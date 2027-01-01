import type {
  CaseInfoRepository,
  NotificationRepository,
  RoleBindingRepository,
} from "@court/core";
import type { Logger } from "@court/shared";
import {
  NotificationDispatcher,
  type DiscordSync,
  type MessageDelivery,
} from "@court/notifications";

export interface NotificationJobDeps {
  notifications: NotificationRepository;
  sync: DiscordSync;
  delivery: MessageDelivery;
  cases: CaseInfoRepository;
  roles: RoleBindingRepository;
  caseCommandId?: string | null;
  logger: Logger;
}

const LEASE_MS = 5 * 60_000;

const MAX_ATTEMPTS = 5;

// Доставка уведомлений.
export async function runNotificationDispatch(deps: NotificationJobDeps): Promise<void> {
  const reaped = await deps.notifications.reapStale(new Date(), LEASE_MS, MAX_ATTEMPTS);

  if (reaped.requeued > 0 || reaped.deadLettered > 0) {
    deps.logger.warn(
      { requeued: reaped.requeued, deadLettered: reaped.deadLettered, leaseMs: LEASE_MS },
      "Возвращены уведомления, зависшие в обработке",
    );
  }

  const dispatcher = new NotificationDispatcher(deps, {
    batchSize: 25,
    concurrency: 4,
    maxAttempts: 5,
    retryBaseDelayMs: 10_000,
    caseCommandId: deps.caseCommandId ?? null,
  });

  await dispatcher.dispatchPending(new Date());
}
