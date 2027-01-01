import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";
import { Link, useNavigate, useParams } from "react-router-dom";
import { normalizeDocumentStyle } from "@court/core/document-styles";
import {
  SHEET_H,
  SHEET_W,
  STYLE_SEAL_IMAGE,
  TEXT_AREA,
  blockCss,
  keepOnSheet,
  layoutBoxStyle,
  newElement,
  normalizeLayout,
  serializeLayout,
  type LayoutElement,
  type LayoutKind,
  type SheetLayout,
} from "@court/core/sheet-layout";
import { SheetLayer, type SheetLayerData } from "@court/ui";
import { api, useSheetDesigns, type SheetDesign } from "../../api/hooks";
import { usePageTitle } from "../../api/url-state";
import { STYLE_GROUPS, makeId } from "../../components/doc/sheet";
import { useToast } from "../../components/Toast";
import { ConfirmDialog, EmptyState, ErrorState, LoadingState } from "../../components/ui";
import { HANDLES, angleTo, centerOf, fitView, moveElement, resizeElement, rotateElement, zoomAt, type Handle, type Point } from "./geometry";
import { ICONS, Icon } from "./icons";
import { LayersPanel, PALETTE_DRAG_TYPE } from "./LayersPanel";
import { ParamsPanel, readImage } from "./ParamsPanel";

type View = { zoom: number; x: number; y: number };
type DesignList = { stateName: string; items: SheetDesign[] };

const SAVE_DELAY = 600;
const SELECT = "var(--color-info)";
// Суды, на которые можно настроить шаблон.
const COURTS = STYLE_GROUPS.flatMap((group) => group.styles.map((style) => ({ value: style.id as string, label: group.styles.length > 1 ? `${group.title}, ${style.label.toLowerCase()}` : group.title })));
const TOOL = "inline-flex size-9 items-center justify-center rounded-lg! text-ink hover:bg-elevated";

const BackLink = () => (
  <Link to="/templates" className="btn btn-secondary btn-compact gap-1.5">
    <Icon d={ICONS.back} size={14} />
    Назад
  </Link>
);

// Образец текста документа в редакторе: показывает оформление заголовков секций и содержимого.
function BodySample({ body }: { body: LayoutElement }) {
  const heading = blockCss(body.heading, body.gap);
  const content = blockCss(body.content, body.gap);
  return (
    <div className="size-full overflow-hidden outline-1 outline-dashed outline-[#b9b9b5]">
      <div style={heading.wrap as CSSProperties}>
        <h2 style={heading.inner as CSSProperties}>{body.sectionTitles["установил"].trim() || "Установил"}</h2>
      </div>
      <div style={content.wrap as CSSProperties}>
        <div style={content.inner as CSSProperties}>
          Здесь будет текст документа. Он переносится по ширине этой области, а если не помещается на странице — продолжается на следующих.
        </div>
      </div>
    </div>
  );
}

export function TemplateDesignerPage({ serverId }: { serverId: string }) {
  const { designId } = useParams<{ designId: string }>();
  const designs = useSheetDesigns(serverId);
  usePageTitle("Шаблоны");

  if (designs.isLoading) return <LoadingState label="Открываем шаблон" />;
  if (designs.error) return <ErrorState error={designs.error} onRetry={() => void designs.refetch()} />;
  const design = designs.data?.items.find((d) => String(d.seq) === designId) ?? null;
  if (!design) {
    return (
      <div className="font-site flex h-full flex-col bg-canvas text-ink">
        <header className="border-b border-rule px-3 py-2">
          <BackLink />
        </header>
        <EmptyState title="Шаблон не найден" />
      </div>
    );
  }
  return <Designer key={design.id} serverId={serverId} design={design} stateName={designs.data?.stateName ?? ""} />;
}

