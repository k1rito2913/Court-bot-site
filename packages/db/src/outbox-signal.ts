import { Client } from "pg";
import type { Logger } from "@court/shared";

// Сигналы LISTEN/NOTIFY.
export const OUTBOX_CHANNEL = "court_outbox";

export const BOT_COMMANDS_CHANNEL = "court_bot_commands";

export function signalChannel(prisma: Notifier, channel: string, logger?: Logger): Promise<boolean> {
  return prisma
    .$executeRawUnsafe(`SELECT pg_notify($1, '')`, channel)
    .then(() => true)
    .catch((err: unknown) => {
      logger?.warn(
        { err: err instanceof Error ? err.message : String(err), channel },
        "Сигнал не доставлен",
      );
      return false;
    });
}

interface Notifier {
  $executeRawUnsafe(query: string, ...values: unknown[]): Promise<number>;
}

export function notifyOutbox(prisma: Notifier, logger?: Logger): void {
  void prisma
    .$executeRawUnsafe(`SELECT pg_notify($1, '')`, OUTBOX_CHANNEL)
    .catch((err: unknown) => {
      logger?.debug(
        { err: err instanceof Error ? err.message : String(err) },
        "Сигнал диспетчеру не доставлен, уведомление уйдёт по расписанию",
      );
    });
}

export interface OutboxListener {
  stop(): Promise<void>;
}

export type ListenClient = Pick<Client, "on" | "connect" | "query" | "end">;

export interface ListenOptions {
  createClient?: () => ListenClient;
  reconnectBaseMs?: number;
  reconnectMaxMs?: number;
}

// Подписка на сигнал.
export async function listenOutbox(
  databaseUrl: string,
  logger: Logger,
  onSignal: () => void,
  debounceMs = 250,
  channel: string = OUTBOX_CHANNEL,
  options: ListenOptions = {},
): Promise<OutboxListener> {
  const createClient = options.createClient ?? (() => new Client({ connectionString: databaseUrl }));
  const baseMs = options.reconnectBaseMs ?? 5_000;
  const maxMs = options.reconnectMaxMs ?? 60_000;

  let stopped = false;
  let client: ListenClient | null = null;
  let timer: NodeJS.Timeout | null = null;
  let reconnect: NodeJS.Timeout | null = null;
  let attempt = 0;

  const schedule = (): void => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      if (!stopped) onSignal();
    }, debounceMs);
  };

  const scheduleReconnect = (): void => {
    if (stopped || reconnect) return;
    const delay = Math.min(maxMs, baseMs * 2 ** attempt);
    attempt += 1;
    reconnect = setTimeout(() => {
      reconnect = null;
      connect().catch((err: unknown) => {
        logger.warn(
          { channel, attempt, err: err instanceof Error ? err.message : String(err) },
          "Подписка на сигнал PostgreSQL не восстановлена — повторная попытка",
        );
        scheduleReconnect();
      });
    }, delay);
  };

  const lost = (current: ListenClient, reason: string): void => {
    if (client !== current) return;
    client = null;
    void current.end().catch(() => undefined);
    if (stopped) return;
    logger.warn({ channel, reason }, "Подписка на сигнал PostgreSQL оборвана — переподключение");
    scheduleReconnect();
  };

  const connect = async (): Promise<void> => {
    if (stopped) return;

    const next = createClient();
    next.on("error", (err: Error) => lost(next, err.message));
    next.on("end", () => lost(next, "соединение закрыто"));
    next.on("notification", (message) => {
      if (message.channel === channel) schedule();
    });

    try {
      await next.connect();
      await next.query(`LISTEN ${channel}`);
    } catch (err) {
      await next.end().catch(() => undefined);
      throw err;
    }

    if (stopped) {
      await next.end().catch(() => undefined);
      return;
    }

    client = next;
    attempt = 0;
    logger.info({ channel }, "Подписка на сигнал PostgreSQL поднята");
  };

  await connect();

  return {
    async stop() {
      stopped = true;
      if (timer) clearTimeout(timer);
      if (reconnect) clearTimeout(reconnect);
      const current = client;
      client = null;
      await current?.end().catch(() => undefined);
    },
  };
}
