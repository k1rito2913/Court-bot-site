import { glob } from "node:fs/promises";
import path from "node:path";
import type { Command } from "../base/Command";
import type { Event } from "../base/Event";
import type { SubCommand } from "../base/SubCommand";
import type { ComponentHandler } from "../base/types";
import type { CourtClient } from "./CourtClient";

// Автозагрузка модулей.
interface LoadedModule {
  default?: unknown;
}

type Constructor<T> = new (client: CourtClient) => T;

export class Handler {
  private static readonly IGNORED = /\.(d\.ts|test\.[tj]s|map)$/;

  constructor(private readonly client: CourtClient) {}

  async loadAll(): Promise<void> {
    await Promise.all([this.loadEvents(), this.loadCommands(), this.loadComponents()]);
  }

  // Загрузка по пути, не по file:// URL.
  private static async load(absolutePath: string): Promise<LoadedModule> {
    return require(absolutePath) as LoadedModule;
  }

  private async resolveFiles(directory: string): Promise<string[]> {
    const root = path.resolve(__dirname, "..");
    const extension = path.extname(__filename) === ".ts" ? "ts" : "js";
    const found: string[] = [];

    for await (const entry of glob(`${directory}/**/*.${extension}`, { cwd: root })) {
      if (Handler.IGNORED.test(entry)) continue;
      found.push(path.resolve(root, entry));
    }

    return found.sort();
  }

  private async loadEvents(): Promise<void> {
    const files = await this.resolveFiles("events");

    await Promise.all(
      files.map(async (file) => {
        const Imported = (await Handler.load(file)).default;
        if (typeof Imported !== "function") return;
        const event = new (Imported as Constructor<Event>)(this.client);

        const run = (...args: unknown[]): void => {
          void Promise.resolve(event.execute(...(args as never))).catch((err) =>
            this.client.logger.error({ err, event: event.name }, "Ошибка обработчика события"),
          );
        };

        if (event.once) this.client.once(event.name, run);
        else this.client.on(event.name, run);
      }),
    );

    if (files.length === 0) {
      this.client.logger.error(
        { dir: path.resolve(__dirname, "..", "events") },
        "Не найдено ни одного события — бот не будет реагировать на команды",
      );
      return;
    }

    this.client.logger.info({ count: files.length }, "События загружены");
  }

  private async loadCommands(): Promise<void> {
    const files = await this.resolveFiles("commands");

    await Promise.all(
      files.map(async (file) => {
        const Imported = (await Handler.load(file)).default;
        if (typeof Imported !== "function") return;
        const instance = new (Imported as Constructor<Command | SubCommand>)(this.client);

        if (instance.name.includes(".")) {
          this.client.subCommands.set(instance.name, instance as SubCommand);
        } else {
          this.client.commands.set(instance.name, instance as Command);
        }
      }),
    );

    if (this.client.commands.size === 0) {
      this.client.logger.error("Не загружено ни одной команды — регистрировать в Discord нечего");
      return;
    }

    this.client.logger.info(
      { commands: this.client.commands.size, subCommands: this.client.subCommands.size },
      "Команды загружены",
    );
  }

  private async loadComponents(): Promise<void> {
    const files = await this.resolveFiles("components");

    await Promise.all(
      files.map(async (file) => {
        const exported = (await Handler.load(file)).default;
        const handlers: ComponentHandler[] = Array.isArray(exported)
          ? (exported as ComponentHandler[])
          : typeof exported === "function"
            ? [new (exported as Constructor<ComponentHandler>)(this.client)]
            : [];

        for (const handler of handlers) {
          if (handler?.prefix) this.client.components.set(handler.prefix, handler);
        }
      }),
    );

    if (this.client.components.size > 0) {
      this.client.logger.info(
        { count: this.client.components.size },
        "Обработчики компонентов загружены",
      );
    }
  }
}
