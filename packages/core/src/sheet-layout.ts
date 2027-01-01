import { sectionTitleKey } from "./doc-sections";
import type { DocumentStyleId } from "./document-styles";

// Свой шаблон листа: элементы со свободным положением, размером, поворотом и порядком слоёв.
export const SHEET_W = 794;
export const SHEET_H = 1123;

// Поля листа на страницах-продолжениях — те же, что у встроенных шаблонов.
export const SHEET_NEXT_TOP = 32;
export const SHEET_BOTTOM = 20;

export const LAYOUT_KINDS = ["text", "image", "shape", "seal", "signature", "date", "spacer", "state", "title", "meta", "body", "signers"] as const;
export type LayoutKind = (typeof LAYOUT_KINDS)[number];

export type LayoutPages = "first" | "last" | "all";
export type LayoutAlign = "left" | "center" | "right" | "justify";
export type LayoutValign = "top" | "middle" | "bottom" | "between";
export type LayoutShape = "rect" | "ellipse";
export type LayoutCase = "none" | "upper" | "lower" | "capitalize";
export type LayoutWrap = "wrap" | "balance" | "pretty" | "nowrap";
export type LayoutDirection = "column" | "row";
// Сверху, справа, снизу, слева.
export type Sides = [number, number, number, number];

export const LAYOUT_FONTS = ["Inter", "Montserrat", "PT Serif", "Marck Script"] as const;
export type LayoutFont = (typeof LAYOUT_FONTS)[number];
export const FONT_STACKS: Record<LayoutFont, string> = {
  Inter: '"Inter Variable", system-ui, sans-serif',
  Montserrat: '"Montserrat Variable", "Inter Variable", sans-serif',
  "PT Serif": '"PT Serif", Georgia, serif',
  "Marck Script": '"Marck Script", cursive',
};
export const FONT_WEIGHTS: { value: number; label: string }[] = [
  { value: 300, label: "Light" },
  { value: 400, label: "Regular" },
  { value: 500, label: "Medium" },
  { value: 600, label: "Semibold" },
  { value: 700, label: "Bold" },
  { value: 800, label: "Extrabold" },
];

// Оформление текста: общее для текстовых элементов, заголовков секций и содержимого документа.
export type TypeStyle = {
  font: LayoutFont;
  weight: number;
  fontSize: number;
  textCase: LayoutCase;
  align: LayoutAlign;
  tracking: number;
  lineHeight: number;
  color: string;
};

// Заголовки секций и содержимое внутри текста документа.
export type BlockStyle = TypeStyle & {
  // Ширина в процентах от области текста.
  width: number;
  margin: Sides;
};

// Часть блока подписей (имя, должность, подпись): оформляется и скрывается отдельно от остальных.
export type PartStyle = TypeStyle & { show: boolean; margin: Sides };

export const SECTION_KEYS = ["установил", "постановил", "решил", "определил"] as const;
export type SectionKey = (typeof SECTION_KEYS)[number];
export const sectionKey = sectionTitleKey;

export type LayoutElement = TypeStyle & {
  id: string;
  kind: LayoutKind;
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
  rotation: number;
  opacity: number;
  pages: LayoutPages;
  locked: boolean;
  hidden: boolean;
  // Текстовому элементу разрешено выходить за границы листа.
  overflow: boolean;
  text: string;
  valign: LayoutValign;
  wrap: LayoutWrap;
  // Внешние отступы: содержимое (вместе с фоном и обводкой) отступает от рамки элемента внутрь.
  margin: Sides;
  // Блок: внутренние отступы, фон, обводка.
  padding: Sides;
  bg: string;
  border: boolean;
  borderColor: string;
  borderWidth: number;
  // Подписанты: как стоят друг относительно друга. Отступ: в какую сторону он отмеряется.
  direction: LayoutDirection;
  gap: number;
  src: string;
  shape: LayoutShape;
  fill: string;
  // Текст документа.
  heading: BlockStyle;
  content: BlockStyle;
  sectionTitles: Record<SectionKey, string>;
  // Блок подписей: имя, должность и подпись каждого подписанта.
  signerName: PartStyle;
  signerPosition: PartStyle;
  signerSignature: PartStyle;
};

// Порядок в списке — порядок слоёв: первый лежит ниже всех.
export type SheetLayout = { version: 1; elements: LayoutElement[] };