function Designer({ serverId, design, stateName }: { serverId: string; design: SheetDesign; stateName: string }) {
  const [base, setBase] = useState(() => normalizeDocumentStyle(design.base));
  const client = useQueryClient();
  const navigate = useNavigate();
  const { notify } = useToast();

  const [layout, setLayout] = useState<SheetLayout>(() => normalizeLayout(design.layout));
  const layoutRef = useRef(layout);
  const [name, setName] = useState(design.name);
  const [renaming, setRenaming] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; id: string } | null>(null);
  const [removing, setRemoving] = useState(false);
  const [view, setView] = useState<View>({ zoom: 1, x: 0, y: 0 });
  const viewRef = useRef(view);
  const canvasRef = useRef<HTMLDivElement>(null);
  // Пока рабочую область не двигали, лист остаётся вписанным в неё при любом размере окна.
  const moved = useRef(false);
  useLayoutEffect(() => {
    viewRef.current = view;
  });

  // Сохранение: правки копятся и уходят одним запросом, расположение сериализуется только перед отправкой.
  const pending = useRef<{ name?: string; base?: string; layout?: boolean }>({});
  const timer = useRef<number | undefined>(undefined);
  const flush = async () => {
    window.clearTimeout(timer.current);
    timer.current = undefined;
    const patch = pending.current;
    pending.current = {};
    if (patch.name === undefined && patch.base === undefined && !patch.layout) return;
    try {
      const saved = await api.patch<SheetDesign>(`/api/servers/${serverId}/docflow/designs/${design.id}`, {
        ...(patch.name !== undefined ? { name: patch.name } : {}),
        ...(patch.base !== undefined ? { base: patch.base } : {}),
        ...(patch.layout ? { layout: serializeLayout(layoutRef.current) } : {}),
      });
      client.setQueryData<DesignList>(["sheet-designs", serverId], (list) => (list ? { ...list, items: list.items.map((item) => (item.id === saved.id ? saved : item)) } : list));
    } catch (err) {
      notify(err instanceof Error ? err.message : "Не удалось сохранить шаблон", "error");
    }
  };
  const flushRef = useRef(flush);
  useLayoutEffect(() => {
    flushRef.current = flush;
  });
  const queue = (patch: { name?: string; base?: string; layout?: boolean }) => {
    pending.current = { ...pending.current, ...patch };
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void flushRef.current(), SAVE_DELAY);
  };
  useEffect(() => () => void flushRef.current(), []);

  const apply = (next: SheetLayout) => {
    layoutRef.current = next;
    setLayout(next);
    queue({ layout: true });
  };
  const replace = (el: LayoutElement) => apply({ ...layoutRef.current, elements: layoutRef.current.elements.map((item) => (item.id === el.id ? el : item)) });
  const patchElement = (id: string, patch: Partial<LayoutElement>) => {
    const el = layoutRef.current.elements.find((item) => item.id === id);
    if (el) replace(keepOnSheet({ ...el, ...patch }));
  };
  const removeElement = (id: string) => {
    const el = layoutRef.current.elements.find((item) => item.id === id);
    if (!el) return;
    apply({ ...layoutRef.current, elements: layoutRef.current.elements.filter((item) => item.id !== id) });
    setSelected((current) => (current === id ? null : current));
  };
  const addElement = (kind: LayoutKind, at?: Point) => {
    const el = newElement(kind, makeId(), at?.x, at?.y);
    apply({ ...layoutRef.current, elements: [...layoutRef.current.elements, el] });
    setSelected(el.id);
  };
  // Порядок слоёв: в шаблоне первый элемент лежит ниже всех, в списке слоёв — наоборот.
  const reorder = (top: string[]) => {
    const byId = new Map(layoutRef.current.elements.map((el) => [el.id, el]));
    const elements = [...top].reverse().flatMap((id) => byId.get(id) ?? []);
    if (elements.length === layoutRef.current.elements.length) apply({ ...layoutRef.current, elements });
  };
  const restack = (id: string, front: boolean) => {
    const el = layoutRef.current.elements.find((item) => item.id === id);
    if (!el) return;
    const rest = layoutRef.current.elements.filter((item) => item.id !== id);
    apply({ ...layoutRef.current, elements: front ? [...rest, el] : [el, ...rest] });
  };

  const saveName = (raw: string) => {
    const next = raw.replace(/\s+/g, " ").trim().slice(0, 120);
    setRenaming(false);
    if (!next || next === name) return;
    setName(next);
    queue({ name: next });
  };

  const pickImage = (id: string, file: File) => {
    readImage(file).then(
      ({ src, ratio }) => {
        const el = layoutRef.current.elements.find((item) => item.id === id);
        if (el) replace({ ...el, src, h: Math.max(4, Math.round(el.w * ratio)) });
      },
      (err: unknown) => notify(err instanceof Error ? err.message : "Не удалось загрузить изображение", "error"),
    );
  };

  const deleteDesign = async () => {
    setRemoving(false);
    window.clearTimeout(timer.current);
    pending.current = {};
    try {
      await api.del(`/api/servers/${serverId}/docflow/designs/${design.id}`);
      client.setQueryData<DesignList>(["sheet-designs", serverId], (list) => (list ? { ...list, items: list.items.filter((item) => item.id !== design.id) } : list));
      notify("Шаблон удалён");
      navigate("/templates");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Не удалось удалить шаблон", "error");
    }
  };

  // Точка окна в координатах листа.
  const toSheet = (clientX: number, clientY: number): Point => {
    const rect = canvasRef.current?.getBoundingClientRect();
    const v = viewRef.current;
    return { x: (clientX - (rect?.left ?? 0) - v.x) / v.zoom, y: (clientY - (rect?.top ?? 0) - v.y) / v.zoom };
  };
  const track = (event: ReactPointerEvent, onMove: (ev: PointerEvent) => void) => {
    event.preventDefault();
    const stop = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", stop);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
  };

  const startMove = (event: ReactPointerEvent, el: LayoutElement) => {
    if (event.button !== 0) return;
    event.stopPropagation();
    setSelected(el.id);
    if (el.locked) return;
    const origin = toSheet(event.clientX, event.clientY);
    track(event, (ev) => {
      const point = toSheet(ev.clientX, ev.clientY);
      replace(moveElement(el, { x: point.x - origin.x, y: point.y - origin.y }));
    });
  };
  const startResize = (event: ReactPointerEvent, el: LayoutElement, handle: Handle) => {
    if (event.button !== 0) return;
    event.stopPropagation();
    const origin = toSheet(event.clientX, event.clientY);
    track(event, (ev) => {
      const point = toSheet(ev.clientX, ev.clientY);
      replace(resizeElement(el, handle, { x: point.x - origin.x, y: point.y - origin.y }, ev.shiftKey));
    });
  };
  const startRotate = (event: ReactPointerEvent, el: LayoutElement) => {
    if (event.button !== 0) return;
    event.stopPropagation();
    const center = centerOf(el);
    const from = angleTo(center, toSheet(event.clientX, event.clientY));
    track(event, (ev) => replace(rotateElement(el, from, angleTo(center, toSheet(ev.clientX, ev.clientY)), ev.shiftKey)));
  };
  const startPan = (event: ReactPointerEvent) => {
    if (event.button !== 0 && event.button !== 1) return;
    setSelected(null);
    const from = { x: event.clientX, y: event.clientY };
    const start = viewRef.current;
    track(event, (ev) => {
      moved.current = true;
      setView({ ...start, x: start.x + ev.clientX - from.x, y: start.y + ev.clientY - from.y });
    });
  };

  const fit = () => {
    const el = canvasRef.current;
    if (el) setView(fitView(el.clientWidth, el.clientHeight, SHEET_W, SHEET_H));
  };
  const zoomBy = (factor: number) => {
    const el = canvasRef.current;
    moved.current = true;
    if (el) setView((v) => zoomAt(v, factor, { x: el.clientWidth / 2, y: el.clientHeight / 2 }));
  };
  useLayoutEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    fit();
    const observer = new ResizeObserver(() => {
      if (!moved.current) fit();
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      moved.current = true;
      const rect = el.getBoundingClientRect();
      const at = { x: event.clientX - rect.left, y: event.clientY - rect.top };
      setView((v) => (event.ctrlKey || event.metaKey ? zoomAt(v, Math.exp(-event.deltaY * 0.0015), at) : { ...v, x: v.x - event.deltaX, y: v.y - event.deltaY }));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  // Клавиатура: удаление, сдвиг стрелками, снятие выделения.
  const keyRef = useRef<(event: KeyboardEvent) => void>(() => undefined);
  useLayoutEffect(() => {
    keyRef.current = (event) => {
      const target = event.target as HTMLElement | null;
      if (target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return;
      if (event.key === "Escape") {
        setSelected(null);
        setMenu(null);
        return;
      }
      const el = layoutRef.current.elements.find((item) => item.id === selected);
      if (!el || el.locked) return;
      if (event.key === "Delete" || event.key === "Backspace") {
        event.preventDefault();
        removeElement(el.id);
        return;
      }
      const step = event.shiftKey ? 10 : 1;
      const delta = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[event.key];
      if (!delta) return;
      event.preventDefault();
      replace(moveElement(el, { x: delta[0]!, y: delta[1]! }));
    };
  });
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => keyRef.current(event);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const menuRef = useRef<HTMLDivElement>(null);
  const menuOpen = menu !== null;
  useEffect(() => {
    if (!menuOpen) return;
    const close = (event: Event) => {
      if (event instanceof MouseEvent && menuRef.current?.contains(event.target as Node)) return;
      setMenu(null);
    };
    document.addEventListener("mousedown", close);
    window.addEventListener("resize", close);
    window.addEventListener("blur", close);
    return () => {
      document.removeEventListener("mousedown", close);
      window.removeEventListener("resize", close);
      window.removeEventListener("blur", close);
    };
  }, [menuOpen]);
  const openMenu = (event: ReactMouseEvent, id: string) => {
    event.preventDefault();
    event.stopPropagation();
    setSelected(id);
    setMenu({ x: event.clientX, y: event.clientY, id });
  };

  const data = useMemo<SheetLayerData>(() => {
    const asset = (src: string) => (src.startsWith("/assets/") ? `/api/servers/${serverId}/render/asset/${src.slice("/assets/".length)}` : src);
    return {
      title: "Название документа",
      documentCode: "DC-И-№XXX",
      date: new Intl.DateTimeFormat("ru-RU", { day: "2-digit", month: "long", year: "numeric" }).format(new Date()),
      stateName: stateName || "ШТАТ САН-АНДРЕАС",
      signers: [],
      sealSrc: asset(`/assets/${STYLE_SEAL_IMAGE[base]}`),
      asset,
      editing: true,
    };
  }, [serverId, stateName, base]);

  const current = layout.elements.find((el) => el.id === selected) ?? null;
  const menuTarget = menu ? layout.elements.find((el) => el.id === menu.id) : undefined;
  const handle = 9 / view.zoom;
  const line = 1.5 / view.zoom;

  return (
    <div className="font-site flex h-full flex-col bg-canvas text-ink">
      <header className="grid shrink-0 grid-cols-[1fr_auto_1fr] items-center gap-4 border-b border-rule px-3 py-2">
        <div>
          <BackLink />
        </div>
        {renaming ? (
          <input
            autoFocus
            className="field field-compact w-[min(22rem,50vw)] text-center font-semibold"
            aria-label="Название шаблона"
            defaultValue={name}
            maxLength={120}
            onFocus={(e) => e.currentTarget.select()}
            onBlur={(e) => saveName(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
              if (e.key === "Escape") setRenaming(false);
            }}
          />
        ) : (
          <button type="button" className="btn btn-secondary btn-compact max-w-[min(28rem,50vw)] gap-2" title="Нажмите, чтобы переименовать" onClick={() => setRenaming(true)}>
            <span className="text-muted">
              <Icon d={ICONS.document} size={14} />
            </span>
            <span className="truncate">{name}</span>
          </button>
        )}
        <div />
      </header>

      <div className="flex min-h-0 flex-1">
        <LayersPanel
          layout={layout}
          selected={selected}
          onSelect={setSelected}
          onReorder={reorder}
          onPatch={patchElement}
          onMenu={openMenu}
          onAdd={(kind) => addElement(kind)}
        />

        <div
          ref={canvasRef}
          className="relative min-w-0 flex-1 cursor-grab touch-none overflow-hidden bg-canvas bg-[radial-gradient(var(--color-rule)_1px,transparent_1px)] bg-size-[18px_18px] active:cursor-grabbing"
          aria-label="Рабочая область"
          onPointerDown={startPan}
          onDragOver={(e) => {
            if (e.dataTransfer.types.includes(PALETTE_DRAG_TYPE)) e.preventDefault();
          }}
          onDrop={(e) => {
            const kind = e.dataTransfer.getData(PALETTE_DRAG_TYPE) as LayoutKind;
            if (!kind) return;
            e.preventDefault();
            addElement(kind, toSheet(e.clientX, e.clientY));
          }}
        >
          <div className="absolute left-0 top-0 origin-top-left" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})` }}>
            {/* Лист: размер документа не меняется, элементы могут выходить за его край. */}
            <div
              className="relative bg-white font-site text-[14px] leading-normal text-[#14120f] lining-nums shadow-[0_0_0_1px_var(--color-rule-strong),0_18px_40px_rgba(0,0,0,.35)]"
              style={{ width: SHEET_W, height: SHEET_H }}
            >
              {/* Поля документа: текст остаётся внутри них, пока ему не разрешён выход. */}
              <div className="pointer-events-none absolute border border-dashed border-[#dcdcd8]" style={{ left: TEXT_AREA.left, top: TEXT_AREA.top, width: TEXT_AREA.w, height: TEXT_AREA.h }} aria-hidden />
              {layout.elements.map((el) =>
                el.hidden ? null : (
                  <div
                    key={el.id}
                    className="select-none [&_img]:pointer-events-none"
                    style={{ ...layoutBoxStyle(el), pointerEvents: el.locked ? "none" : "auto", cursor: "move" }}
                    onPointerDown={(e) => startMove(e, el)}
                    onContextMenu={(e) => openMenu(e, el.id)}
                  >
                    <SheetLayer element={el} data={el.kind === "body" ? { ...data, body: <BodySample body={el} /> } : data} />
                  </div>
                ),
              )}

              {current && (
                <div style={{ ...layoutBoxStyle(current), pointerEvents: "none" }}>
                  <div className="absolute inset-0" style={{ outline: `${line}px solid ${SELECT}` }} />
                  {!current.locked && (
                    <>
                      {HANDLES.map((h) => (
                        <span
                          key={`${h.hx}:${h.hy}`}
                          className="absolute bg-white"
                          style={{
                            left: `${(h.hx + 1) * 50}%`,
                            top: `${(h.hy + 1) * 50}%`,
                            width: handle,
                            height: handle,
                            marginLeft: -handle / 2,
                            marginTop: -handle / 2,
                            border: `${line}px solid ${SELECT}`,
                            borderRadius: 2 / view.zoom,
                            pointerEvents: "auto",
                            cursor: h.hx === 0 ? "ns-resize" : h.hy === 0 ? "ew-resize" : h.hx === h.hy ? "nwse-resize" : "nesw-resize",
                          }}
                          onPointerDown={(e) => startResize(e, current, h)}
                        />
                      ))}
                      <span className="absolute" style={{ left: "50%", top: -20 / view.zoom, width: line, height: 20 / view.zoom, marginLeft: -line / 2, background: SELECT }} />
                      <span
                        className="absolute cursor-grab bg-white active:cursor-grabbing"
                        title="Поворот. С клавишей Shift — шагами по 15°"
                        style={{
                          left: "50%",
                          top: -20 / view.zoom - handle,
                          width: handle * 1.2,
                          height: handle * 1.2,
                          marginLeft: (-handle * 1.2) / 2,
                          border: `${line}px solid ${SELECT}`,
                          borderRadius: "50%",
                          pointerEvents: "auto",
                        }}
                        onPointerDown={(e) => startRotate(e, current)}
                      />
                    </>
                  )}
                </div>
              )}
            </div>
          </div>

          <div
            className="absolute bottom-4 right-4 z-10 flex cursor-default items-center gap-1 rounded-xl border border-rule bg-[color-mix(in_srgb,var(--color-panel)_92%,transparent)] p-[.3rem] backdrop-blur-[6px]"
            role="toolbar"
            aria-label="Масштаб"
            onPointerDown={(e) => e.stopPropagation()}
          >
            <button type="button" className={TOOL} aria-label="Показать лист целиком" title="Показать лист целиком"
              onClick={() => {
                moved.current = false;
                fit();
              }}
            >
              <Icon d={ICONS.fit} size={16} />
            </button>
            <button type="button" className={TOOL} aria-label="Увеличить" title="Увеличить" onClick={() => zoomBy(1.2)}>
              <Icon d={ICONS.zoomIn} size={16} />
            </button>
            <button type="button" className={TOOL} aria-label="Уменьшить" title="Уменьшить" onClick={() => zoomBy(1 / 1.2)}>
              <Icon d={ICONS.zoomOut} size={16} />
            </button>
          </div>
        </div>

        <ParamsPanel
          key={current?.id ?? "none"}
          element={current}
          stack={!current || layout.elements[layout.elements.length - 1]?.id === current.id ? "front" : layout.elements[0]?.id === current.id ? "back" : "middle"}
          court={base}
          courts={COURTS}
          onCourt={(next) => {
            const court = normalizeDocumentStyle(next);
            setBase(court);
            queue({ base: court });
          }}
          onPatch={(patch) => current && patchElement(current.id, patch)}
          onRestack={(front) => current && restack(current.id, front)}
          onDelete={() => current && removeElement(current.id)}
          onImage={(file) => current && pickImage(current.id, file)}
          onDeleteDesign={() => setRemoving(true)}
        />
      </div>

      {menu &&
        menuTarget &&
        createPortal(
          <div ref={menuRef} role="menu" className="dropdown-menu sheet-menu font-site" style={{ left: menu.x, top: menu.y }}>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                restack(menu.id, true);
                setMenu(null);
              }}
            >
              На передний план
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                restack(menu.id, false);
                setMenu(null);
              }}
            >
              На задний план
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                removeElement(menu.id);
                setMenu(null);
              }}
            >
              Удалить
            </button>
          </div>,
          document.body,
        )}

      <ConfirmDialog
        open={removing}
        title="Удалить шаблон?"
        description={`Шаблон «${name}» будет удалён без возможности восстановления.`}
        confirmLabel="Удалить шаблон"
        onCancel={() => setRemoving(false)}
        onConfirm={() => void deleteDesign()}
      />
    </div>
  );
}
