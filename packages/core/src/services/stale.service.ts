import type { Logger } from "@court/shared";
import type { Clock, NotificationOutbox } from "../ports";

export interface StaleCase {
  id: string;
  serverId: string;
  title: string;
  url: string;
  since: Date;
  remindedAt: Date | null;
  mutedUntil: Date | null;
}

export interface StaleRepository {
  listStale(serverId: string, olderThan: Date, limit: number): Promise<StaleCase[]>;
  markReminded(caseId: string, at: Date): Promise<void>;
}

export interface StaleConfig {
  thresholdHours: number;
  repeatHours: number;
  batchSize: number;
}

export interface StaleSweepResult {
  reminded: number;
  muted: number;
}

// Напоминания о простое.
export class StaleCaseService {
  constructor(
    private readonly deps: {
      cases: StaleRepository;
      outbox: NotificationOutbox;
      clock: Clock;
      logger: Logger;
    },
    private readonly config: StaleConfig,
  ) {}

  async sweep(serverId: string, supervisorRoleIds: string[]): Promise<StaleSweepResult> {
    const result: StaleSweepResult = { reminded: 0, muted: 0 };
    const now = this.deps.clock.now();

    if (supervisorRoleIds.length === 0) return result;

    const threshold = new Date(now.getTime() - this.config.thresholdHours * 3_600_000);
    const candidates = await this.deps.cases.listStale(serverId, threshold, this.config.batchSize);

    for (const item of candidates) {
      if (item.mutedUntil && item.mutedUntil > now) {
        result.muted++;
        continue;
      }

      if (item.remindedAt && item.remindedAt >= item.since) {
        const nextAt = new Date(item.remindedAt.getTime() + this.config.repeatHours * 3_600_000);
        if (now < nextAt) continue;
      }

      const idleHours = Math.floor((now.getTime() - item.since.getTime()) / 3_600_000);

      await this.deps.outbox.enqueue({
        serverId: item.serverId,
        eventType: "CASE_STALE",
        dedupeKey: `stale:${item.id}:${item.since.getTime()}:${Math.floor(idleHours / this.config.repeatHours)}`,
        payload: {
          caseId: item.id,
          caseTitle: item.title,
          caseUrl: item.url,
          idleSince: item.since.toISOString(),
          idleHours,
          overrideMentions: supervisorRoleIds.map((roleId) => `role:${roleId}`),
        },
      });

      await this.deps.cases.markReminded(item.id, now);
      result.reminded++;
    }

    if (result.reminded > 0) {
      this.deps.logger.info({ serverId, ...result }, "Напоминания о простое отправлены");
    }

    return result;
  }
}
