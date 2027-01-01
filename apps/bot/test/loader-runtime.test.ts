import { strict as assert } from "node:assert";
import { glob } from "node:fs/promises";
import path from "node:path";
import { describe, it } from "node:test";

describe("Загрузчик находит файлы в том виде, в каком они лежат", () => {
  const root = path.resolve(__dirname, "..", "src");

  const collect = async (pattern: string): Promise<string[]> => {
    const found: string[] = [];
    for await (const entry of glob(pattern, { cwd: root })) found.push(entry);
    return found;
  };

  it("исходники команд и событий существуют как .ts", async () => {
    assert.ok((await collect("commands/**/*.ts")).length > 0);
    assert.ok((await collect("events/**/*.ts")).length > 0);
  });

  it("загрузчик выбирает расширение по расширению собственного файла", async () => {
    const source = await import("node:fs/promises").then((fs) =>
      fs.readFile(path.join(root, "client", "Handler.ts"), "utf8"),
    );

    assert.match(
      source,
      /path\.extname\(__filename\) === "\.ts" \? "ts" : "js"/,
      "расширение должно определяться из runtime, а не быть захардкожено",
    );
    assert.ok(!/\*\*\/\*\.js"/.test(source), "жёсткий шаблон *.js вернулся в код");
  });

  it("модули грузятся по пути, а не по file:// URL", async () => {
    const source = await import("node:fs/promises").then((fs) =>
      fs.readFile(path.join(root, "client", "Handler.ts"), "utf8"),
    );

    assert.ok(
      !/pathToFileURL/.test(source),
      "file:// URL несовместим с require, в который компилируется import()",
    );
  });
});