export const KIND_LABELS: Record<LayoutKind, string> = {
  text: "Текст",
  image: "Изображение",
  shape: "Фигура",
  seal: "Печать",
  signature: "Подпись",
  date: "Дата",
  spacer: "Отступ",
  state: "Название штата",
  title: "Название документа",
  meta: "Код и дата",
  body: "Содержимое документа",
  signers: "Блок подписей",
};

// Элементы, которые можно добавить на лист: любой из них можно и удалить.
export const PALETTE_KINDS: LayoutKind[] = ["text", "image", "shape", "spacer", "title", "meta", "date", "state", "body", "signers", "signature", "seal"];

// Текст документа на листе один: он делится на страницы.
export const isUniqueKind = (kind: LayoutKind): boolean => kind === "body";

const TEXT_KINDS = new Set<LayoutKind>(["text", "date", "state", "title", "meta", "body", "signers"]);
// Элементы с общей настройкой шрифта. У текста документа шрифт задаётся отдельно для заголовков и содержимого,
// у блока подписей — отдельно для имени, должности и подписи.
const STYLED_KINDS = new Set<LayoutKind>(["text", "date", "state", "title", "meta", "signature"]);
// Элементы-блоки: отступы, фон и обводка.
const BOX_KINDS = new Set<LayoutKind>(["text", "date", "state", "title", "meta", "signers", "body", "shape"]);

export const isTextKind = (kind: LayoutKind): boolean => TEXT_KINDS.has(kind);
export const isStyledKind = (kind: LayoutKind): boolean => STYLED_KINDS.has(kind);
export const isBoxKind = (kind: LayoutKind): boolean => BOX_KINDS.has(kind);

export const STYLE_SEAL_IMAGE: Record<DocumentStyleId, string> = {
  SUPREME: "supreme-seal.png",
  FEDERAL_DECISION: "federal-seal.png",
  APPEAL_DECISION: "appeal-seal.png",
  CASSATION_DECISION: "Cassation-seal.png",
};

export const STYLE_COURT_NAME: Record<DocumentStyleId, string> = {
  SUPREME: "Верховный суд",
  FEDERAL_DECISION: "Федеральный суд",
  APPEAL_DECISION: "Апелляционный суд",
  CASSATION_DECISION: "Кассационный суд",
};

export const EMBLEM_SRC = "/assets/court-emblem.png";

export const MAX_LAYOUT_ELEMENTS = 80;
export const MAX_IMAGE_LENGTH = 1_400_000;
export const MAX_LAYOUT_LENGTH = 6_000_000;
export const MIN_ELEMENT_SIZE = 4;
const MAX_COORD = 4000;

const TYPE: TypeStyle = { font: "Inter", weight: 400, fontSize: 14, textCase: "none", align: "left", tracking: 0, lineHeight: 1.5, color: "#000000" };

// Оформление текста документа, повторяющее встроенные шаблоны.
export const DEFAULT_HEADING: BlockStyle = { ...TYPE, weight: 600, fontSize: 14, textCase: "upper", align: "center", tracking: 0.12, lineHeight: 1.43, width: 100, margin: [8, 0, 8, 0] };
export const DEFAULT_CONTENT: BlockStyle = { ...TYPE, fontSize: 13, align: "justify", width: 100, margin: [0, 0, 0, 0] };

// Части блока подписей, как во встроенных шаблонах.
export const DEFAULT_SIGNER_NAME: PartStyle = { ...TYPE, weight: 700, fontSize: 16, color: "#14120f", show: true, margin: [0, 0, 0, 0] };
export const DEFAULT_SIGNER_POSITION: PartStyle = { ...TYPE, fontSize: 14, lineHeight: 1.43, color: "#64748b", show: true, margin: [4, 0, 0, 0] };
export const DEFAULT_SIGNER_SIGNATURE: PartStyle = { ...TYPE, font: "Marck Script", fontSize: 30, lineHeight: 1.15, tracking: 0.01, color: "#1b2f55", show: true, margin: [4, 0, 0, 0] };

const BLANK: Omit<LayoutElement, "id" | "kind" | "name" | "x" | "y" | "w" | "h"> = {
  ...TYPE,
  rotation: 0,
  opacity: 1,
  pages: "first",
  locked: false,
  hidden: false,
  overflow: false,
  text: "",
  valign: "top",
  wrap: "wrap",
  margin: [0, 0, 0, 0],
  padding: [0, 0, 0, 0],
  bg: "",
  border: false,
  borderColor: "#000000",
  borderWidth: 1,
  direction: "column",
  gap: 0,
  src: "",
  shape: "rect",
  fill: "#000000",
  heading: DEFAULT_HEADING,
  content: DEFAULT_CONTENT,
  sectionTitles: { установил: "", постановил: "", решил: "", определил: "" },
  signerName: DEFAULT_SIGNER_NAME,
  signerPosition: DEFAULT_SIGNER_POSITION,
  signerSignature: DEFAULT_SIGNER_SIGNATURE,
};

