import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { canEditDocument, editLock } from "../lib/documents";
import { documentCodeOf } from "../lib/doc-content";
import { highestInSeries } from "../lib/numbering";
import { optionalFilter, uuid } from "../lib/validation";

describe("правки акта", () => {
  const judge = { userId: "judge-1", isLeadership: false } as Parameters<typeof canEditDocument>[0];
  const chief = { userId: "chief-1", isLeadership: true } as Parameters<typeof canEditDocument>[0];
  const act = { ownerId: "judge-1", locked: false, voidedAt: null, deletedAt: null };

  it("акт правит только автор — руководство чужой акт не правит", () => {
    assert.equal(editLock(act), null);
    assert.equal(canEditDocument(judge, act), true);
    assert.equal(canEditDocument(chief, act), false);
    assert.equal(canEditDocument(chief, { ...act, ownerId: "chief-1" }), true);
  });

  it("чужой акт судья не правит", () => {
    assert.equal(canEditDocument(judge, { ...act, ownerId: "other" }), false);
  });

  it("аннулированный, удалённый и закрытый акт не правятся никем", () => {
    for (const closed of [
      { ...act, voidedAt: new Date() },
      { ...act, deletedAt: new Date() },
      { ...act, locked: true },
    ]) {
      assert.notEqual(editLock(closed), null);
      assert.equal(canEditDocument(judge, closed), false);
      assert.equal(canEditDocument(chief, closed), false);
    }
  });
});

describe("код документа", () => {
  it("берётся из содержимого акта, пробелы схлопываются", () => {
    assert.equal(documentCodeOf(JSON.stringify({ title: "Определение", documentCode: "  DC-И-№ 12  " })), "DC-И-№ 12");
  });

  it("пустой код, старый текстовый формат и битый JSON — null, а не ошибка", () => {
    assert.equal(documentCodeOf(JSON.stringify({ title: "Без кода", documentCode: "   " })), null);
    assert.equal(documentCodeOf("просто текст старого акта"), null);
    assert.equal(documentCodeOf("{битый"), null);
    assert.equal(documentCodeOf(null), null);
  });

  it("одинаковые названия с разными кодами различаются по коду", () => {
    const a = documentCodeOf(JSON.stringify({ title: "Решение суда", documentCode: "DC-1" }));
    const b = documentCodeOf(JSON.stringify({ title: "Решение суда", documentCode: "DC-2" }));
    assert.notEqual(a, b);
  });
});

describe("нумерация", () => {
  it("наибольший номер серии сравнивается числом: после 9999 идёт 10000, а не повтор", () => {
    const prefix = "SA-DOC-2026-";
    assert.equal(highestInSeries(["SA-DOC-2026-9999", "SA-DOC-2026-10000", "SA-DOC-2026-0005"], prefix), 10000);
  });

  it("номера не по формату серии и чужие серии не учитываются", () => {
    assert.equal(highestInSeries(["E-01", "E-07", "E-вручную", "X-99", null], "E-"), 7);
    assert.equal(highestInSeries([], "E-"), 0);
  });
});

describe("фильтры списков", () => {
  it("пустой фильтр в строке запроса — «не выбран», а не ошибка", () => {
    const filter = optionalFilter(uuid);
    assert.equal(filter.parse(""), undefined);
    assert.equal(filter.parse(undefined), undefined);
    assert.equal(filter.parse("00000000-0000-4000-8000-000000000001"), "00000000-0000-4000-8000-000000000001");
    assert.equal(filter.safeParse("not-a-uuid").success, false);
  });
});
