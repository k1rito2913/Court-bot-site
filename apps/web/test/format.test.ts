import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { formatDate, formatDuration, formatRemaining } from "../src/components/ui";
import { categoryOf, periodRange } from "../src/pages/Audit";
import { styleShortLabel } from "../src/components/doc/sheet";

describe("длительность по-русски", () => {
  it("минуты, часы, дни, недели — со склонением", () => {
    assert.equal(formatDuration(1), "1 минуту");
    assert.equal(formatDuration(3), "3 минуты");
    assert.equal(formatDuration(11), "11 минут");
    assert.equal(formatDuration(21), "21 минуту");
    assert.equal(formatDuration(120), "2 часа");
    assert.equal(formatDuration(300), "5 часов");
    assert.equal(formatDuration(1440), "1 день");
    assert.equal(formatDuration(4320), "3 дня");
    assert.equal(formatDuration(10080), "1 неделю");
    assert.equal(formatDuration(20160), "2 недели");
  });

  it("неровные часы округляются", () => {
    assert.equal(formatDuration(90), "2 часа");
  });

  it("срок в прошлом — «срок вышел»", () => {
    assert.equal(formatRemaining(new Date(Date.now() - 60_000).toISOString()), "срок вышел");
    assert.equal(formatRemaining(new Date(Date.now() + 2 * 3_600_000).toISOString()), "2 часа");
  });

  it("дата без значения — прочерк; со значением — по Москве", () => {
    assert.equal(formatDate(null), "—");
    assert.match(formatDate("2026-10-14T21:30:00Z"), /^15 октября 2026/);
  });
});

const item = (action: string) => ({ action, restore: null });

describe("журнал: вид действия", () => {
  it("по коду события", () => {
    assert.equal(categoryOf(item("CASE_CREATED")), "create");
    assert.equal(categoryOf(item("CASE_DELETED")), "delete");
    assert.equal(categoryOf(item("CASE_UPDATED")), "update");
    assert.equal(categoryOf(item("REPORT_UNPUBLISHED")), "update");
    assert.equal(categoryOf(item("CASE_RESTORED")), "restore");
  });

  it("возвращение в состав — смена статуса, а не восстановление", () => {
    assert.equal(categoryOf(item("MEMBER_RESTORED")), "update");
  });

  it("технические записи — по HTTP-методу", () => {
    assert.equal(categoryOf(item("POST /api/servers/1/cases")), "create");
    assert.equal(categoryOf(item("DELETE /api/servers/1/cases/2")), "delete");
    assert.equal(categoryOf(item("PATCH /api/servers/1/cases/2")), "update");
  });
});

describe("журнал: период фильтра", () => {
  it("свой период — московские границы суток", () => {
    assert.deepEqual(periodRange("custom", "2026-10-01", "2026-10-14"), {
      from: "2026-09-30T21:00:00.000Z",
      to: "2026-10-14T20:59:59.999Z",
    });
    assert.deepEqual(periodRange("custom", "", ""), {});
  });

  it("без периода — без границ; «сегодня» — от московской полуночи", () => {
    assert.deepEqual(periodRange("", "", ""), {});
    const from = periodRange("today", "", "").from!;
    assert.match(from, /T21:00:00\.000Z$/);
    assert.ok(Date.parse(from) <= Date.now());
  });
});

describe("оформление листа", () => {
  it("название шаблона — суд и номер варианта", () => {
    assert.equal(styleShortLabel("FEDERAL_DECISION"), "Федеральный суд (вариант 1)");
    assert.equal(styleShortLabel("APPEAL_DECISION"), "Апелляционный суд (вариант 1)");
  });
});
