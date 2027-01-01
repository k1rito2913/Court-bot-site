import type { Queue } from "bullmq";
import type { ParserConfigRepository } from "@court/core";
import type { Logger } from "@court/shared";
import type { ParserJobData } from "./queues";

// Расписание парсера.
export async function syncParserSchedules(deps: {
  queue: Queue;
  parserConfigs: ParserConfigRepository;
  logger: Logger;
}): Promise<void> {
  const configs = await deps.parserConfigs.listEnabled();
  const desired = new Map(configs.map((c) => [schedulerKey(c.id), c]));

  const existing = await deps.queue.getJobSchedulers(0, 1_000);

  for (const scheduler of existing) {
    const config = desired.get(scheduler.key);
    const sameInterval = config && scheduler.every === config.intervalSeconds * 1_000;

    if (sameInterval) {
      desired.delete(scheduler.key);
      continue;
    }

    await deps.queue.removeJobScheduler(scheduler.key);
    deps.logger.info({ key: scheduler.key }, "Расписание парсера снято");
  }

  for (const [key, config] of desired) {
    await deps.queue.upsertJobScheduler(
      key,
      { every: config.intervalSeconds * 1_000, immediately: true },
      { name: "parse", data: { parserConfigId: config.id } satisfies ParserJobData },
    );
    deps.logger.info(
      { parserConfigId: config.id, intervalSeconds: config.intervalSeconds },
      "Расписание парсера установлено",
    );
  }
}

const schedulerKey = (parserConfigId: string): string => `parser:${parserConfigId}`;
