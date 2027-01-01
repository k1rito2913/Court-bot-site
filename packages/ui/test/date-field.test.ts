import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { formatDateField, hourOptions, minuteOptions, monthGrid, outOfRange, parseDateField, parseIsoDate, shiftMonth, timePart } from "../src/date-field";

describe("поле даты: разбор набранного текста", () => {
  it("принимает точки, слэши, дефисы и день без ведущего нуля", () => {
    assert.equal(parseDateField("1.10.2026"), "2026-10-01");
    assert.equal(parseDateField("01/10/2026"), "2026-10-01");
    assert.equal(parseDateField(" 01-10-2026 "), "2026-10-01");
  });

  it("несуществующая дата и мусор — null", () => {
    assert.equal(parseDateField("31.02.2026"), null);
    assert.equal(parseDateField("29.02.2025"), null);
    assert.equal(parseDateField("2026-10-01"), null);
    assert.equal(parseDateField("завтра"), null);
  });

  it("29 февраля високосного года — дата", () => {
    assert.equal(parseDateField("29.02.2028"), "2028-02-29");
  });

  it("без времени время в тексте не принимается", () => {
    assert.equal(parseDateField("01.10.2026 14:30"), null);
  });

  it("со временем: время из текста или прежнее", () => {
    assert.equal(parseDateField("1.10.2026 9:05", true), "2026-10-01T09:05");
    assert.equal(parseDateField("1.10.2026", true, "15:00"), "2026-10-01T15:00");
    assert.equal(parseDateField("1.10.2026 24:00", true), null);
    assert.equal(parseDateField("1.10.2026 12:60", true), null);
  });
});

describe("поле даты: вывод значения", () => {
  it("ГГГГ-ММ-ДД → дд.мм.гггг, со временем — с часами", () => {
    assert.equal(formatDateField("2026-10-01"), "01.10.2026");
    assert.equal(formatDateField("2026-10-01T14:30", true), "01.10.2026 14:30");
    assert.equal(formatDateField("2026-10-01", true), "01.10.2026 12:00");
    assert.equal(formatDateField(""), "");
  });

  it("набранное и выведенное сходятся", () => {
    for (const value of ["2026-01-31", "2028-02-29", "2026-12-01"]) assert.equal(parseDateField(formatDateField(value)), value);
  });

  it("части значения", () => {
    assert.deepEqual(parseIsoDate("2026-10-01T14:30"), { y: 2026, m: 9, d: 1 });
    assert.equal(parseIsoDate("01.10.2026"), null);
    assert.equal(timePart("2026-10-01T14:30"), "14:30");
    assert.equal(timePart("2026-10-01"), "");
  });
});

describe("поле даты: календарь", () => {
  it("шесть недель с понедельника", () => {
    const days = monthGrid({ y: 2026, m: 9 });
    assert.equal(days.length, 42);
    assert.deepEqual(days[0], { iso: "2026-09-28", day: 28, outside: true });
    assert.deepEqual(days[3], { iso: "2026-10-01", day: 1, outside: false });
    assert.equal(days.filter((d) => !d.outside).length, 31);
  });

  it("месяц, начинающийся с понедельника, идёт с первой клетки", () => {
    assert.deepEqual(monthGrid({ y: 2026, m: 5 })[0], { iso: "2026-06-01", day: 1, outside: false });
  });

  it("переход через год", () => {
    assert.deepEqual(shiftMonth({ y: 2026, m: 11 }, 1), { y: 2027, m: 0 });
    assert.deepEqual(shiftMonth({ y: 2026, m: 0 }, -1), { y: 2025, m: 11 });
  });

  it("границы выбора сравниваются по дню, даже если заданы со временем", () => {
    assert.equal(outOfRange("2026-10-01", "2026-10-01T18:00"), false);
    assert.equal(outOfRange("2026-09-30", "2026-10-01T18:00"), true);
    assert.equal(outOfRange("2026-10-02", undefined, "2026-10-01"), true);
    assert.equal(outOfRange("2026-10-02"), false);
  });

  it("списки времени: шаг 5 минут, набранная минута остаётся в списке", () => {
    assert.equal(hourOptions().length, 24);
    assert.deepEqual(minuteOptions("05").slice(0, 3), ["00", "05", "10"]);
    assert.ok(minuteOptions("37").includes("37"));
    assert.equal(minuteOptions("37").length, 13);
  });
});
