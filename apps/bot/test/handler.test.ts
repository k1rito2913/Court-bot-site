import { strict as assert } from "node:assert";
import { Collection } from "discord.js";
import { describe, it } from "node:test";
import { Handler } from "../src/client/Handler";
import type { CourtClient } from "../src/client/CourtClient";

function makeFakeClient() {
  const listeners: string[] = [];

  const client = {
    commands: new Collection(),
    subCommands: new Collection(),
    components: new Collection(),
    logger: {
      info: () => undefined,
      warn: () => undefined,
      error: (_ctx: unknown, message?: string) => listeners.push(`error:${message ?? ""}`),
      debug: () => undefined,
    },
    on: (name: string) => listeners.push(`on:${String(name)}`),
    once: (name: string) => listeners.push(`once:${String(name)}`),
  };

  return { client: client as unknown as CourtClient, listeners };
}

describe("Handler: реальная загрузка команд и событий", () => {
  it("загружает все команды, подкоманды и события без ошибок импорта", async () => {
    const { client, listeners } = makeFakeClient();
    await new Handler(client).loadAll();

    assert.ok(client.commands.size >= 5, `команд загружено: ${client.commands.size}`);
    assert.ok(client.subCommands.size >= 15, `подкоманд загружено: ${client.subCommands.size}`);

    const errors = listeners.filter((l) => l.startsWith("error:"));
    assert.deepEqual(errors, [], "загрузчик не должен сообщать об ошибках");
  });

  it("подписывается на события Discord", async () => {
    const { client, listeners } = makeFakeClient();
    await new Handler(client).loadAll();

    const subscriptions = listeners.filter((l) => l.startsWith("on:") || l.startsWith("once:"));
    assert.ok(subscriptions.length >= 4, `подписок: ${subscriptions.length}`);
    assert.ok(
      subscriptions.some((s) => s.includes("interactionCreate")),
      "без interactionCreate бот не ответит ни на одну команду",
    );
  });

  it("основные команды на месте", async () => {
    const { client } = makeFakeClient();
    await new Handler(client).loadAll();

    for (const name of ["состав", "обращение", "парсер", "уведомления", "доступ"]) {
      assert.ok(client.commands.has(name), `команда /${name} не загружена`);
    }
    assert.equal(client.commands.has("панель"), false, "команда /панель должна быть удалена");
  });
});
