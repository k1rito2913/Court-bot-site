import { strict as assert } from "node:assert";
import { it } from "node:test";
import { MAX_DOCFLOW_NOTE_LENGTH } from "@court/core";
import { createNode, isDocflowError, updateNode } from "@court/db";
import { docflowNodeBody, docflowNodePatch } from "../src/schemas";

function noteStore() {
  const writes: string[] = [];
  const save = async ({ data }: { data: { title: string } }) => {
    writes.push(data.title);
    return data;
  };
  const db = {
    flowNode: {
      count: async () => 0,
      create: save,
      findUnique: async () => ({ id: "note", kind: "GROUP" }),
      update: save,
    },
  } as unknown as Parameters<typeof createNode>[0];
  return { db, writes };
}

it("длинная заметка с упоминаниями, пробелами и переносами сохраняется целиком при создании и изменении", async () => {
  const { db, writes } = noteStore();
  const text = "  <@&1234567890123456789> 🎄\n\n" + "Строка объявления. ".repeat(30) + "\n\nПодпись 🎁\n";
  const input = docflowNodeBody.parse({ kind: "GROUP", title: text });
  await createNode(db, { ...input, authorId: "author" });
  const edited = text + "Ещё одна строка";
  await updateNode(db, "note", docflowNodePatch.parse({ title: edited }));
  assert.deepEqual(writes, [text, edited]);

  const tooLong = "а".repeat(MAX_DOCFLOW_NOTE_LENGTH + 1);
  assert.ok(isDocflowError(await createNode(db, { kind: "GROUP", title: tooLong, authorId: "author" })));
  assert.ok(isDocflowError(await updateNode(db, "note", { title: tooLong })));
  assert.equal(writes.length, 2);
});

it("общую заметку можно создать пустой и очистить после заполнения", async () => {
  const { db, writes } = noteStore();
  for (const title of ["", undefined, "  \n "]) {
    const input = docflowNodeBody.parse({ kind: "GROUP", title });
    await createNode(db, { ...input, authorId: "author" });
  }
  await updateNode(db, "note", docflowNodePatch.parse({ title: "Текст" }));
  await updateNode(db, "note", docflowNodePatch.parse({ title: "" }));
  assert.deepEqual(writes, ["", "Новая заметка", "  \n ", "Текст", ""]);
});

it("для заметки и названия документа действуют разные ограничения длины", () => {
  const title = "а".repeat(MAX_DOCFLOW_NOTE_LENGTH);
  assert.ok(docflowNodeBody.safeParse({ kind: "GROUP", title }).success);
  assert.ok(docflowNodePatch.safeParse({ title }).success);
  assert.ok(!docflowNodeBody.safeParse({ kind: "GROUP", title: title + "а" }).success);
  assert.ok(!docflowNodePatch.safeParse({ title: title + "а" }).success);
  assert.ok(docflowNodeBody.safeParse({ kind: "DOCUMENT", title: "д".repeat(200) }).success);
  assert.ok(!docflowNodeBody.safeParse({ kind: "DOCUMENT", title: "д".repeat(201) }).success);
  assert.ok(docflowNodePatch.safeParse({ copyEnabled: true }).success);
});
