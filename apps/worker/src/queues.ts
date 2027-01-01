import { Queue, Worker, type ConnectionOptions, type Processor } from "bullmq";
import IORedis from "ioredis";
import type { Logger } from "@court/shared";

export const QUEUE_NAMES = {
  parser: "parser",
  deadlines: "deadlines",
  notifications: "notifications",
} as const;

export type QueueName = (typeof QUEUE_NAMES)[keyof typeof QUEUE_NAMES];

export interface ParserJobData {
  parserConfigId: string;
  isManual?: boolean;
  triggeredById?: string;
  existingRunId?: string;
}

// Проверка Redis.
export async function ensureRedisAvailable(url: string, logger: Logger): Promise<void> {
  const probe = new IORedis(url, {
    lazyConnect: true,
    maxRetriesPerRequest: 1,
    connectTimeout: 5_000,
    retryStrategy: () => null,
  });

  probe.on("error", () => undefined);

  try {
    await probe.connect();
    await probe.ping();
    logger.info({ url: url.replace(/:\/\/.*@/, "://***@") }, "Redis доступен");
  } catch (err) {
    throw new Error(
      "Redis недоступен по адресу из REDIS_URL. Запустите его командой " +
        "`docker compose up -d` и повторите. " +
        `Исходная ошибка: ${err instanceof Error ? err.message : String(err)}`,
    );
  } finally {
    probe.disconnect();
  }
}

export function createQueue(name: QueueName, connection: ConnectionOptions, logger?: Logger): Queue {
  const queue = new Queue(name, {
    connection,
    defaultJobOptions: {
      attempts: 3,
      backoff: { type: "exponential", delay: 5_000 },
      removeOnComplete: { count: 200, age: 24 * 3_600 },
      removeOnFail: { count: 500, age: 7 * 24 * 3_600 },
    },
  });

  queue.on("error", (err) => logger?.error({ queue: name, err: err.message }, "Ошибка очереди"));

  return queue;
}

export function createWorker(
  name: QueueName,
  processor: Processor,
  connection: ConnectionOptions,
  logger: Logger,
  concurrency = 1,
): Worker {
  const worker = new Worker(name, processor, { connection, concurrency });

  worker.on("failed", (job, err) => {
    logger.error({ queue: name, jobId: job?.id, err: err.message }, "Задание завершилось с ошибкой");
  });
  worker.on("error", (err) => {
    logger.error({ queue: name, err: err.message }, "Ошибка очереди");
  });

  return worker;
}
