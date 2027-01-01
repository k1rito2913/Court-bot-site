import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { moveItem, pickGroup, pickIndex, reconcileGroups, stepItem, type SortBox, type SortGroup } from "../src/components/sortable-model";

// Столбик элементов заданной высоты с зазором 8.
function column(heights: Record<string, number>): Map<string, SortBox> {
  const boxes = new Map<string, SortBox>();
  let top = 0;
  for (const [id, height] of Object.entries(heights)) {
    boxes.set(id, { top, bottom: top + height });
    top += height + 8;
  }
  return boxes;
}

const flat = (groups: SortGroup[]) => groups.flatMap((group) => group.items);

describe("Перетаскивание: новый порядок", () => {
  const list = [{ id: "g", items: ["a", "b", "c", "d", "e"] }];

  it("ставит элемент в любую позицию, ничего не теряя и не дублируя", () => {
    for (const id of list[0]!.items) {
      for (let index = 0; index < 5; index++) {
        const next = moveItem(list, id, "g", index);
        assert.equal(next[0]!.items[index], id);
        assert.deepEqual([...flat(next)].sort(), ["a", "b", "c", "d", "e"]);
      }
    }
  });

  it("переносит между группами и в пустую группу", () => {
    const groups = [
      { id: "x", items: ["a", "b"] },
      { id: "y", items: [] },
    ];
    assert.deepEqual(moveItem(groups, "a", "y", 0), [
      { id: "x", items: ["b"] },
      { id: "y", items: ["a"] },
    ]);
  });

  it("индекс за пределами списка не ломает порядок", () => {
    assert.deepEqual(moveItem(list, "a", "g", 99)[0]!.items, ["b", "c", "d", "e", "a"]);
    assert.deepEqual(moveItem(list, "e", "g", -5)[0]!.items, ["e", "a", "b", "c", "d"]);
  });
});

describe("Перетаскивание: выбор места", () => {
  const ids = ["a", "b", "c", "d"];
  const boxes = column({ a: 40, b: 40, c: 40, d: 40 });

  it("без движения элемент остаётся на месте", () => {
    ids.forEach((id, index) => assert.equal(pickIndex(ids, id, boxes, boxes.get(id)!.top), index));
  });

  it("первый и последний элементы перемещаются через весь список за один раз", () => {
    assert.equal(pickIndex(ids, "a", boxes, boxes.get("d")!.top), 3);
    assert.equal(pickIndex(ids, "d", boxes, boxes.get("a")!.top), 0);
  });

  it("резкий рывок за края списка даёт крайние позиции", () => {
    assert.equal(pickIndex(ids, "b", boxes, 100_000), 3);
    assert.equal(pickIndex(ids, "b", boxes, -100_000), 0);
  });

  it("результат зависит только от положения, а не от того, где сейчас слот", () => {
    const tall = { a: 40, b: 200, c: 40, d: 120 };
    const order = ["a", "b", "c", "d"];
    for (let top = -50; top < 600; top += 7) {
      const index = pickIndex(order, "a", column(tall), top);
      const moved = moveItem([{ id: "g", items: order }], "a", "g", index)[0]!.items;
      const heights = Object.fromEntries(moved.map((id) => [id, tall[id as keyof typeof tall]]));
      assert.equal(pickIndex(moved, "a", column(heights), top), index, `дрожание на отметке ${top}`);
    }
  });

  it("в пустом списке единственное место — начало", () => {
    assert.equal(pickIndex([], "z", new Map(), 500), 0);
  });

  it("группа выбирается по положению курсора", () => {
    const groups = new Map([
      ["x", { top: 0, bottom: 100 }],
      ["y", { top: 150, bottom: 300 }],
    ]);
    assert.equal(pickGroup(["x", "y"], groups, 50), "x");
    assert.equal(pickGroup(["x", "y"], groups, 200), "y");
    assert.equal(pickGroup(["x", "y"], groups, 120), "x");
    assert.equal(pickGroup(["x", "y"], groups, 9_999), "y");
  });
});

describe("Перетаскивание: устойчивость", () => {
  it("данные изменились во время перетаскивания — без потерь и дублей", () => {
    const preview = [
      { id: "x", items: ["b", "a"] },
      { id: "y", items: ["gone"] },
    ];
    const current = [
      { id: "x", items: ["a", "b", "new"] },
      { id: "y", items: [] },
    ];
    assert.deepEqual(reconcileGroups(preview, current), [
      { id: "x", items: ["b", "a", "new"] },
      { id: "y", items: [] },
    ]);
  });

  it("клавиатура двигает на шаг и переходит в соседнюю группу", () => {
    const groups = [
      { id: "x", items: ["a", "b"] },
      { id: "y", items: ["c"] },
    ];
    assert.deepEqual(stepItem(groups, "a", 1)?.groups[0]!.items, ["b", "a"]);
    assert.deepEqual(stepItem(groups, "b", 1)?.groups, [
      { id: "x", items: ["a"] },
      { id: "y", items: ["b", "c"] },
    ]);
    assert.equal(stepItem(groups, "a", -1), null);
    assert.equal(stepItem(groups, "c", 1), null);
  });

  it("в закрытую группу перенести нельзя", () => {
    const groups = [
      { id: "x", items: ["a"] },
      { id: "none", items: ["b"] },
    ];
    assert.equal(stepItem(groups, "a", 1, ["none"]), null);
    assert.equal(stepItem(groups, "b", 1, ["none"]), null);
    assert.deepEqual(stepItem(groups, "b", -1, ["none"])?.groups[0]!.items, ["a", "b"]);
  });
});
