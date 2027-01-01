import { useEffect, useLayoutEffect, useState, type HTMLAttributes, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { flushSync } from "react-dom";
import { groupOfItem, moveItem, pickGroup, pickIndex, reconcileGroups, sameOrder, stepItem, type SortBox, type SortGroup } from "./sortable-model";

export type { SortGroup } from "./sortable-model";
export type SortMove = { itemId: string; from: string; to: string; index: number };

// Единый механизм смены порядка во всём приложении: мышь, касание и клавиатура.
// Захваченный элемент летит за курсором, соседи плавно расступаются,
// на месте будущей вставки виден пунктирный слот.
export interface SortableOptions {
  groups: SortGroup[];
  onReorder: (groups: SortGroup[], move: SortMove) => void;
  // Группы, куда нельзя перетащить; порядок внутри них не меняется.
  lockedGroups?: string[];
  // Элемент взят или отпущен: на это время страница не должна обновлять данные.
  onActiveChange?: (active: boolean) => void;
}

type View = { activeId: string; groups: SortGroup[]; landing: boolean };
type Box = SortBox & { left: number };
type Layout = { items: Map<string, Box>; groups: Map<string, Box> };

type Session = {
  id: string;
  pointerId: number;
  origin: SortGroup[];
  groups: SortGroup[];
  x: number;
  y: number;
  grabX: number;
  grabY: number;
  clipOffset: number;
  overlayX: number;
  overlayY: number;
  overlay: HTMLElement;
  layout: Layout;
  frame: number;
  landing: "no" | "waiting" | "flying";
};

const START_DISTANCE = 4;
const SHIFT_MS = 200;
const LAND_MS = 220;
const EASING = "cubic-bezier(0.2, 0, 0, 1)";
const SCROLL_EDGE = 96;
const SCROLL_SPEED = 22;
const SHIFT_ID = "sortable-shift";

const motion = (ms: number): number => (window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : ms);

function copyFormState(from: HTMLElement, to: HTMLElement): void {
  const selector = "input, textarea, select";
  const copies = to.querySelectorAll<HTMLInputElement>(selector);
  from.querySelectorAll<HTMLInputElement>(selector).forEach((field, index) => {
    const copy = copies[index];
    if (!copy) return;
    copy.removeAttribute("name");
    copy.value = field.value;
    copy.checked = field.checked;
  });
  to.querySelectorAll("[id]").forEach((node) => node.removeAttribute("id"));
}

// Видимая часть элемента, если он шире своей прокручиваемой области (таблицы).
function visibleSpan(element: HTMLElement, rect: DOMRect): { left: number; width: number } {
  let left = rect.left;
  let right = rect.right;
  for (let node = element.parentElement; node && node !== document.body; node = node.parentElement) {
    const overflow = getComputedStyle(node).overflowX;
    if (overflow === "visible") continue;
    const box = node.getBoundingClientRect();
    left = Math.max(left, box.left);
    right = Math.min(right, box.right);
  }
  return { left, width: Math.max(0, right - left) };
}

// Летящая копия элемента.
function buildOverlay(element: HTMLElement, rect: DOMRect, span: { left: number; width: number }): HTMLElement {
  const overlay = document.createElement("div");
  overlay.className = "sort-overlay";
  overlay.setAttribute("aria-hidden", "true");
  overlay.style.width = `${span.width}px`;
  overlay.style.height = `${Math.min(rect.height, window.innerHeight * 0.7)}px`;

  const body = document.createElement("div");
  body.className = "sort-overlay-body";

  const inner = document.createElement("div");
  inner.style.width = `${rect.width}px`;
  inner.style.marginLeft = `${rect.left - span.left}px`;

  const copy = element.cloneNode(true) as HTMLElement;
  copyFormState(element, copy);
  copy.inert = true;

  if (element.tagName === "TR") {
    const source = element.closest("table");
    const table = document.createElement("table");
    table.className = source?.className ?? "";
    table.style.width = `${rect.width}px`;
    table.style.minWidth = "0";
    table.style.tableLayout = "fixed";
    [...element.children].forEach((cell, index) => {
      (copy.children[index] as HTMLElement).style.width = `${cell.getBoundingClientRect().width}px`;
    });
    const tbody = document.createElement("tbody");
    tbody.append(copy);
    table.append(tbody);
    inner.append(table);
  } else {
    copy.style.margin = "0";
    copy.style.width = "100%";
    inner.append(copy);
  }

  body.append(inner);
  overlay.append(body);
  return overlay;
}

class SortEngine {
  options: SortableOptions = { groups: [], onReorder: () => undefined };
  show: (view: View | null) => void = () => undefined;

  private items = new Map<string, HTMLElement>();
  private groupElements = new Map<string, HTMLElement>();
  private session: Session | null = null;
  private armed: { id: string; pointerId: number; x: number; y: number } | null = null;
  private first: Layout | null = null;
  private refocus: string | null = null;

  setItem(id: string, element: HTMLElement | null): void {
    if (element) this.items.set(id, element);
    else this.items.delete(id);
  }

  setGroup(id: string, element: HTMLElement | null): void {
    if (element) this.groupElements.set(id, element);
    else this.groupElements.delete(id);
  }

  connect(show: (view: View | null) => void): void {
    this.show = show;
  }

  sync(options: SortableOptions): void {
    this.options = options;
    this.applyShift();
    if (this.session?.landing === "waiting") this.land(this.session);
    if (this.refocus) {
      this.items.get(this.refocus)?.querySelector<HTMLElement>("[data-sort-handle]")?.focus({ preventScroll: true });
      this.refocus = null;
    }
  }

  pointerDown(event: ReactPointerEvent, id: string): void {
    if (event.button !== 0 || this.session || this.armed) return;
    event.preventDefault();
    this.armed = { id, pointerId: event.pointerId, x: event.clientX, y: event.clientY };
    window.addEventListener("pointermove", this.onPointerMove, { passive: false });
    window.addEventListener("pointerup", this.onPointerUp);
    window.addEventListener("pointercancel", this.onPointerCancel);
  }

  keyDown(event: ReactKeyboardEvent, id: string): void {
    if ((event.key !== "ArrowUp" && event.key !== "ArrowDown") || this.session) return;
    event.preventDefault();
    const from = groupOfItem(this.options.groups, id);
    const step = stepItem(this.options.groups, id, event.key === "ArrowUp" ? -1 : 1, this.options.lockedGroups);
    if (!from || !step) return;
    this.first = this.measure();
    this.refocus = id;
    this.options.onReorder(step.groups, { itemId: id, from: from.id, to: step.to, index: step.index });
  }

  destroy(): void {
    this.removeListeners();
    this.armed = null;
    if (!this.session) return;
    cancelAnimationFrame(this.session.frame);
    this.session.overlay.remove();
    this.session = null;
    document.documentElement.classList.remove("sorting");
  }

  private removeListeners(): void {
    window.removeEventListener("pointermove", this.onPointerMove);
    window.removeEventListener("pointerup", this.onPointerUp);
    window.removeEventListener("pointercancel", this.onPointerCancel);
    window.removeEventListener("keydown", this.onKeyDown, true);
    window.removeEventListener("blur", this.onBlur);
    document.removeEventListener("touchmove", this.blockTouch);
  }

  private onPointerMove = (event: PointerEvent): void => {
    const armed = this.armed;
    if (armed && event.pointerId === armed.pointerId) {
      event.preventDefault();
      if (Math.hypot(event.clientX - armed.x, event.clientY - armed.y) >= START_DISTANCE) this.begin(armed.id, armed.pointerId, armed.x, armed.y);
    }
    const session = this.session;
    if (session && event.pointerId === session.pointerId) {
      event.preventDefault();
      session.x = event.clientX;
      session.y = event.clientY;
    }
  };

  private onPointerUp = (event: PointerEvent): void => {
    if (this.armed?.pointerId === event.pointerId) {
      this.armed = null;
      this.removeListeners();
    }
    if (this.session?.pointerId === event.pointerId) this.finish(false);
  };

  private onPointerCancel = (event: PointerEvent): void => {
    if (this.armed?.pointerId === event.pointerId) {
      this.armed = null;
      this.removeListeners();
    }
    if (this.session?.pointerId === event.pointerId) this.finish(true);
  };

  private onKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    this.finish(true);
  };

  private onBlur = (): void => this.finish(true);
  private blockTouch = (event: TouchEvent): void => event.preventDefault();

  private measure(): Layout {
    const box = (element: HTMLElement): Box => {
      const rect = element.getBoundingClientRect();
      return { top: rect.top + window.scrollY, bottom: rect.bottom + window.scrollY, left: rect.left };
    };
    return {
      items: new Map([...this.items].map(([id, element]) => [id, box(element)])),
      groups: new Map([...this.groupElements].map(([id, element]) => [id, box(element)])),
    };
  }

  private begin(id: string, pointerId: number, startX: number, startY: number): void {
    this.armed = null;
    const element = this.items.get(id);
    if (!element) {
      this.removeListeners();
      return;
    }

    const rect = element.getBoundingClientRect();
    const span = visibleSpan(element, rect);
    const overlay = buildOverlay(element, rect, span);
    document.body.append(overlay);
    document.documentElement.classList.add("sorting");
    try {
      overlay.setPointerCapture(pointerId);
    } catch {
      // Указатель уже отпущен: завершение придёт через window.
    }

    const origin = this.options.groups;
    const session: Session = {
      id,
      pointerId,
      origin,
      groups: origin,
      x: startX,
      y: startY,
      grabX: startX - span.left,
      grabY: startY - rect.top,
      clipOffset: span.left - rect.left,
      overlayX: span.left,
      overlayY: rect.top,
      overlay,
      layout: this.measure(),
      frame: 0,
      landing: "no",
    };
    this.session = session;
    overlay.style.transform = `translate3d(${span.left}px, ${rect.top}px, 0)`;

    window.addEventListener("keydown", this.onKeyDown, true);
    window.addEventListener("blur", this.onBlur);
    document.addEventListener("touchmove", this.blockTouch, { passive: false });

    this.options.onActiveChange?.(true);
    flushSync(() => this.show({ activeId: id, groups: origin, landing: false }));
    session.frame = requestAnimationFrame(this.tick);
  }

  private tick = (): void => {
    const session = this.session;
    if (!session || session.landing !== "no") return;

    const fromTop = session.y - SCROLL_EDGE;
    const fromBottom = session.y - (window.innerHeight - SCROLL_EDGE);
    if (fromTop < 0) window.scrollBy(0, Math.max(-SCROLL_SPEED, (fromTop / SCROLL_EDGE) * SCROLL_SPEED));
    else if (fromBottom > 0) window.scrollBy(0, Math.min(SCROLL_SPEED, (fromBottom / SCROLL_EDGE) * SCROLL_SPEED));

    session.overlayX = session.x - session.grabX;
    session.overlayY = session.y - session.grabY;
    session.overlay.style.transform = `translate3d(${session.overlayX}px, ${session.overlayY}px, 0)`;

    this.retarget(session);
    session.frame = requestAnimationFrame(this.tick);
  };

  private retarget(session: Session): void {
    const locked = this.options.lockedGroups ?? [];
    const current = groupOfItem(session.groups, session.id);
    if (!current) return;

    const originGroup = groupOfItem(session.origin, session.id)?.id;
    const open = session.groups.filter((group) => !locked.includes(group.id) || group.id === originGroup);
    const pageY = session.y + window.scrollY;
    const groupId = open.length > 1 ? (pickGroup(open.map((group) => group.id), session.layout.groups, pageY) ?? current.id) : (open[0]?.id ?? current.id);
    const group = session.groups.find((item) => item.id === groupId);
    if (!group) return;

    const index = locked.includes(group.id)
      ? (session.origin.find((item) => item.id === group.id)?.items.indexOf(session.id) ?? 0)
      : pickIndex(group.items, session.id, session.layout.items, pageY - session.grabY);

    const next = moveItem(session.groups, session.id, group.id, index);
    if (sameOrder(next, session.groups)) return;

    this.first = this.measure();
    session.groups = next;
    flushSync(() => this.show({ activeId: session.id, groups: next, landing: false }));
  }

  // Соседи плавно переезжают с прежних мест на новые.
  private applyShift(): void {
    const first = this.first;
    if (!first) return;
    this.first = null;

    for (const element of [...this.items.values(), ...this.groupElements.values()]) {
      for (const animation of element.getAnimations()) if (animation.id === SHIFT_ID) animation.cancel();
    }
    const last = this.measure();
    if (this.session) this.session.layout = last;

    const duration = motion(SHIFT_MS);
    const shift = (element: HTMLElement, dx: number, dy: number): void => {
      if (!duration || (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5)) return;
      element.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }], { duration, easing: EASING, id: SHIFT_ID });
    };

    const groupShift = new Map<string, number>();
    for (const [id, element] of this.groupElements) {
      const from = first.groups.get(id);
      const to = last.groups.get(id);
      if (!from || !to) continue;
      groupShift.set(id, from.top - to.top);
      shift(element, 0, from.top - to.top);
    }

    const groups = this.session?.groups ?? this.options.groups;
    for (const [id, element] of this.items) {
      const from = first.items.get(id);
      const to = last.items.get(id);
      if (!from || !to) continue;
      const parent = groupOfItem(groups, id)?.id;
      shift(element, from.left - to.left, from.top - to.top - (parent ? (groupShift.get(parent) ?? 0) : 0));
    }
  }

  private finish(cancelled: boolean): void {
    const session = this.session;
    if (!session || session.landing !== "no") return;
    cancelAnimationFrame(session.frame);
    this.removeListeners();

    const final = cancelled ? session.origin : session.groups;
    const changed = !sameOrder(session.origin, final);
    if (cancelled && !sameOrder(session.groups, final)) this.first = this.measure();

    session.groups = final;
    session.landing = "waiting";
    this.show({ activeId: session.id, groups: final, landing: true });

    if (!cancelled && changed) {
      const from = groupOfItem(session.origin, session.id)?.id ?? "";
      const to = groupOfItem(final, session.id);
      this.options.onReorder(final, { itemId: session.id, from, to: to?.id ?? from, index: to?.items.indexOf(session.id) ?? 0 });
    }
  }

  // Копия садится точно на своё место.
  private land(session: Session): void {
    session.landing = "flying";
    session.layout = this.measure();
    const box = session.layout.items.get(session.id);
    const duration = motion(LAND_MS);
    if (!box || !duration) {
      this.cleanup(session);
      return;
    }

    session.overlay.classList.add("sort-overlay-landing");
    const animation = session.overlay.animate(
      [
        { transform: `translate3d(${session.overlayX}px, ${session.overlayY}px, 0)` },
        { transform: `translate3d(${box.left + session.clipOffset}px, ${box.top - window.scrollY}px, 0)` },
      ],
      { duration, easing: EASING, fill: "forwards" },
    );
    animation.onfinish = () => this.cleanup(session);
    animation.oncancel = () => this.cleanup(session);
  }

  private cleanup(session: Session): void {
    if (this.session !== session) return;
    this.session = null;
    flushSync(() => this.show(null));
    session.overlay.remove();
    document.documentElement.classList.remove("sorting");
    this.options.onActiveChange?.(false);
  }
}

