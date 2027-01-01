import { MIN_ELEMENT_SIZE, isStyledKind, keepOnSheet, normalizeRotation, type LayoutElement } from "@court/core/sheet-layout";

// Геометрия редактора шаблонов: перемещение, изменение размера, масштаб и поворот элемента.
// Все функции считают от состояния на момент захвата, поэтому при долгом движении ошибка не копится.
export type Point = { x: number; y: number };

// Маркер: -1, 0 или 1 по каждой оси (левый/верхний, середина, правый/нижний).
export type Handle = { hx: -1 | 0 | 1; hy: -1 | 0 | 1 };

export const HANDLES: Handle[] = [
  { hx: -1, hy: -1 },
  { hx: 0, hy: -1 },
  { hx: 1, hy: -1 },
  { hx: -1, hy: 0 },
  { hx: 1, hy: 0 },
  { hx: -1, hy: 1 },
  { hx: 0, hy: 1 },
  { hx: 1, hy: 1 },
];

const rotate = (p: Point, degrees: number): Point => {
  const rad = (degrees * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return { x: p.x * cos - p.y * sin, y: p.x * sin + p.y * cos };
};

const round = (value: number) => Math.round(value * 100) / 100;

export const centerOf = (el: Pick<LayoutElement, "x" | "y" | "w" | "h">): Point => ({ x: el.x + el.w / 2, y: el.y + el.h / 2 });

export function moveElement(start: LayoutElement, delta: Point): LayoutElement {
  // Перетаскивание ставит элемент на целые пиксели листа.
  return keepOnSheet({ ...start, x: Math.round(start.x + delta.x), y: Math.round(start.y + delta.y) });
}

// Боковой маркер меняет ширину или высоту. Угловой масштабирует элемент целиком вместе со шрифтом;
// со свободным режимом (free) угловой меняет ширину и высоту независимо.
export function resizeElement(start: LayoutElement, handle: Handle, delta: Point, free = false): LayoutElement {
  const local = rotate(delta, -start.rotation);
  const minH = start.kind === "shape" ? 1 : MIN_ELEMENT_SIZE;
  let w = start.w + handle.hx * local.x;
  let h = start.h + handle.hy * local.y;
  let scale = 1;

  const corner = handle.hx !== 0 && handle.hy !== 0;
  if (corner && !free) {
    scale = Math.max(w / start.w, h / start.h, MIN_ELEMENT_SIZE / start.w, minH / start.h);
    w = start.w * scale;
    h = start.h * scale;
  } else {
    if (handle.hx === 0) w = start.w;
    if (handle.hy === 0) h = start.h;
    w = Math.max(MIN_ELEMENT_SIZE, w);
    h = Math.max(minH, h);
  }

  // Противоположная сторона или угол остаётся на месте, даже если элемент повёрнут.
  const center = centerOf(start);
  const anchorBefore = rotate({ x: (-handle.hx * start.w) / 2, y: (-handle.hy * start.h) / 2 }, start.rotation);
  const anchorAfter = rotate({ x: (-handle.hx * w) / 2, y: (-handle.hy * h) / 2 }, start.rotation);
  const cx = center.x + anchorBefore.x - anchorAfter.x;
  const cy = center.y + anchorBefore.y - anchorAfter.y;
  // Вместе с элементом масштабируется его шрифт; у блока подписей — шрифт каждой части.
  const sized = (fontSize: number) => Math.min(200, Math.max(4, round(fontSize * scale)));
  const fonts: Partial<LayoutElement> =
    scale === 1
      ? {}
      : start.kind === "signers"
        ? {
            signerName: { ...start.signerName, fontSize: sized(start.signerName.fontSize) },
            signerPosition: { ...start.signerPosition, fontSize: sized(start.signerPosition.fontSize) },
            signerSignature: { ...start.signerSignature, fontSize: sized(start.signerSignature.fontSize) },
          }
        : isStyledKind(start.kind)
          ? { fontSize: sized(start.fontSize) }
          : {};
  return keepOnSheet({ ...start, ...fonts, w: round(w), h: round(h), x: round(cx - w / 2), y: round(cy - h / 2) });
}

export const angleTo = (center: Point, point: Point): number => (Math.atan2(point.y - center.y, point.x - center.x) * 180) / Math.PI;

// Поворот вокруг центра; с привязкой (snap) угол кратен 15°.
export function rotateElement(start: LayoutElement, fromAngle: number, toAngle: number, snap = false): LayoutElement {
  let rotation = start.rotation + (toAngle - fromAngle);
  if (snap) rotation = Math.round(rotation / 15) * 15;
  return keepOnSheet({ ...start, rotation: normalizeRotation(rotation) });
}

// Масштаб и сдвиг, при которых лист целиком виден в окне редактора.
export function fitView(viewW: number, viewH: number, sheetW: number, sheetH: number, margin = 48): { zoom: number; x: number; y: number } {
  const zoom = Math.max(0.1, Math.min(2, (viewW - margin * 2) / sheetW, (viewH - margin * 2) / sheetH));
  return { zoom, x: (viewW - sheetW * zoom) / 2, y: (viewH - sheetH * zoom) / 2 };
}

// Масштабирование вокруг точки окна (курсора или центра).
export function zoomAt(view: { zoom: number; x: number; y: number }, factor: number, at: Point): { zoom: number; x: number; y: number } {
  const zoom = Math.max(0.1, Math.min(4, view.zoom * factor));
  const k = zoom / view.zoom;
  return { zoom, x: at.x - (at.x - view.x) * k, y: at.y - (at.y - view.y) * k };
}
