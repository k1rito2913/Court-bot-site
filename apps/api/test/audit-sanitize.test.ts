import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { sanitize } from "../src/audit";

describe("Тело запроса в журнале действий", () => {
  it("скрывает секретные поля на любой глубине", () => {
    const result = sanitize({ name: "Форум", config: { login: "a", password: "p", nested: { apiToken: "t" } } }) as Record<string, any>;
    assert.equal(result.name, "Форум");
    assert.equal(result.config.password, "***");
    assert.equal(result.config.nested.apiToken, "***");
  });

  it("содержимое файлов и документов заменяет размером", () => {
    const result = sanitize({ data: "x".repeat(3_000_000), content: "<p>акт</p>", style: "SUPREME" }) as Record<string, unknown>;
    assert.equal(result.data, "[3000000 символов]");
    assert.equal(result.content, "[10 символов]");
    assert.equal(result.style, "SUPREME");
  });

  it("длинные строки и большие тела не попадают целиком", () => {
    const long = sanitize({ comment: "к".repeat(2_000) }) as Record<string, unknown>;
    assert.equal(long.comment, "[текст, 2000 символов]");
    const big = sanitize({ items: Array.from({ length: 49 }, (_, i) => ({ id: i, text: "т".repeat(400) })) }) as Record<string, unknown>;
    assert.equal(big.truncated, true);
    assert.deepEqual(big.fields, ["items"]);
  });

  it("не объект — null, как раньше", () => {
    assert.equal(sanitize(undefined), null);
    assert.equal(sanitize("text"), null);
  });
});
