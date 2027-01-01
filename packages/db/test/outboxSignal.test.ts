import { strict as assert } from "node:assert";
import { EventEmitter } from "node:events";
import { describe, it } from "node:test";
import { listenOutbox, type ListenClient } from "../src/outbox-signal";

class FakeClient extends EventEmitter {
  ended = false;
  readonly queries: string[] = [];

  constructor(private readonly failConnect: boolean) {
    super();
  }

  async connect(): Promise<void> {
    if (this.failConnect) throw new Error("ECONNREFUSED");
  }

  async query(sql: string): Promise<void> {
    this.queries.push(sql);
  }

  async end(): Promise<void> {
    if (this.ended) return;
    this.ended = true;
    this.emit("end");
  }
}

const silent = { info() {}, warn() {}, error() {}, debug() {} } as never;

function factory(plan: boolean[]) {
  const made: FakeClient[] = [];
  return {
    made,
    create: (): ListenClient => {
      const client = new FakeClient(plan[made.length] ?? false);
      made.push(client);
      return client as unknown as ListenClient;
    },
  };
}

async function until(check: () => boolean, ms = 2_000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!check()) {
    if (Date.now() > deadline) throw new Error("условие не наступило");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

const fast = { reconnectBaseMs: 5, reconnectMaxMs: 20 };

describe("Подписка на сигнал PostgreSQL", () => {
  it("после обрыва переподключается и продолжает при неудачных попытках", async () => {
    const clients = factory([false, true, true, false]);
    let signals = 0;
    const listener = await listenOutbox("postgres://test", silent, () => (signals += 1), 1, "court_outbox", {
      ...fast,
      createClient: clients.create,
    });

    clients.made[0]!.emit("error", new Error("Connection terminated unexpectedly"));
    await until(() => clients.made.length === 4 && clients.made[3]!.queries.includes("LISTEN court_outbox"));
    assert.equal(clients.made[0]!.ended, true, "оборванное соединение закрыто");

    clients.made[3]!.emit("notification", { channel: "court_outbox" });
    await until(() => signals === 1);

    await listener.stop();
  });

  it("закрытие соединения без ошибки тоже ведёт к переподключению", async () => {
    const clients = factory([false, false]);
    const listener = await listenOutbox("postgres://test", silent, () => undefined, 1, "court_outbox", {
      ...fast,
      createClient: clients.create,
    });

    await clients.made[0]!.end();
    await until(() => clients.made.length === 2 && clients.made[1]!.queries.length === 1);

    await listener.stop();
  });

  it("после stop() переподключения нет, соединение закрыто", async () => {
    const clients = factory([false]);
    const listener = await listenOutbox("postgres://test", silent, () => undefined, 1, "court_outbox", {
      ...fast,
      createClient: clients.create,
    });

    await listener.stop();
    assert.equal(clients.made[0]!.ended, true);
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(clients.made.length, 1);
  });

  it("неудачное первое подключение — ошибка вызывающему, как раньше", async () => {
    const clients = factory([true]);
    await assert.rejects(
      listenOutbox("postgres://test", silent, () => undefined, 1, "court_outbox", { ...fast, createClient: clients.create }),
      /ECONNREFUSED/,
    );
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(clients.made.length, 1, "фоновых попыток после отказа первого подключения нет");
  });
});