export function useSortable(options: SortableOptions) {
  const [engine] = useState(() => new SortEngine());
  const [view, setView] = useState<View | null>(null);

  useLayoutEffect(() => engine.connect(setView), [engine]);
  useLayoutEffect(() => engine.sync(options));
  useEffect(() => () => engine.destroy(), [engine]);

  const groups = view ? (view.landing ? view.groups : reconcileGroups(view.groups, options.groups)) : options.groups;

  return {
    groups,
    activeId: view?.activeId ?? null,
    // На сам элемент списка.
    itemProps: (id: string) => ({
      ref: (element: HTMLElement | null) => engine.setItem(id, element),
      "data-sort-placeholder": view?.activeId === id ? "" : undefined,
    }),
    // На контейнер группы, когда групп несколько.
    groupProps: (id: string) => ({ ref: (element: HTMLElement | null) => engine.setGroup(id, element) }),
    // На ручку: <SortHandle {...sort.handleProps(id)} />.
    handleProps: (id: string): HTMLAttributes<HTMLSpanElement> => ({
      onPointerDown: (event) => engine.pointerDown(event, id),
      onKeyDown: (event) => engine.keyDown(event, id),
    }),
  };
}

// Ручка перетаскивания: только за неё можно взять элемент, поэтому страница спокойно прокручивается пальцем.
export function SortHandle({ label = "Перетащить", ...props }: HTMLAttributes<HTMLSpanElement> & { label?: string }) {
  return (
    <span {...props} data-sort-handle="" role="button" tabIndex={0} aria-label={label} title={label} className="drag-handle">
      ⠿
    </span>
  );
}
