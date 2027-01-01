import { strict as assert } from "node:assert";
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, it } from "node:test";

const COMMANDS_DIR = join(__dirname, "..", "src", "commands");

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}

describe("Загрузка команд бота", () => {
  const files = walk(COMMANDS_DIR).filter((f) => f.endsWith(".ts"));

  it("каждый файл команды экспортирует класс по умолчанию", async () => {
    for (const file of files) {
      const module = (await import(pathToFileURL(file).href)) as { default?: unknown };
      assert.equal(typeof module.default, "function", `${file}: нет export default`);
    }
  });

  it("имена подкоманд соответствуют объявленным в options", async () => {
    const declared = new Set<string>();
    const implemented = new Set<string>();

    for (const file of files) {
      const Imported = (await import(pathToFileURL(file).href)).default;
      const instance = new Imported({} as never) as { name: string; options?: unknown[] };

      if (instance.name.includes(".")) {
        implemented.add(instance.name);
        continue;
      }

      for (const option of (instance.options ?? []) as {
        name: string;
        type: number;
        options?: { name: string; type: number }[];
      }[]) {
        if (option.type === 1) declared.add(`${instance.name}.${option.name}`);
        if (option.type === 2) {
          for (const nested of option.options ?? []) {
            declared.add(`${instance.name}.${option.name}.${nested.name}`);
          }
        }
      }
    }

    const missing = [...declared].filter((key) => !implemented.has(key));
    assert.deepEqual(missing, [], `Объявлены, но не реализованы: ${missing.join(", ")}`);

    const orphaned = [...implemented].filter((key) => !declared.has(key));
    assert.deepEqual(orphaned, [], `Реализованы, но не объявлены: ${orphaned.join(", ")}`);
  });
});
