import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { channelsToRestore, shouldRestoreChannel } from "../src/channel-lock";

describe("Запрет перемещения каналов", () => {
  const on = { channelMoveLock: true, lockedCategoryIds: ["cat-1", "cat-2"] };
  const move = { channelId: "ch", beforeParentId: "cat-1", afterParentId: "cat-1", beforePosition: 1, afterPosition: 4 };

  it("выключенная функция ни во что не вмешивается", () => {
    assert.equal(shouldRestoreChannel({ channelMoveLock: false, lockedCategoryIds: ["cat-1"] }, move), false);
    assert.equal(shouldRestoreChannel({ channelMoveLock: true, lockedCategoryIds: [] }, move), false);
  });

  it("перемещение внутри закрытой категории отменяется", () => {
    assert.equal(shouldRestoreChannel(on, move), true);
  });

  it("выход из закрытой категории и вход в неё отменяются", () => {
    assert.equal(shouldRestoreChannel(on, { ...move, afterParentId: "cat-free", afterPosition: 0 }), true);
    assert.equal(shouldRestoreChannel(on, { ...move, beforeParentId: "cat-free", afterParentId: "cat-2" }), true);
  });

  it("сама закрытая категория с места не двигается", () => {
    assert.equal(shouldRestoreChannel(on, { channelId: "cat-1", beforeParentId: null, afterParentId: null, beforePosition: 0, afterPosition: 3 }), true);
  });

  it("категории вне списка работают как раньше", () => {
    assert.equal(shouldRestoreChannel(on, { ...move, beforeParentId: "cat-free", afterParentId: "cat-free" }), false);
    assert.equal(shouldRestoreChannel(on, { ...move, beforeParentId: null, afterParentId: null }), false);
  });

  it("ничего не изменилось — возвращать нечего", () => {
    assert.equal(shouldRestoreChannel(on, { ...move, afterPosition: move.beforePosition }), false);
  });
});

describe("Запрет перемещения каналов: пачка событий", () => {
  const on = { channelMoveLock: true, lockedCategoryIds: ["L"] };
  const change = (id: string, beforeParentId: string | null, afterParentId: string | null, beforePosition: number, afterPosition: number, group = "text") =>
    ({ channelId: id, beforeParentId, afterParentId, beforePosition, afterPosition, group });
  const categories = (positions: Record<string, number>) =>
    Object.entries(positions).map(([id, position]) => ({ id, parentId: null, position, group: "category" }));
  const channels = (parentId: string, positions: Record<string, number>) =>
    Object.entries(positions).map(([id, position]) => ({ id, parentId, position, group: "text" }));

  it("свободную категорию можно перенести мимо закрытой", () => {
    const moves = [change("Z", null, null, 4, 1, "category"), change("A", null, null, 1, 2, "category"), change("L", null, null, 2, 3, "category"), change("B", null, null, 3, 4, "category")];
    assert.deepEqual(channelsToRestore(on, moves, categories({ c0: 0, Z: 1, A: 2, L: 3, B: 4 })), []);
  });

  it("закрытая категория возвращается вместе с порядком соседей", () => {
    const moves = [change("L", null, null, 2, 4, "category"), change("B", null, null, 3, 2, "category"), change("C", null, null, 4, 3, "category")];
    assert.deepEqual(channelsToRestore(on, moves, categories({ c0: 0, A: 1, B: 2, C: 3, L: 4 })).sort(), ["B", "C", "L"]);
  });

  it("каналы закрытой категории, сдвинувшиеся вслед за чужим переносом, не возвращаются", () => {
    const moves = [change("x", "L", "L", 5, 6), change("y", "L", "L", 6, 7), change("m", "F", "F", 9, 1)];
    assert.deepEqual(channelsToRestore(on, moves, [...channels("L", { x: 6, y: 7 }), ...channels("F", { m: 1, n: 2 })]), []);
  });

  it("перестановка внутри закрытой категории и выход из неё отменяются", () => {
    const inside = [change("x", "L", "L", 0, 2), change("y", "L", "L", 1, 0), change("z", "L", "L", 2, 1)];
    assert.deepEqual(channelsToRestore(on, inside, channels("L", { y: 0, z: 1, x: 2 })).sort(), ["x", "y", "z"]);
    const out = [change("x", "L", "F", 0, 1), change("n", "F", "F", 1, 2)];
    assert.deepEqual(channelsToRestore(on, out, [...channels("L", { y: 1 }), ...channels("F", { m: 0, x: 1, n: 2 })]).sort(), ["n", "x"]);
  });

  it("в свободной категории перестановка работает как раньше", () => {
    const moves = [change("m", "F", "F", 0, 1), change("n", "F", "F", 1, 0)];
    assert.deepEqual(channelsToRestore(on, moves, channels("F", { n: 0, m: 1 })), []);
  });
});
