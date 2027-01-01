import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { normalizeDocumentStyle, normalizeStyleRef, parseStyleRef, styleRef } from "../src/document-styles";
import {
  PALETTE_KINDS,
  SHEET_BOTTOM,
  SHEET_H,
  SHEET_MARGIN,
  SHEET_NEXT_TOP,
  SHEET_W,
  TEXT_AREA,
  bodyArea,
  bodyInset,
  elementsOnPage,
  emptyLayout,
  keepOnSheet,
  layoutFonts,
  newElement,
  normalizeLayout,
  rotatedBounds,
  serializeLayout,
  type LayoutElement,
  type SheetLayout,
} from "../src/sheet-layout";

// Лист, собранный как встроенный шаблон: шапка, название, текст, подписи и печать.
const place = (kind: LayoutElement["kind"], id: string, box: Partial<LayoutElement>): LayoutElement => ({ ...newElement(kind, id), ...box });
const sample = (): SheetLayout => ({
  version: 1,
  elements: [
    place("title", "title", { x: 32, y: 234, w: 730, h: 60 }),
    place("meta", "meta", { x: 32, y: 306, w: 730, h: 17 }),
    place("body", "body", { x: 32, y: 331, w: 730, h: 608 }),
    place("signers", "signers", { x: 32, y: 955, w: 480, h: 140 }),
    place("seal", "seal", { x: 622, y: 955, w: 140, h: 140 }),
  ],
});

describe("ссылка на свой шаблон листа", () => {
  it("хранит суд и номер шаблона", () => {
    assert.equal(styleRef("FEDERAL_DECISION", 12), "FEDERAL_DECISION#12");
    assert.deepEqual(parseStyleRef("FEDERAL_DECISION#12"), { base: "FEDERAL_DECISION", design: 12 });
    assert.equal(normalizeStyleRef("FEDERAL_DECISION#12"), "FEDERAL_DECISION#12");
  });

  it("права и печать считаются по суду", () => {
    assert.equal(normalizeDocumentStyle("APPEAL_DECISION#7"), "APPEAL_DECISION");
  });

  it("встроенные и старые оформления работают как раньше", () => {
    assert.deepEqual(parseStyleRef("SUPREME"), { base: "SUPREME", design: null });
    assert.equal(normalizeStyleRef("MODERN"), "FEDERAL_DECISION");
    assert.equal(normalizeDocumentStyle(undefined), "SUPREME");
  });

  it("битая ссылка не превращается в чужой шаблон", () => {
    assert.equal(normalizeStyleRef("UNKNOWN#5"), "SUPREME");
    assert.equal(normalizeStyleRef("SUPREME#0"), "SUPREME");
    assert.equal(normalizeStyleRef("SUPREME#abc"), "SUPREME");
  });
});

describe("элементы", () => {
  it("новый шаблон — пустой лист", () => {
    assert.deepEqual(emptyLayout(), { version: 1, elements: [] });
    assert.deepEqual(normalizeLayout(serializeLayout(emptyLayout())), emptyLayout());
  });

  it("любой элемент можно добавить: новый помещается на лист", () => {
    for (const kind of PALETTE_KINDS) {
      const el = newElement(kind, kind);
      assert.equal(keepOnSheet(el), el, kind);
      assert.ok(el.w <= SHEET_W && el.h <= SHEET_H, kind);
    }
  });

  it("ни один элемент не обязателен: удалённые не возвращаются", () => {
    const layout = { version: 1, elements: [newElement("text", "only")] };
    assert.deepEqual(normalizeLayout(layout).elements.map((el) => el.kind), ["text"]);
  });

  it("текст документа на листе один", () => {
    const layout = { elements: [newElement("body", "a"), newElement("body", "b"), newElement("signers", "s1"), newElement("signers", "s2")] };
    assert.deepEqual(normalizeLayout(layout).elements.map((el) => el.id), ["a", "s1", "s2"]);
  });
});

describe("блок подписей", () => {
  it("имя, должность и подпись оформляются отдельно", () => {
    const signers = newElement("signers", "s");
    const changed = { ...signers, signerName: { ...signers.signerName, font: "Montserrat", fontSize: 20 }, signerPosition: { ...signers.signerPosition, show: false }, signerSignature: { ...signers.signerSignature, color: "#7a1f2b", margin: [12, 0, 0, 0] } };
    const restored = normalizeLayout(JSON.parse(JSON.stringify({ elements: [changed] }))).elements[0]!;
    assert.equal(restored.signerName.font, "Montserrat");
    assert.equal(restored.signerName.fontSize, 20);
    assert.equal(restored.signerPosition.show, false);
    assert.equal(restored.signerSignature.color, "#7a1f2b");
    assert.deepEqual(restored.signerSignature.margin, [12, 0, 0, 0]);
    // Остальное осталось как было.
    assert.equal(restored.signerPosition.fontSize, signers.signerPosition.fontSize);
  });

  it("шрифты скрытых частей не загружаются", () => {
    const signers = newElement("signers", "s");
    const fonts = (el: LayoutElement) => layoutFonts({ version: 1, elements: [el] });
    assert.ok(fonts(signers).some((font) => font.includes("Marck Script")));
    assert.ok(!fonts({ ...signers, signerSignature: { ...signers.signerSignature, show: false } }).some((font) => font.includes("Marck Script")));
  });
});

