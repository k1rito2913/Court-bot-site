import assert from "node:assert/strict";
import { it } from "node:test";
import { documentMetaLines } from "../src/components/DocumentMeta";

it("в верхней строке остаётся только слово «Обращение»", () => {
  const lines = documentMetaLines({ caseNumber: "Обращение: № 123", documentCode: "№ FC-15,", date: "28 декабря" });
  assert.deepEqual(lines, { label: "Обращение", details: "№123, №FC-15, 28 декабря" });
});

it("номер без пробела и запятая не дублируются", () => {
  assert.deepEqual(documentMetaLines({ documentCode: "FC-12", date: "28 декабря" }), { label: "", details: "№FC-12, 28 декабря" });
  assert.equal(documentMetaLines({ caseNumber: "№ 123", documentCode: "№123," }).details, "№123");
  assert.equal(documentMetaLines({ caseNumber: "Обращение № 123", date: "28 декабря" }).details, "№123, 28 декабря");
  assert.equal(documentMetaLines({ date: "28 декабря" }).details, "28 декабря");
});