type Box = { x: number; y: number; w: number; h: number };

const make = (id: string, kind: LayoutKind, box: Box, patch: Partial<LayoutElement> = {}): LayoutElement => ({
  ...BLANK,
  id,
  kind,
  name: KIND_LABELS[kind],
  ...box,
  ...patch,
});

// Новый шаблон — пустой лист.
export const emptyLayout = (): SheetLayout => ({ version: 1, elements: [] });

// Новый элемент из списка «Элементы»: центр попадает в точку (cx, cy).
export function newElement(kind: LayoutKind, id: string, cx = SHEET_W / 2, cy = SHEET_H / 2): LayoutElement {
  const sizes: Partial<Record<LayoutKind, [number, number]>> = {
    text: [260, 24],
    image: [160, 160],
    shape: [160, 100],
    seal: [140, 140],
    signature: [220, 56],
    date: [200, 22],
    spacer: [SHEET_W - 64, 32],
    state: [SHEET_W - 64, 16],
    title: [SHEET_W - 64, 60],
    meta: [SHEET_W - 64, 18],
    body: [SHEET_W - 64, 560],
    signers: [480, 140],
  };
  const [w, h] = sizes[kind] ?? [200, 40];
  // Оформление по умолчанию повторяет встроенные шаблоны.
  const patches: Partial<Record<LayoutKind, Partial<LayoutElement>>> = {
    text: { text: "Текст" },
    spacer: { pages: "all" },
    signature: { font: "Marck Script", fontSize: 30, color: "#1b2f55", align: "center", pages: "last" },
    seal: { pages: "last" },
    state: { fontSize: 10, weight: 700, textCase: "upper", tracking: 0.28, color: "#7a1f2b", align: "center" },
    title: { fontSize: 16, lineHeight: 1.25, weight: 700, textCase: "upper", tracking: 0.02, align: "center", valign: "middle" },
    meta: { fontSize: 11, weight: 600, textCase: "upper", tracking: 0.08, align: "right" },
    body: { pages: "all" },
    signers: { pages: "last", valign: "bottom", gap: 20 },
  };
  return keepOnSheet(make(id, kind, { x: Math.round(cx - w / 2), y: Math.round(cy - h / 2), w, h }, patches[kind]));
}

// Прямоугольник, в который вписан повёрнутый элемент.
export function rotatedBounds(el: Box & { rotation: number }): { left: number; top: number; right: number; bottom: number } {
  const rad = (el.rotation * Math.PI) / 180;
  const cos = Math.abs(Math.cos(rad));
  const sin = Math.abs(Math.sin(rad));
  const halfW = (el.w * cos + el.h * sin) / 2;
  const halfH = (el.w * sin + el.h * cos) / 2;
  const cx = el.x + el.w / 2;
  const cy = el.y + el.h / 2;
  return { left: cx - halfW, top: cy - halfH, right: cx + halfW, bottom: cy + halfH };
}

// Поля документа — те же, что у встроенных шаблонов: текст держится внутри них.
export const SHEET_MARGIN = { top: 20, right: 32, bottom: 28, left: 32 } as const;
// Область, в которой живёт текст.
export const TEXT_AREA = {
  left: SHEET_MARGIN.left,
  top: SHEET_MARGIN.top,
  right: SHEET_W - SHEET_MARGIN.right,
  bottom: SHEET_H - SHEET_MARGIN.bottom,
  w: SHEET_W - SHEET_MARGIN.left - SHEET_MARGIN.right,
  h: SHEET_H - SHEET_MARGIN.top - SHEET_MARGIN.bottom,
} as const;

