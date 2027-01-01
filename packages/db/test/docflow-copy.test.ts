import assert from "node:assert/strict";
import { it } from "node:test";
import { isDocflowError, updateNode } from "../src/docflow.service";

it("кнопку копирования можно включать и выключать только у заметки", async () => {
  const writes: unknown[] = [];
  const db = {
    flowNode: {
      findUnique: async ({ where }: { where: { id: string } }) => ({ id: where.id, kind: where.id === "note" ? "GROUP" : "DOCUMENT" }),
      update: async ({ data }: { data: unknown }) => { writes.push(data); return data; },
    },
  } as unknown as Parameters<typeof updateNode>[0];

  for (const copyEnabled of [true, false]) {
    const result = await updateNode(db, "note", { copyEnabled });
    assert.ok(!isDocflowError(result));
    assert.equal(result.onlyMoved, false);
  }
  const rejected = await updateNode(db, "document", { copyEnabled: true });
  assert.ok(isDocflowError(rejected));
  assert.equal(rejected.status, 400);
  assert.deepEqual(writes, [{ copyEnabled: true }, { copyEnabled: false }]);
});
