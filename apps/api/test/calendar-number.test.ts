import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { calendarWindow, extractCaseNumber } from "../src/routes/public-calendar.routes";

describe("Окно публичного календаря (L4)", () => {
  it("без параметров границы одинаковы в течение суток — ключ кэша не меняется", () => {
    const morning = calendarWindow({}, Date.UTC(2026, 9, 21, 0, 0, 1));
    const evening = calendarWindow({}, Date.UTC(2026, 9, 21, 23, 59, 59));
    assert.equal(morning.from.toISOString(), evening.from.toISOString());
    assert.equal(morning.to.toISOString(), evening.to.toISOString());
  });

  it("окно — полгода назад и не меньше года вперёд", () => {
    const now = Date.UTC(2026, 9, 21, 15, 30);
    const { from, to } = calendarWindow({}, now);
    assert.ok(from.getTime() <= now - 180 * 86_400_000);
    assert.ok(to.getTime() >= now + 365 * 86_400_000);
  });

  it("переданные границы берутся как есть", () => {
    const { from, to } = calendarWindow({ from: "2026-10-01T00:00:00.000Z", to: "2026-11-01T00:00:00.000Z" });
    assert.equal(from.toISOString(), "2026-10-01T00:00:00.000Z");
    assert.equal(to.toISOString(), "2026-11-01T00:00:00.000Z");
  });
});

describe("Номер дела в публичном календаре", () => {
  it("номер после «№» в любом месте названия", () => {
    assert.equal(extractCaseNumber("Исковое заявление Иванова И. к Петрову П. №A-1/2026"), "№ A-1/2026");
    assert.equal(extractCaseNumber("Дело № 12/2026 о взыскании"), "№ 12/2026");
    assert.equal(extractCaseNumber("Апелляция (№ АП-3/2026)"), "№ АП-3/2026");
  });

  it("номер сразу после «дело»/«заявление» — как раньше", () => {
    assert.equal(extractCaseNumber("Исковое заявление 3-15/2026"), "№ 3-15/2026");
  });

  it("без номера — название целиком", () => {
    assert.equal(extractCaseNumber("Жалоба на действия сотрудника"), "Жалоба на действия сотрудника");
  });
});