// Ограничение текста: текстовый элемент остаётся в пределах полей документа, пока ему явно не разрешён выход.
export function keepOnSheet<T extends LayoutElement>(el: T): T {
  if (!isTextKind(el.kind) || el.overflow) return el;
  const straight = Math.abs(el.rotation % 180) < 0.01;
  const turned = Math.abs(Math.abs(el.rotation % 180) - 90) < 0.01;
  const w = straight ? Math.min(el.w, TEXT_AREA.w) : turned ? Math.min(el.w, TEXT_AREA.h) : el.w;
  const h = straight ? Math.min(el.h, TEXT_AREA.h) : turned ? Math.min(el.h, TEXT_AREA.w) : el.h;
  const bounds = rotatedBounds({ x: el.x, y: el.y, w, h, rotation: el.rotation });
  const shift = (low: number, high: number, min: number, max: number) => {
    if (high - low > max - min) return (min + max - (low + high)) / 2;
    if (low < min) return min - low;
    if (high > max) return max - high;
    return 0;
  };
  const dx = shift(bounds.left, bounds.right, TEXT_AREA.left, TEXT_AREA.right);
  const dy = shift(bounds.top, bounds.bottom, TEXT_AREA.top, TEXT_AREA.bottom);
  if (!dx && !dy && w === el.w && h === el.h) return el;
  return { ...el, w, h, x: el.x + dx, y: el.y + dy };
}

const COLOR = /^#[0-9a-f]{6}$/i;
const IMAGE_DATA = /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/;
const ASSET = /^\/assets\/[A-Za-z0-9._-]+$/;

export const isLayoutImage = (value: unknown): value is string =>
  typeof value === "string" && value.length <= MAX_IMAGE_LENGTH && (ASSET.test(value) || IMAGE_DATA.test(value));

const num = (value: unknown, fallback: number, min: number, max: number): number => {
  const n = typeof value === "number" && Number.isFinite(value) ? value : fallback;
  return Math.round(Math.min(max, Math.max(min, n)) * 1000) / 1000;
};
const pick = <T extends string>(value: unknown, options: readonly T[], fallback: T): T =>
  (options as readonly unknown[]).includes(value) ? (value as T) : fallback;
const str = (value: unknown, fallback: string, max: number): string => (typeof value === "string" ? value.slice(0, max) : fallback);
const color = (value: unknown, fallback: string): string => (typeof value === "string" && COLOR.test(value) ? value.toLowerCase() : fallback);
const sides = (value: unknown, fallback: Sides): Sides => {
  const list = Array.isArray(value) ? value : [];
  return [0, 1, 2, 3].map((i) => num(list[i], fallback[i]!, 0, 500)) as Sides;
};
const weight = (value: unknown, fallback: number): number => {
  const n = Math.round(num(value, fallback, 100, 900) / 100) * 100;
  return FONT_WEIGHTS.some((w) => w.value === n) ? n : fallback;
};

function normalizeType(raw: Record<string, unknown>, fallback: TypeStyle): TypeStyle {
  return {
    font: pick(raw.font, LAYOUT_FONTS, fallback.font),
    // Прежняя запись: «жирный» и «прописные» флажками.
    weight: raw.weight === undefined && raw.bold === true ? 700 : weight(raw.weight, fallback.weight),
    fontSize: num(raw.fontSize, fallback.fontSize, 4, 200),
    textCase: raw.textCase === undefined && raw.uppercase === true ? "upper" : pick(raw.textCase, ["none", "upper", "lower", "capitalize"] as const, fallback.textCase),
    align: pick(raw.align, ["left", "center", "right", "justify"] as const, fallback.align),
    tracking: num(raw.tracking, fallback.tracking, -0.2, 2),
    lineHeight: num(raw.lineHeight, fallback.lineHeight, 0.8, 4),
    color: color(raw.color, fallback.color),
  };
}

function normalizePart(raw: unknown, fallback: PartStyle): PartStyle {
  const r = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  return { ...normalizeType(r, fallback), show: typeof r.show === "boolean" ? r.show : fallback.show, margin: sides(r.margin, fallback.margin) };
}

function normalizeBlock(raw: unknown, fallback: BlockStyle): BlockStyle {
  const r = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  return { ...normalizeType(r, fallback), width: num(r.width, fallback.width, 10, 100), margin: sides(r.margin, fallback.margin) };
}

export function normalizeRotation(value: number): number {
  const turn = ((value % 360) + 360) % 360;
  return Math.round((turn > 180 ? turn - 360 : turn) * 10) / 10;
}