describe("ограничение текста листом", () => {
  const text = (patch: object) => ({ ...newElement("text", "t"), ...patch });

  it("возвращает текст в пределы полей документа", () => {
    const moved = keepOnSheet(text({ x: -50, y: SHEET_H - 5, w: 200, h: 20 }));
    assert.equal(moved.x, SHEET_MARGIN.left);
    assert.equal(moved.y, SHEET_H - SHEET_MARGIN.bottom - 20);
    const top = keepOnSheet(text({ x: SHEET_W, y: 0, w: 200, h: 20 }));
    assert.equal(top.x, SHEET_W - SHEET_MARGIN.right - 200);
    assert.equal(top.y, SHEET_MARGIN.top);
  });

  it("текст у самого края листа, но за полями, сдвигается внутрь", () => {
    assert.equal(keepOnSheet(text({ x: 5, y: 100, w: 200, h: 20 })).x, SHEET_MARGIN.left);
  });

  it("не шире и не выше области текста", () => {
    const wide = keepOnSheet(text({ x: 10, y: 100, w: SHEET_W + 300, h: 20 }));
    assert.equal(wide.w, TEXT_AREA.w);
    assert.equal(wide.x, SHEET_MARGIN.left);
  });

  it("учитывает поворот", () => {
    const turned = keepOnSheet(text({ x: 0, y: 0, w: 300, h: 20, rotation: 90 }));
    const bounds = rotatedBounds(turned);
    assert.ok(bounds.left >= SHEET_MARGIN.left - 0.001 && bounds.top >= SHEET_MARGIN.top - 0.001);
  });

  it("с разрешением выхода текст не трогается", () => {
    const free = text({ x: -500, y: -500, overflow: true });
    assert.equal(keepOnSheet(free), free);
  });

  it("нетекстовые элементы выходят за лист свободно", () => {
    const seal = { ...newElement("seal", "s"), x: SHEET_W - 20, y: SHEET_H - 20 };
    assert.equal(keepOnSheet(seal), seal);
  });
});

describe("нормализация шаблона", () => {
  it("мусор заменяется пустым листом", () => {
    assert.deepEqual(normalizeLayout("не json"), emptyLayout());
    assert.deepEqual(normalizeLayout({ elements: "нет" }), emptyLayout());
  });

  it("сохранённый шаблон читается без изменений", () => {
    const layout = sample();
    assert.deepEqual(normalizeLayout(serializeLayout(layout)), layout);
  });

  it("сохраняет положение, размер, поворот, порядок и состояние слоёв", () => {
    const seal = { ...newElement("seal", "seal-x"), x: 700.5, y: 1000, w: 262, h: 262, rotation: -14, locked: true, hidden: true, opacity: 0.5, margin: [1, 2, 3, 4] };
    const layout = { version: 1, elements: [seal, ...sample().elements] };
    const restored = normalizeLayout(JSON.parse(JSON.stringify(layout)));
    assert.equal(restored.elements[0]!.id, "seal-x");
    assert.deepEqual(
      (({ x, y, w, h, rotation, locked, hidden, opacity, margin }) => ({ x, y, w, h, rotation, locked, hidden, opacity, margin }))(restored.elements[0]!),
      { x: 700.5, y: 1000, w: 262, h: 262, rotation: -14, locked: true, hidden: true, opacity: 0.5, margin: [1, 2, 3, 4] },
    );
  });

  it("не пускает чужие картинки и неизвестные значения", () => {
    const raw = { elements: [{ kind: "image", id: "i", x: 0, y: 0, w: 10, h: 10, src: "https://example.com/x.png", color: "red", font: "Comic", weight: 950, pages: "never" }, { kind: "bomb" }, null] };
    const image = normalizeLayout(raw).elements.find((el) => el.id === "i")!;
    assert.equal(image.src, "");
    assert.equal(image.color, "#000000");
    assert.equal(image.font, "Inter");
    assert.equal(image.weight, 400);
    assert.equal(image.pages, "first");
    assert.equal(normalizeLayout(raw).elements.length, 1);
  });

  it("понимает прежнюю запись жирного и прописных", () => {
    const raw = { elements: [{ kind: "text", id: "t", x: 10, y: 10, w: 100, h: 20, bold: true, uppercase: true }] };
    const el = normalizeLayout(raw).elements.find((item) => item.id === "t")!;
    assert.equal(el.weight, 700);
    assert.equal(el.textCase, "upper");
  });

  it("одинаковые идентификаторы разводятся", () => {
    const one = newElement("text", "same");
    const ids = normalizeLayout({ elements: [one, one] }).elements.map((el) => el.id);
    assert.equal(new Set(ids).size, ids.length);
  });
});

