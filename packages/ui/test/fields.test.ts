import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { alignCommand, isTransparent, pastedText, sanitizeHtml } from "../src/rich-text";
import { matchRoster, sameName } from "../src/signer-picker";

describe("поле подписанта", () => {
  const roster = [{ name: "Иван Петров" }, { name: "Пётр Иванов" }, { name: "Анна Смирнова" }];

  it("имя сравнивается без регистра и лишних пробелов", () => {
    assert.equal(sameName("  иван   ПЕТРОВ ", "Иван Петров"), true);
    assert.equal(sameName("Иван Петров", "Иван Петрович"), false);
  });

  it("пустое поле — весь состав", () => {
    assert.equal(matchRoster("", roster).length, 3);
    assert.equal(matchRoster("   ", roster).length, 3);
  });

  it("набранная часть имени фильтрует список", () => {
    assert.deepEqual(matchRoster("иван", roster).map((r) => r.name), ["Иван Петров", "Пётр Иванов"]);
    assert.deepEqual(matchRoster("смир", roster).map((r) => r.name), ["Анна Смирнова"]);
    assert.deepEqual(matchRoster("никто", roster), []);
  });

  it("точное совпадение с сотрудником снова показывает весь состав — чтобы выбрать другого", () => {
    assert.equal(matchRoster("иван петров", roster).length, 3);
  });
});

describe("редактор текста", () => {
  it("вставка из буфера: пустые строки и хвостовые пробелы убираются, переводы строк нормализуются", () => {
    assert.equal(pastedText("Первый абзац  \r\n\r\n\r\nВторой \rТретий\n\n"), "Первый абзац\nВторой\nТретий");
  });

  it("прозрачный фон — не маркер", () => {
    assert.equal(isTransparent("transparent"), true);
    assert.equal(isTransparent("rgba(0, 0, 0, 0)"), true);
    assert.equal(isTransparent("rgba(217, 139, 13, 0.2)"), false);
    assert.equal(isTransparent("rgb(217, 139, 13 / 20%)"), false);
  });

  it("выравнивание → кнопка; по умолчанию ни одна не подсвечена", () => {
    assert.equal(alignCommand("start"), "justifyLeft");
    assert.equal(alignCommand("center"), "justifyCenter");
    assert.equal(alignCommand("end"), "justifyRight");
    assert.equal(alignCommand("justify"), "justifyFull");
    assert.equal(alignCommand(""), null);
  });

  it("вне браузера очистка возвращает пустую строку, а не сырой HTML", () => {
    assert.equal(sanitizeHtml('<p onclick="x()">текст</p><script>alert(1)</script>'), "");
  });
});