function normalizeElement(raw: unknown, index: number): LayoutElement | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (!(LAYOUT_KINDS as readonly unknown[]).includes(r.kind)) return null;
  const kind = r.kind as LayoutKind;
  const titles = r.sectionTitles && typeof r.sectionTitles === "object" ? (r.sectionTitles as Record<string, unknown>) : {};
  return keepOnSheet({
    ...normalizeType(r, BLANK),
    id: str(r.id, "", 64) || `e${index + 1}`,
    kind,
    name: str(r.name, "", 80).replace(/\s+/g, " ").trim() || KIND_LABELS[kind],
    x: num(r.x, 0, -MAX_COORD, MAX_COORD),
    y: num(r.y, 0, -MAX_COORD, MAX_COORD),
    w: num(r.w, 100, MIN_ELEMENT_SIZE, MAX_COORD),
    h: num(r.h, 40, kind === "shape" ? 1 : MIN_ELEMENT_SIZE, MAX_COORD),
    rotation: normalizeRotation(num(r.rotation, 0, -36000, 36000)),
    opacity: num(r.opacity, 1, 0, 1),
    pages: kind === "body" ? "all" : pick(r.pages, ["first", "last", "all"] as const, "first"),
    locked: r.locked === true,
    hidden: r.hidden === true,
    overflow: r.overflow === true,
    text: str(r.text, "", 2000),
    valign: pick(r.valign, ["top", "middle", "bottom", "between"] as const, "top"),
    wrap: pick(r.wrap, ["wrap", "balance", "pretty", "nowrap"] as const, "wrap"),
    margin: sides(r.margin, BLANK.margin),
    padding: sides(r.padding, BLANK.padding),
    bg: color(r.bg, ""),
    border: r.border === true,
    borderColor: color(r.borderColor, BLANK.borderColor),
    borderWidth: num(r.borderWidth, 1, 0.5, 40),
    direction: pick(r.direction, ["column", "row"] as const, "column"),
    gap: num(r.gap, 0, 0, 500),
    src: isLayoutImage(r.src) ? r.src : "",
    shape: pick(r.shape, ["rect", "ellipse"] as const, "rect"),
    fill: color(r.fill, BLANK.fill),
    heading: normalizeBlock(r.heading, DEFAULT_HEADING),
    content: normalizeBlock(r.content, DEFAULT_CONTENT),
    sectionTitles: Object.fromEntries(SECTION_KEYS.map((key) => [key, str(titles[key], "", 80)])) as Record<SectionKey, string>,
    signerName: normalizePart(r.signerName, DEFAULT_SIGNER_NAME),
    signerPosition: normalizePart(r.signerPosition, DEFAULT_SIGNER_POSITION),
    signerSignature: normalizePart(r.signerSignature, DEFAULT_SIGNER_SIGNATURE),
  });
}

// Приводит сохранённый шаблон к рабочему виду: отбрасывает мусор и повторы текста документа.
// Пустой лист — тоже шаблон: ни один элемент не обязателен.
export function normalizeLayout(raw: unknown): SheetLayout {
  let data: unknown = raw;
  if (typeof raw === "string") {
    try {
      data = JSON.parse(raw);
    } catch {
      data = null;
    }
  }
  const list = data && typeof data === "object" && Array.isArray((data as { elements?: unknown }).elements) ? (data as { elements: unknown[] }).elements : null;
  if (!list) return emptyLayout();

  const ids = new Set<string>();
  const unique = new Set<LayoutKind>();
  const elements: LayoutElement[] = [];
  list.slice(0, MAX_LAYOUT_ELEMENTS).forEach((item, index) => {
    const el = normalizeElement(item, index);
    if (!el) return;
    if (isUniqueKind(el.kind)) {
      if (unique.has(el.kind)) return;
      unique.add(el.kind);
    }
    while (ids.has(el.id)) el.id = `${el.id}-${index}`;
    ids.add(el.id);
    elements.push(el);
  });
  return { version: 1, elements };
}

export const serializeLayout = (layout: SheetLayout): string => JSON.stringify(layout);

// Элементы, которые рисуются на странице с номером index (с нуля) из total.
export function elementsOnPage(layout: SheetLayout, index: number, total: number): LayoutElement[] {
  return layout.elements.filter((el) => {
    if (el.hidden) return false;
    if (el.kind === "body" || el.pages === "all") return true;
    return el.pages === "first" ? index === 0 : index === total - 1;
  });
}

export type BodyPage = "single" | "first" | "middle" | "last";

// Изображения и фигуры — оформление (подложки, рамки): текст может идти поверх них.
// Остальные элементы (подписи, печать, надписи, отступы) текст не перекрывает.
const blocksBody = (kind: LayoutKind): boolean => kind !== "image" && kind !== "shape" && kind !== "body";

// Сколько места у текста документа съедают его собственные внешние и внутренние отступы.
export function bodyInset(body: LayoutElement): { x: number; y: number } {
  return { x: body.margin[1] + body.margin[3] + body.padding[1] + body.padding[3], y: body.margin[0] + body.margin[2] + body.padding[0] + body.padding[2] };
}