describe("страницы", () => {
  const layout = sample();
  const body = layout.elements.find((el) => el.kind === "body")!;
  const signers = layout.elements.find((el) => el.kind === "signers")!;

  it("на одной странице показано всё", () => {
    assert.equal(elementsOnPage(layout, 0, 1).length, layout.elements.length);
  });

  it("название только на первой странице, подписи и печать — на последней, текст — на каждой", () => {
    const first = elementsOnPage(layout, 0, 3).map((el) => el.id);
    const middle = elementsOnPage(layout, 1, 3).map((el) => el.id);
    const last = elementsOnPage(layout, 2, 3).map((el) => el.id);
    assert.ok(first.includes("title") && !first.includes("seal"));
    assert.deepEqual(middle, ["body"]);
    assert.deepEqual(last, ["body", "signers", "seal"]);
  });

  it("скрытый слой не рисуется", () => {
    const hidden = { ...layout, elements: layout.elements.map((el) => (el.id === "seal" ? { ...el, hidden: true } : el)) };
    assert.ok(!elementsOnPage(hidden, 0, 1).some((el) => el.id === "seal"));
  });

  it("лист без текста документа остаётся одной страницей", () => {
    assert.deepEqual(bodyArea(emptyLayout(), "single"), { y: 0, h: 0, capacity: 0 });
  });

  it("документ на одну страницу занимает область текста из шаблона", () => {
    assert.deepEqual(bodyArea(layout, "single"), { y: body.y, h: body.h, capacity: body.h });
  });

  it("в многостраничном документе текст идёт до низа листа", () => {
    assert.deepEqual(bodyArea(layout, "first"), { y: body.y, h: SHEET_H - SHEET_BOTTOM - body.y, capacity: SHEET_H - SHEET_BOTTOM - body.y });
    assert.equal(bodyArea(layout, "middle").capacity, SHEET_H - SHEET_NEXT_TOP - SHEET_BOTTOM);
  });

  it("на последней странице текст не заходит на подписи", () => {
    assert.deepEqual(bodyArea(layout, "last"), { y: SHEET_NEXT_TOP, h: signers.y - SHEET_NEXT_TOP, capacity: signers.y - SHEET_NEXT_TOP });
  });

  it("отступ «на всех страницах» держит поля: текст начинается ниже него и не доходит до нижнего", () => {
    const top = { ...newElement("spacer", "top"), x: 32, y: 0, w: 730, h: 90, pages: "all" as const };
    const bottom = { ...newElement("spacer", "bottom"), x: 32, y: 1000, w: 730, h: 123, pages: "all" as const };
    const spaced = { ...layout, elements: [...layout.elements, top, bottom] };
    assert.deepEqual(bodyArea(spaced, "middle"), { y: 90, h: 910, capacity: 910 });
    assert.equal(bodyArea(spaced, "first").capacity, 1000 - body.y);
    // Документ на одну страницу по-прежнему занимает область из шаблона.
    assert.equal(bodyArea(spaced, "single").capacity, body.h);
  });

  it("отступ в стороне от текста на него не влияет", () => {
    const aside = { ...newElement("spacer", "aside"), x: -300, y: 0, w: 200, h: 500, pages: "all" as const };
    assert.deepEqual(bodyArea({ ...layout, elements: [...layout.elements, aside] }, "middle"), bodyArea(layout, "middle"));
  });

  it("внешние отступы текста документа уменьшают место под текст", () => {
    const outer = { ...layout, elements: layout.elements.map((el) => (el.kind === "body" ? { ...el, margin: [12, 20, 8, 20] as [number, number, number, number] } : el)) };
    assert.equal(bodyArea(outer, "single").capacity, body.h - 20);
    assert.deepEqual(bodyInset(outer.elements.find((el) => el.kind === "body")!), { x: 40, y: 20 });
  });

  it("внутренние отступы уменьшают место под текст, подложка его не ограничивает", () => {
    const watermark = { ...newElement("image", "mark"), x: 200, y: 500, w: 400, h: 400, pages: "all" as const };
    const padded = { ...layout, elements: [watermark, ...layout.elements.map((el) => (el.kind === "body" ? { ...el, padding: [10, 0, 6, 0] as [number, number, number, number] } : el))] };
    assert.equal(bodyArea(padded, "middle").capacity, SHEET_H - SHEET_NEXT_TOP - SHEET_BOTTOM - 16);
  });
});
