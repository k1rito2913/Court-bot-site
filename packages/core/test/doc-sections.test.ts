import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { freeSectionTitles, insertSection, joinConflict, joinPage, pageRange, pageStartOf, removePage, removeSection, splitPage, type SectionLike } from "../src/doc-sections";

const s = (id: string, title: string, newPage = false): SectionLike => ({ id, title, ...(newPage ? { newPage: true } : {}) });
const view = (sections: SectionLike[]) => sections.map((x) => `${x.newPage ? "| " : ""}${x.title || "—"}`).join(", ");

describe("порядок секций на странице", () => {
  it("«Установил» встаёт под преамбулой, даже если «Решил» добавили раньше", () => {
    const page = [s("a", ""), s("b", "Решил")];
    assert.equal(view(insertSection(page, 0, s("c", "Установил"))), "—, Установил, Решил");
  });

  it("секции идут в порядке выпадающего списка независимо от порядка добавления", () => {
    let page: SectionLike[] = [];
    for (const [id, title] of [["1", "Определил"], ["2", "Постановил"], ["3", ""], ["4", "Решил"], ["5", "Установил"]]) page = insertSection(page, 0, s(id!, title!));
    assert.equal(view(page), "—, Установил, Постановил, Решил, Определил");
  });

  it("заголовок с двоеточием и в другом регистре считается тем же", () => {
    const page = [s("a", ""), s("b", "решил:")];
    assert.equal(view(insertSection(page, 0, s("c", "Постановил"))), "—, Постановил, решил:");
  });

  it("свои заголовки остаются на месте", () => {
    const page = [s("a", ""), s("b", "Заслушал"), s("c", "Решил")];
    assert.equal(view(insertSection(page, 0, s("d", "Установил"))), "—, Установил, Заслушал, Решил");
  });

  it("секция добавляется на свою страницу и не трогает соседние", () => {
    const doc = [s("a", ""), s("b", "Решил"), s("c", "", true), s("d", "Решил"), s("e", "", true)];
    assert.equal(view(insertSection(doc, 2, s("x", "Установил"))), "—, Решил, | —, Установил, Решил, | —");
  });

  it("если секция встаёт первой на странице, разрыв страницы переходит к ней", () => {
    const doc = [s("a", ""), s("b", "Решил", true)];
    const next = insertSection(doc, 1, s("x", "Установил"));
    assert.equal(view(next), "—, | Установил, Решил");
    assert.equal(pageRange(next, 1).end, 3);
  });
});

describe("одна секция на страницу", () => {
  it("занятые заголовки нельзя выбрать повторно", () => {
    assert.deepEqual(freeSectionTitles([s("a", ""), s("b", "Установил:")]), ["Постановил", "Решил", "Определил"]);
    assert.deepEqual(freeSectionTitles([]), ["", "Установил", "Постановил", "Решил", "Определил"]);
  });

  it("на другой странице те же заголовки свободны", () => {
    const doc = [s("a", ""), s("b", "Установил"), s("c", "", true)];
    const { start, end } = pageRange(doc, 2);
    assert.deepEqual(freeSectionTitles(doc.slice(start, end)), ["Установил", "Постановил", "Решил", "Определил"]);
  });
});

describe("удаление", () => {
  const doc = () => [s("a", ""), s("b", "Установил"), s("c", "", true), s("d", "Установил"), s("e", "Решил"), s("f", "", true)];

  it("страница удаляется вместе со всеми своими секциями", () => {
    assert.equal(view(removePage(doc(), 2)), "—, Установил, | —");
  });

  it("секции удалённой страницы не переезжают на первую", () => {
    const next = removePage(doc(), 2);
    assert.deepEqual(next.map((x) => x.id), ["a", "b", "f"]);
  });

  it("удаление первой секции страницы оставляет остальные на той же странице", () => {
    const next = removeSection(doc(), "c");
    assert.equal(view(next), "—, Установил, | Установил, Решил, | —");
    assert.equal(pageStartOf(next, 3), 2);
  });

  it("удаление единственной секции страницы убирает страницу", () => {
    assert.equal(view(removeSection(doc(), "f")), "—, Установил, | —, Установил, Решил");
  });

  it("удаление секции в середине страницы ничего больше не меняет", () => {
    assert.equal(view(removeSection(doc(), "d")), "—, Установил, | —, Решил, | —");
  });
});

describe("разрыв страницы", () => {
  it("новая страница начинается с выбранной секции", () => {
    assert.equal(view(splitPage([s("a", ""), s("b", "Установил"), s("c", "Решил")], 1)), "—, | Установил, Решил");
  });

  it("страницу нельзя присоединить, если секции задвоятся", () => {
    const doc = [s("a", ""), s("b", "Установил"), s("c", "", true), s("d", "Установил")];
    assert.equal(joinConflict(doc, 2), "Без заголовка");
    assert.equal(joinConflict([s("a", ""), s("b", "Установил"), s("c", "Установил", true)], 2), "Установил");
  });

  it("свои заголовки присоединению не мешают", () => {
    assert.equal(joinConflict([s("a", "Заслушал"), s("b", "Заслушал", true)], 1), null);
  });

  it("при присоединении секции встают по порядку", () => {
    const doc = [s("a", ""), s("b", "Решил"), s("c", "Установил", true), s("d", "Определил"), s("e", "", true)];
    assert.equal(joinConflict(doc, 2), null);
    assert.equal(view(joinPage(doc, 2)), "—, Установил, Решил, Определил, | —");
  });
});
