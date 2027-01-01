import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import {
  optionalText,
  parseMoney,
  parseParole,
  parseRehabilitation,
  requireLink,
  requireText,
} from "../src/services/submission.service";

const money = (raw: string) => {
  const result = parseMoney(raw);
  return result.ok ? result.value : null;
};

describe("Разбор суммы ( §12, §13)", () => {
  it("принимает то, что люди действительно пишут", () => {
    assert.equal(money("100000"), 10_000_000);
    assert.equal(money("$100 000"), 10_000_000);
    assert.equal(money("100 000"), 10_000_000);
    assert.equal(money("100,000"), 10_000_000);
    assert.equal(money("  50000  "), 5_000_000);
  });

  it("понимает копейки с любым разделителем", () => {
    assert.equal(money("1000.50"), 100_050);
    assert.equal(money("1000,50"), 100_050);
    assert.equal(money("1000.5"), 100_050);
  });

  it("различает разделитель тысяч и дробной части по последнему вхождению", () => {
    assert.equal(money("1,234.56"), 123_456);
    assert.equal(money("1.234,56"), 123_456);
  });

  it("три цифры после запятой считаются тысячами", () => {
    assert.equal(money("1,234"), 123_400);
  });

  it("отклоняет ноль и отрицательные значения", () => {
    assert.equal(parseMoney("0").ok, false);
    assert.equal(parseMoney("-500").ok, false);
    assert.equal(parseMoney("0.00").ok, false);
  });

  it("отклоняет пустое поле и мусор", () => {
    for (const raw of ["", "   ", "много", "100 долларов", "1e9", "abc"]) {
      assert.equal(parseMoney(raw).ok, false, `«${raw}» не должно проходить`);
    }
  });

  it("отклоняет сумму, не влезающую в колонку БД", () => {
    assert.equal(parseMoney("999999999999999999").ok, false);
  });

  it("сообщает причину отказа человеческим текстом", () => {
    const result = parseMoney("");
    assert.equal(result.ok, false);
    assert.match(result.ok === false ? result.reason : "", /не указана/);
  });
});

describe("Текстовые поля", () => {
  it("обрезает пробелы и требует непустое значение", () => {
    assert.deepEqual(requireText("  Иван  ", "Ник"), { ok: true, value: "Иван" });
    assert.equal(requireText("   ", "Ник").ok, false);
  });

  it("отклоняет слишком длинное значение", () => {
    assert.equal(requireText("a".repeat(300), "Ник", 200).ok, false);
  });

  it("необязательное поле возвращает null, а не пустую строку", () => {
    assert.equal(optionalText("  "), null);
    assert.equal(optionalText(undefined), null);
    assert.equal(optionalText("  X  "), "X");
  });
});

describe("Ссылка на документ ( §1)", () => {
  it("принимает http и https", () => {
    assert.equal(requireLink("https://forum.example/t/1", "Ссылка").ok, true);
    assert.equal(requireLink("http://forum.example/t/1", "Ссылка").ok, true);
  });

  it("отклоняет посторонние схемы", () => {
    for (const raw of ["javascript:alert(1)", "file:///etc/passwd", "ftp://x/y"]) {
      assert.equal(requireLink(raw, "Ссылка").ok, false, raw);
    }
  });

  it("отклоняет пустое поле и не-ссылку", () => {
    assert.equal(requireLink("", "Ссылка").ok, false);
    assert.equal(requireLink("просто текст", "Ссылка").ok, false);
  });
});

describe("Заявка на юридическую реабилитацию ( §12)", () => {
  const employee = "Kirito | @kirito";
  const valid = {
    subjectNickname: "John Doe",
    subjectPassport: "998877",
    amount: "$100 000",
    documentUrl: "https://forum.example/threads/42",
  };

  it("собирает заявку целиком", () => {
    const result = parseRehabilitation(valid, employee);

    assert.deepEqual(result.ok && result.value, {
      employeeNickname: employee,
      subjectNickname: "John Doe",
      subjectPassport: "998877",
      documentUrl: "https://forum.example/threads/42",
      amount: 10_000_000,
    });
  });

  it("паспорт необязателен, ник — обязателен", () => {
    assert.equal(parseRehabilitation({ ...valid, subjectPassport: "" }, employee).ok, true);
    assert.equal(parseRehabilitation({ ...valid, subjectPassport: "" }, employee).ok
      ? (parseRehabilitation({ ...valid, subjectPassport: "" }, employee) as { value: { subjectPassport: string | null } }).value.subjectPassport
      : "x", null);
    assert.equal(parseRehabilitation({ ...valid, subjectNickname: " " }, employee).ok, false);
  });

  it("ссылка на заявление обязательна", () => {
    assert.equal(parseRehabilitation({ ...valid, documentUrl: "" }, employee).ok, false);
    assert.equal(parseRehabilitation({ ...valid, documentUrl: "не ссылка" }, employee).ok, false);
  });

  it("без определённого сотрудника заявка не собирается", () => {
    const noEmployee = parseRehabilitation(valid, "  ");
    assert.equal(noEmployee.ok, false);
    assert.match(noEmployee.ok === false ? noEmployee.reason : "", /Судья/);

    const badAmount = parseRehabilitation({ ...valid, amount: "бесплатно" }, employee);
    assert.equal(badAmount.ok, false);
  });
});

describe("Заявка по УДО ( §13)", () => {
  const employee = "Kirito | @kirito";
  const valid = {
    subjectNickname: "John Doe",
    articles: "ст. 158 ч.2, ст. 161",
    amount: "50000",
    documentUrl: "https://forum.example/threads/7",
  };

  it("собирает заявку целиком", () => {
    const result = parseParole(valid, employee);

    assert.equal(result.ok && result.value.employeeNickname, employee);
    assert.equal(result.ok && result.value.articles, "ст. 158 ч.2, ст. 161");
    assert.equal(result.ok && result.value.amount, 5_000_000);
    assert.equal(result.ok && result.value.documentUrl, "https://forum.example/threads/7");
  });

  it("статьи обязательны", () => {
    const result = parseParole({ ...valid, articles: "  " }, employee);

    assert.equal(result.ok, false);
    assert.match(result.ok === false ? result.reason : "", /Статьи/);
  });

  it("ссылка на заявление обязательна", () => {
    assert.equal(parseParole({ ...valid, documentUrl: "" }, employee).ok, false);
  });
});
