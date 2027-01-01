import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { SHEET_MARGIN, newElement, type LayoutElement } from "@court/core/sheet-layout";
import { angleTo, centerOf, fitView, moveElement, resizeElement, rotateElement, zoomAt } from "../src/pages/designer/geometry";

const image = (patch: Partial<LayoutElement> = {}): LayoutElement => ({ ...newElement("image", "i"), x: 100, y: 100, w: 200, h: 100, ...patch });
const text = (patch: Partial<LayoutElement> = {}): LayoutElement => ({ ...newElement("text", "t"), x: 100, y: 100, w: 200, h: 40, fontSize: 20, ...patch });
const near = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 0.02, `${actual} ≈ ${expected}`);

describe("перемещение", () => {
  it("сдвигает элемент на заданное расстояние", () => {
    const moved = moveElement(image(), { x: 30, y: -40 });
    assert.deepEqual([moved.x, moved.y], [130, 60]);
  });

  it("изображение уходит за край листа, текст остаётся в полях документа", () => {
    assert.equal(moveElement(image(), { x: -500, y: 0 }).x, -400);
    assert.equal(moveElement(text(), { x: -500, y: 0 }).x, SHEET_MARGIN.left);
    assert.equal(moveElement(text({ overflow: true }), { x: -500, y: 0 }).x, -400);
  });
});

describe("изменение размера", () => {
  it("правый маркер меняет только ширину, левый край на месте", () => {
    const resized = resizeElement(image(), { hx: 1, hy: 0 }, { x: 50, y: 999 });
    assert.deepEqual([resized.x, resized.y, resized.w, resized.h], [100, 100, 250, 100]);
  });

  it("левый маркер двигает левый край, правый на месте", () => {
    const resized = resizeElement(image(), { hx: -1, hy: 0 }, { x: -50, y: 0 });
    assert.deepEqual([resized.x, resized.w], [50, 250]);
  });

  it("у повёрнутого элемента противоположная сторона остаётся на месте", () => {
    const start = image({ rotation: 90 });
    const resized = resizeElement(start, { hx: 1, hy: 0 }, { x: 0, y: 60 });
    near(resized.w, 260);
    // Левая сторона после поворота на 90° смотрит вверх: её середина не сдвинулась.
    const before = centerOf(start);
    const after = centerOf(resized);
    near(after.x, before.x);
    near(after.y - resized.w / 2, before.y - start.w / 2);
  });

  it("угловой маркер масштабирует с сохранением пропорций и шрифта", () => {
    const resized = resizeElement(text(), { hx: 1, hy: 1 }, { x: 200, y: 0 });
    assert.deepEqual([resized.w, resized.h, resized.fontSize], [400, 80, 40]);
    assert.deepEqual([resized.x, resized.y], [100, 100]);
  });

  it("угловой маркер в свободном режиме меняет стороны независимо", () => {
    const resized = resizeElement(image(), { hx: 1, hy: 1 }, { x: 50, y: 20 }, true);
    assert.deepEqual([resized.w, resized.h], [250, 120]);
  });

  it("элемент не схлопывается меньше минимального размера", () => {
    const resized = resizeElement(image(), { hx: 1, hy: 0 }, { x: -5000, y: 0 });
    assert.equal(resized.w, 4);
  });
});

describe("поворот", () => {
  it("поворачивает на любой угол вокруг центра", () => {
    const start = image();
    const center = centerOf(start);
    const rotated = rotateElement(start, angleTo(center, { x: center.x, y: center.y - 50 }), angleTo(center, { x: center.x + 50, y: center.y }));
    assert.equal(rotated.rotation, 90);
    assert.deepEqual(centerOf(rotated), center);
  });

  it("с привязкой угол кратен 15°", () => {
    assert.equal(rotateElement(image(), 0, 37, true).rotation, 30);
    assert.equal(rotateElement(image(), 0, 37).rotation, 37);
  });

  it("угол приводится к диапазону от −180 до 180", () => {
    assert.equal(rotateElement(image({ rotation: 170 }), 0, 30).rotation, -160);
  });
});

describe("масштаб рабочей области", () => {
  it("лист целиком помещается в окно и стоит по центру", () => {
    const view = fitView(1000, 800, 794, 1123);
    assert.ok(794 * view.zoom <= 1000 && 1123 * view.zoom <= 800);
    near(view.x + (794 * view.zoom) / 2, 500);
  });

  it("точка под курсором остаётся на месте при увеличении", () => {
    const view = { zoom: 1, x: 100, y: 50 };
    const at = { x: 400, y: 300 };
    const zoomed = zoomAt(view, 2, at);
    near((at.x - zoomed.x) / zoomed.zoom, (at.x - view.x) / view.zoom);
    near((at.y - zoomed.y) / zoomed.zoom, (at.y - view.y) / view.zoom);
  });
});