// Область текста документа на странице. Документ на одну страницу занимает область из шаблона.
// В многостраничном документе текст идёт до низа листа или до ближайшего элемента этой страницы под ним.
// На первой странице область начинается там же, где в шаблоне, на следующих — от верхнего поля
// или ниже элемента, который это поле занимает (например, отступа «на всех страницах»).
export function bodyArea(layout: SheetLayout, page: BodyPage): { y: number; h: number; capacity: number } {
  const body = layout.elements.find((el) => el.kind === "body" && !el.hidden);
  if (!body) return { y: 0, h: 0, capacity: 0 };
  const inner = bodyInset(body).y;
  if (page === "single") return { y: body.y, h: body.h, capacity: Math.max(0, body.h - inner) };

  const blocks = layout.elements
    .filter((el) => !el.hidden && blocksBody(el.kind) && (el.pages === "all" || (page === "first" && el.pages === "first") || (page === "last" && el.pages === "last")))
    .map((el) => rotatedBounds(el))
    .filter((bounds) => bounds.right > body.x && bounds.left < body.x + body.w)
    .sort((a, b) => a.top - b.top);

  let y = page === "first" ? body.y : SHEET_NEXT_TOP;
  if (page !== "first") for (const bounds of blocks) if (bounds.top <= y && bounds.bottom > y) y = bounds.bottom;
  let limit = SHEET_H - SHEET_BOTTOM;
  for (const bounds of blocks) if (bounds.top > y && bounds.top < limit) limit = bounds.top;
  const h = Math.max(0, limit - y);
  return { y, h, capacity: Math.max(0, h - inner) };
}

// Все пары «шрифт и насыщенность», которые нужны шаблону: их надо загрузить до разбивки текста на страницы.
export function layoutFonts(layout: SheetLayout): string[] {
  const specs = new Set<string>();
  const add = (style: TypeStyle) => specs.add(`${style.weight} 16px ${FONT_STACKS[style.font]}`);
  for (const el of layout.elements) {
    if (el.hidden) continue;
    if (el.kind === "body") {
      add(el.heading);
      add(el.content);
    } else if (el.kind === "signers") {
      for (const part of [el.signerName, el.signerPosition, el.signerSignature]) if (part.show) add(part);
    } else if (isStyledKind(el.kind)) add(el);
  }
  return [...specs];
}

// Часть блока подписей в виде CSS: оформление текста и отступы вокруг.
export function partCss(part: PartStyle): CssRecord {
  const [top, right, bottom, left] = part.margin;
  return { ...typeCss(part), padding: `${top}px ${right}px ${bottom}px ${left}px` };
}

export type CssRecord = Record<string, string | number>;

const CASES: Record<LayoutCase, string> = { none: "none", upper: "uppercase", lower: "lowercase", capitalize: "capitalize" };

// Оформление текста в виде CSS: одно и то же в редакторе и на итоговом листе.
export function typeCss(style: TypeStyle): CssRecord {
  return {
    fontFamily: FONT_STACKS[style.font],
    fontWeight: style.weight,
    fontSize: style.fontSize,
    textTransform: CASES[style.textCase],
    textAlign: style.align,
    letterSpacing: style.tracking ? `${style.tracking}em` : "normal",
    lineHeight: style.lineHeight,
    color: style.color,
  };
}

// Блок внутри текста документа: внешние отступы и ширина (обёртка), оформление текста (содержимое).
export function blockCss(style: BlockStyle, gap = 0): { wrap: CssRecord; inner: CssRecord } {
  const [top, right, bottom, left] = style.margin;
  return {
    wrap: { display: "flow-root", padding: `${top}px ${right}px ${bottom + gap}px ${left}px` },
    inner: { ...typeCss(style), width: `${style.width}%`, marginLeft: style.align === "center" || style.align === "right" ? "auto" : 0, marginRight: style.align === "center" ? "auto" : 0 },
  };
}

export type LayoutBoxStyle = { position: "absolute"; left: number; top: number; width: number; height: number; transform?: string; opacity?: number };

export function layoutBoxStyle(el: Box & { rotation: number; opacity?: number }): LayoutBoxStyle {
  return {
    position: "absolute",
    left: el.x,
    top: el.y,
    width: el.w,
    height: el.h,
    ...(el.rotation ? { transform: `rotate(${el.rotation}deg)` } : {}),
    ...(el.opacity !== undefined && el.opacity < 1 ? { opacity: el.opacity } : {}),
  };
}
