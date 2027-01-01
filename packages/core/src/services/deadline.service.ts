import type { Logger } from "@court/shared";
import type { Clock, DeadlineRepository, NotificationOutbox } from "../ports";

export interface DeadlineSweepConfig {
  warningHours: number;
  escalationHours: number;
  batchSize: number;
  serverId?: string;
}

export interface DeadlineSweepResult {
  warned: number;
  overdue: number;
  escalated: number;
}

export interface DeadlineCaseContext {
  serverId: string;
  title: string;
  url: string;
  assigneeDiscordId: string | null;
}

export const ESCALATION = { WARNING: 1, OVERDUE: 2, ESCALATED: 3 } as const;

// Сроки ответа.
export class DeadlineService {
  constructor(
    private readonly deps: {
      deadlines: DeadlineRepository;
      outbox: NotificationOutbox;
      clock: Clock;
      logger: Logger;
    },
    private readonly config: DeadlineSweepConfig,
  ) {}

  async sweep(resolveCase: (caseId: string) => Promise<DeadlineCaseContext>): Promise<DeadlineSweepResult> {
    const now = this.deps.clock.now();
    const result: DeadlineSweepResult = { warned: 0, overdue: 0, escalated: 0 };

    const escalateBefore = new Date(now.getTime() - this.config.escalationHours * 3_600_000);
    const candidates = await this.deps.deadlines.listDueForEscalation({
      now,
      warnBefore: new Date(now.getTime() + this.config.warningHours * 3_600_000),
      escalateBefore,
      limit: this.config.batchSize,
      serverId: this.config.serverId,
    });

    for (const deadline of candidates) {
      if (deadline.state !== "PENDING" && deadline.state !== "OVERDUE") continue;

      const level = deadline.dueAt <= escalateBefore
        ? ESCALATION.ESCALATED
        : deadline.dueAt <= now ? ESCALATION.OVERDUE : ESCALATION.WARNING;
      if (level <= deadline.escalationLevel) continue;

      const context = await resolveCase(deadline.caseId);

      await this.deps.outbox.enqueue({
        serverId: context.serverId,
        eventType: level === ESCALATION.WARNING ? "DEADLINE_SOON" : "DEADLINE_OVERDUE",
        dedupeKey: `deadline:${deadline.id}:level:${level}`,
        payload: {
          deadlineId: deadline.id,
          caseId: deadline.caseId,
          caseTitle: context.title,
          caseUrl: context.url,
          assigneeDiscordId: context.assigneeDiscordId,
          dueAt: deadline.dueAt.toISOString(),
        },
      });

      await this.deps.deadlines.markEscalated(deadline.id, level, now);

      if (level === ESCALATION.WARNING) result.warned++;
      else if (level === ESCALATION.OVERDUE) result.overdue++;
      else result.escalated++;

      this.deps.logger.info(
        { deadlineId: deadline.id, caseId: deadline.caseId, level },
        "Дедлайн эскалирован",
      );
    }

    return result;
  }
}
