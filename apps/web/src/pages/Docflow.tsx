import { usePageTitle } from "../api/url-state";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { docflowNoteError } from "@court/core/docflow";
import {
  Background,
  BackgroundVariant,
  BaseEdge,
  ConnectionMode,
  EdgeLabelRenderer,
  Handle,
  Position,
  ReactFlow,
  ReactFlowProvider,
  getBezierPath,
  useEdgesState,
  useNodesState,
  useReactFlow,
  type Connection,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { api, useDocflow, useInvalidate, type DocflowNode, type NoteAlign } from "../api/hooks";
import { useToast } from "../components/Toast";
import { ErrorState, LoadingState } from "../components/ui";
import { CopyTextButton } from "@court/ui";

const NODE_COLORS = ["#222221", "#2563eb", "#7c3aed", "#0f766e", "#b45309", "#be123c", "#8A8A88"];
const GROUP_W = 260;
const GROUP_H = 60;
// Ширина заметки: первая — стандартная.
const NOTE_WIDTHS = [GROUP_W, 360, 480, 640];
const DOC_W = 280;
const DOC_H = 112;
const GAP_X = 36;
const GAP_Y = 32;
const LEVEL_GAP = 110;
const LIVE_SAVE_MS = 250;
const LOCAL_HOLD_MS = 4_000;

type NodeData = {
  item: DocflowNode;
  editing: boolean;
  onColor: (id: string, color: string) => void;
  onDelete: (item: DocflowNode) => void;
  onTitle: (id: string, title: string) => void;
  onLayout: (id: string, patch: NoteLayout) => void;
};
type NoteLayout = { width?: number; textAlign?: NoteAlign; copyEnabled?: boolean };
type EdgeData = { editing: boolean; onRemove: (id: string) => void };

type Link = { sourceId: string; targetId: string };
const widthOf = (item: DocflowNode) => (item.kind === "GROUP" ? (item.width ?? GROUP_W) : DOC_W);

// Выравнивание текста заметки.
const ALIGNS: { value: NoteAlign; label: string; d: string; text: string; field: string }[] = [
  { value: "left", label: "По левому краю", d: "M21 6H3M15 12H3M17 18H3", text: "text-left", field: "text-left!" },
  { value: "center", label: "По центру", d: "M21 6H3M17 12H7M19 18H5", text: "text-center", field: "text-center!" },
  { value: "right", label: "По правому краю", d: "M21 6H3M21 12H9M21 18H7", text: "text-right", field: "text-right!" },
  { value: "justify", label: "По ширине", d: "M3 6h18M3 12h18M3 18h18", text: "text-justify", field: "text-justify!" },
];
const alignOf = (item: DocflowNode) => ALIGNS.find((a) => a.value === (item.textAlign ?? "center"))!;
const heightOf = (item: DocflowNode) => (item.kind === "GROUP" ? GROUP_H : DOC_H);

// Авто-раскладка узлов.
function primaryParents(items: DocflowNode[], links: Link[]) {
  const ids = new Set(items.map((i) => i.id));
  const parent = new Map<string, string>();
  for (const l of links) if (ids.has(l.sourceId) && ids.has(l.targetId) && l.sourceId !== l.targetId && !parent.has(l.targetId)) parent.set(l.targetId, l.sourceId);
  for (const start of items) {
    const seen = new Set<string>();
    let cursor: string | undefined = start.id;
    while (cursor && parent.has(cursor)) {
      if (seen.has(cursor)) {
        parent.delete(cursor);
        break;
      }
      seen.add(cursor);
      cursor = parent.get(cursor);
    }
  }
  return parent;
}

function initialLayout(items: DocflowNode[], parent: Map<string, string>) {
  const children = new Map<string | null, DocflowNode[]>();
  for (const item of items) {
    const key = parent.get(item.id) ?? null;
    children.set(key, [...(children.get(key) || []), item]);
  }
  children.forEach((list) => list.sort((a, b) => a.sortOrder - b.sortOrder || a.title.localeCompare(b.title, "ru")));
  const kids = (id: string | null) => children.get(id) || [];
  const cache = new Map<string, { w: number; childW: number }>();
  const grid = (count: number) => {
    const cols = count <= 3 ? count : count <= 6 ? 2 : 3;
    return { cols, w: cols ? cols * DOC_W + (cols - 1) * GAP_X : 0 };
  };
  const size = (item: DocflowNode): { w: number; childW: number } => {
    const hit = cache.get(item.id);
    if (hit) return hit;
    const list = kids(item.id);
    const leaves = list.filter((k) => !kids(k.id).length);
    const blocks = [...list.filter((k) => kids(k.id).length).map((k) => size(k).w), ...(leaves.length ? [grid(leaves.length).w] : [])];
    const childW = blocks.reduce((a, b) => a + b, 0) + Math.max(0, blocks.length - 1) * GAP_X * 2;
    const result = { w: Math.max(widthOf(item), childW), childW };
    cache.set(item.id, result);
    return result;
  };
  const pos = new Map<string, { x: number; y: number }>();
  const place = (item: DocflowNode, left: number, top: number) => {
    const s = size(item);
    pos.set(item.id, { x: left + (s.w - widthOf(item)) / 2, y: top });
    const list = kids(item.id);
    if (!list.length) return;
    const leaves = list.filter((k) => !kids(k.id).length);
    const branches = list.filter((k) => kids(k.id).length);
    const half = Math.ceil(branches.length / 2);
    let x = left + (s.w - s.childW) / 2;
    const y = top + heightOf(item) + LEVEL_GAP;
    for (const entry of [...branches.slice(0, half), ...(leaves.length ? ["leaves" as const] : []), ...branches.slice(half)]) {
      if (entry === "leaves") {
        const g = grid(leaves.length);
        leaves.forEach((leaf, i) => pos.set(leaf.id, { x: x + (i % g.cols) * (DOC_W + GAP_X), y: y + Math.floor(i / g.cols) * (DOC_H + GAP_Y) }));
        x += g.w + GAP_X * 2;
      } else {
        place(entry, x, y);
        x += size(entry).w + GAP_X * 2;
      }
    }
  };
  let x = 0;
  for (const root of kids(null)) {
    place(root, x, 0);
    x += size(root).w + GAP_X * 3;
  }
  return pos;
}

function layoutPositions(items: DocflowNode[], links: Link[]) {
  const parent = primaryParents(items, links);
  const auto = initialLayout(items, parent);
  const byId = new Map(items.map((n) => [n.id, n]));
  const resolved = new Map<string, { x: number; y: number }>();
  const resolve = (item: DocflowNode, depth = 0): { x: number; y: number } => {
    const hit = resolved.get(item.id);
    if (hit) return hit;
    let position = auto.get(item.id) || { x: 0, y: 0 };
    if (item.posX !== null && item.posY !== null) position = { x: item.posX, y: item.posY };
    else {
      const parentId = parent.get(item.id);
      if (parentId && byId.has(parentId) && depth < 200) {
        const parentPos = resolve(byId.get(parentId)!, depth + 1);
        const parentAuto = auto.get(parentId) || { x: 0, y: 0 };
        position = { x: parentPos.x + (position.x - parentAuto.x), y: parentPos.y + (position.y - parentAuto.y) };
      }
    }
    resolved.set(item.id, position);
    return position;
  };
  return new Map(items.map((item) => [item.id, resolve(item)]));
}

function TrashIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6M10 11v6M14 11v6" />
    </svg>
  );
}

const Icon = ({ d, size = 16 }: { d: string; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d={d} />
  </svg>
);

const ICONS = {
  document: "M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5",
  note: "M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z",
  hide: "M9.9 4.2A10 10 0 0 1 12 4c7 0 10 8 10 8a18 18 0 0 1-2.2 3.3M6.6 6.6A18 18 0 0 0 2 12s3 8 10 8a10 10 0 0 0 5.4-1.6M2 2l20 20M9.9 9.9a3 3 0 0 0 4.2 4.2",
  show: "M2 12s3-8 10-8 10 8 10 8-3 8-10 8-10-8-10-8zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
  fit: "M3 8V5a2 2 0 0 1 2-2h3M16 3h3a2 2 0 0 1 2 2v3M21 16v3a2 2 0 0 1-2 2h-3M8 21H5a2 2 0 0 1-2-2v-3M12 12h.01",
  zoomIn: "M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.3-4.3M11 8v6M8 11h6",
  zoomOut: "M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.3-4.3M8 11h6",
  view: "M21 4h-7M10 4H3M21 12h-9M8 12H3M21 20h-5M12 20H3M14 2v4M8 10v4M16 18v4",
};

function HoverActions({ item, onColor, onDelete, onLayout }: Pick<NodeData, "item" | "onColor" | "onDelete" | "onLayout">) {
  const [open, setOpen] = useState<"palette" | "view" | null>(null);
  const current = item.color || "#222221";
  const toggle = (what: "palette" | "view") => (e: { stopPropagation(): void }) => {
    e.stopPropagation();
    setOpen((v) => (v === what ? null : what));
  };
  const tool = "inline-flex items-center gap-[.4rem] h-6.5 py-0 px-2 rounded-sm caption whitespace-nowrap hover:bg-elevated hover:text-ink aria-expanded:bg-elevated aria-expanded:text-ink";
  return (
    <div
      className={`docflow-actions absolute right-[-1px] bottom-full z-[5] pb-1.5 flex-col items-end gap-1.5 nodrag nopan ${open ? "flex" : "hidden group-[&:hover]/node:flex"}`}
      onMouseLeave={() => setOpen(null)}
    >
      {open === "view" && (
        // Вид заметки.
        <div className="grid w-64 gap-3 p-3 border border-rule-strong rounded-lg bg-panel text-left shadow-[0_8px_24px_rgba(0,0,0,.35)]" onClick={(e) => e.stopPropagation()}>
          <div className="grid gap-1.5">
            <span className="caption">Ширина</span>
            <div className="segmented flex w-full" role="group" aria-label="Ширина">
              {NOTE_WIDTHS.map((width, index) => (
                <button
                  key={width}
                  type="button"
                  className="segmented-option flex-1 tabular-nums"
                  aria-pressed={widthOf(item) === width}
                  aria-label={`Ширина ${index + 1}`}
                  onClick={() => onLayout(item.id, { width })}
                >
                  {index + 1}
                </button>
              ))}
            </div>
          </div>
          <div className="grid gap-1.5">
            <span className="caption">Выравнивание</span>
            <div className="segmented flex w-full" role="group" aria-label="Выравнивание">
              {ALIGNS.map((align) => (
                <button
                  key={align.value}
                  type="button"
                  className="segmented-option inline-flex flex-1 justify-center"
                  aria-pressed={alignOf(item).value === align.value}
                  aria-label={align.label}
                  title={align.label}
                  onClick={() => onLayout(item.id, { textAlign: align.value })}
                >
                  <Icon d={align.d} size={15} />
                </button>
              ))}
            </div>
          </div>
          <label className="check-row cursor-pointer text-sm">
            <input type="checkbox" checked={item.copyEnabled} onChange={(e) => onLayout(item.id, { copyEnabled: e.target.checked })} />
            Разрешить копирование
          </label>
        </div>
      )}
      <div className="flex w-max items-center gap-1 p-[.2rem] border border-rule-strong rounded-md bg-panel" role="toolbar" aria-label="Действия с узлом">
        <button type="button" className={tool} aria-expanded={open === "palette"} onClick={toggle("palette")}>
          <span className="w-3 h-3 rounded-[999px] shadow-[inset_0_0_0_1px_var(--color-rule-strong)]" style={{ background: current }} aria-hidden />
          Цвет
        </button>
        {open === "palette" && (
          <span className="inline-flex items-center gap-[.3rem] py-0 px-1" role="group" aria-label="Цвет">
            {NODE_COLORS.map((color) => (
              <button
                key={color}
                type="button"
                title={`Цвет ${color}`}
                aria-label={`Цвет ${color}`}
                aria-pressed={current === color}
                className={`w-4.5 h-4.5 rounded-[999px]! [transition:transform_.1s] hover:[transform:scale(1.12)] ${current === color ? "shadow-[0_0_0_2px_var(--color-panel),0_0_0_3.5px_var(--color-ink)]" : "shadow-[inset_0_0_0_1px_var(--color-rule-strong)]"}`}
                style={{ background: color }}
                onClick={(e) => {
                  e.stopPropagation();
                  setOpen(null);
                  onColor(item.id, color);
                }}
              />
            ))}
          </span>
        )}
        {item.kind === "GROUP" && (
          <button type="button" className={tool} aria-expanded={open === "view"} onClick={toggle("view")}>
            <Icon d={ICONS.view} size={13} />
            Вид
          </button>
        )}
        <span className="w-px self-stretch my-[.2rem] mx-[.1rem] bg-rule" aria-hidden />
        <button
          type="button"
          className="inline-flex items-center gap-[.4rem] h-6.5 py-0 px-2 rounded-sm caption whitespace-nowrap hover:bg-danger-soft hover:text-danger"
          title="Удалить"
          aria-label="Удалить"
          onClick={(e) => {
            e.stopPropagation();
            onDelete(item);
          }}
        >
          <TrashIcon />
        </button>
      </div>
    </div>
  );
}

const CANVAS = String.raw`relative h-full overflow-hidden bg-canvas [&_.react-flow]:[--xy-background-color:var(--color-canvas)] [&_.react-flow]:[--xy-background-pattern-color:var(--color-rule)] [&_.react-flow]:[--xy-edge-stroke:var(--color-faint)] [&_.react-flow]:[--xy-edge-stroke-width:1.25] [&_.react-flow]:[--xy-connectionline-stroke:var(--color-ink)] [&_.react-flow]:[--xy-handle-background-color:var(--color-rule-strong)] [&_.react-flow]:[--xy-handle-border-color:var(--color-panel)] [&_.react-flow_svg]:max-w-none! [&_.react-flow\_\_edge.animated_.react-flow\_\_edge-path]:[stroke-dasharray:6_5]! motion-safe:[&_.react-flow\_\_edge.animated_.react-flow\_\_edge-path]:animate-[docflow-edge-flow_1.1s_linear_infinite]! [&_.react-flow\_\_handle]:w-2.5! [&_.react-flow\_\_handle]:h-2.5! [&_.react-flow\_\_handle]:min-w-0! [&_.react-flow\_\_handle]:min-h-0! [&_.react-flow\_\_attribution]:hidden!`;
const HANDLES_HIDDEN = String.raw`[&_.react-flow\_\_handle]:opacity-0! [&_.react-flow\_\_handle]:pointer-events-none!`;

const HANDLES = [Position.Top, Position.Right, Position.Bottom, Position.Left];
const handleId = (position: Position) => ({ [Position.Top]: "top", [Position.Right]: "right", [Position.Bottom]: "bottom", [Position.Left]: "left" })[position];

function NodeFrame({ data, children, className }: { data: NodeData; children: ReactNode; className: string }) {
  const color = data.item.color;
  return (
    <div
      className={`group/node relative border border-rule-strong rounded-lg py-[.7rem] px-4 flex flex-col items-center justify-center gap-[.15rem] text-center text-ink shadow-[0_1px_0_rgba(0,0,0,.25)] ${className}`}
      style={color ? { backgroundImage: `linear-gradient(${color}1c, ${color}1c)` } : undefined}
    >
      {data.editing && <HoverActions item={data.item} onColor={data.onColor} onDelete={data.onDelete} onLayout={data.onLayout} />}
      {children}
      {/* Только точки-начала: связь начинается там, откуда её тянут (режим Loose соединяет их между собой).
          Без обёртки: пустые элементы добавляли отступ под текстом. */}
      {HANDLES.map((position) => (
        <Handle key={position} type="source" position={position} id={handleId(position)} isConnectable={data.editing} />
      ))}
    </div>
  );
}

// Узел документа.
function DocumentNode({ data }: NodeProps) {
  const d = data as unknown as NodeData;
  return (
    <NodeFrame data={d} className="w-70 min-h-16 cursor-pointer bg-inset">
      <span className="inline-flex items-center gap-[.3rem] text-[.6875rem] text-muted">
        <Icon d={ICONS.document} size={11} />
        Документ
      </span>
      <span className={`font-semibold text-[.875rem] leading-[1.35] whitespace-pre-wrap [overflow-wrap:anywhere] ${d.item.template ? "" : "text-muted"}`}>{d.item.title}</span>
      {!d.item.template && <span className="text-[.75rem] text-warn">шаблон не выбран</span>}
    </NodeFrame>
  );
}

// Узел заметки.
function NoteNode({ data }: NodeProps) {
  const d = data as unknown as NodeData;
  const [draft, setDraft] = useState<string>();
  const title = draft ?? d.item.title;
  const align = alignOf(d.item);
  const error = docflowNoteError(title);
  return (
    <NodeFrame data={d} className="w-full min-h-14.5 bg-panel">
      {d.item.copyEnabled && <CopyTextButton text={title} className="absolute right-[-1.75rem] top-1 z-10" />}
      {d.editing ? (
        <textarea
          className={`w-full! min-h-0! max-h-none! resize-none! [field-sizing:content]! p-0! border-0! rounded-none! bg-transparent! text-inherit! font-semibold! text-[.875rem]! leading-[1.35]! ${align.field} focus:outline-none! focus:shadow-[0_1px_0_var(--color-rule-strong)]! nodrag`}
          value={title}
          rows={Math.max(1, title.split("\n").length)}
          aria-label="Текст заметки"
          aria-invalid={Boolean(error)}
          onChange={(e) => {
            setDraft(e.target.value);
            d.onTitle(d.item.id, e.target.value);
          }}
        />
      ) : (
        <span className={`block w-full whitespace-pre-wrap font-semibold text-[.875rem] leading-[1.35] [overflow-wrap:anywhere] ${align.text}`}>{title}</span>
      )}
      {error && (
        <span className="w-full text-left text-[.75rem] font-medium text-danger" role="alert">
          Заметка не сохранена. {error}.
        </span>
      )}
    </NodeFrame>
  );
}

// Связь с удалением.
function DeletableEdge({ id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, markerEnd, style, data }: EdgeProps) {
  const [path, labelX, labelY] = getBezierPath({ sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition });
  const d = data as unknown as EdgeData | undefined;
  return (
    <>
      <BaseEdge id={id} path={path} markerEnd={markerEnd} style={style} />
      {d?.editing && (
        <EdgeLabelRenderer>
          <button
            type="button"
            className="absolute [pointer-events:all] w-4.5 h-4.5 rounded-[999px]! grid place-items-center text-[13px] leading-none bg-elevated text-ink border border-rule-strong content-baseline hover:bg-hover nodrag nopan"
            style={{ transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)` }}
            aria-label="Удалить связь"
            onClick={(e) => {
              e.stopPropagation();
              d.onRemove(id);
            }}
          >
            ×
          </button>
        </EdgeLabelRenderer>
      )}
    </>
  );
}

const nodeTypes = { docflowDocument: DocumentNode, docflowNote: NoteNode };
const edgeTypes = { deletable: DeletableEdge };

function FlowBoard({ serverId }: { serverId: string }) {
  const snapshot = useDocflow(serverId);
  const invalidate = useInvalidate(serverId);
  const { notify } = useToast();
  const navigate = useNavigate();
  const { screenToFlowPosition, fitView, zoomIn, zoomOut } = useReactFlow();
  const canvasRef = useRef<HTMLDivElement>(null);
  const [nodes, setNodes, onNodesChange] = useNodesState<Node>([]);
  const [edges, setEdges] = useEdgesState<Edge>([]);
  const [editing, setEditing] = useState(true);
  const titleTimers = useRef(new Map<string, number>());
  const [draftLayout, setDraftLayout] = useState<Record<string, NoteLayout>>({});
  const recentMoves = useRef(new Map<string, { x: number; y: number; at: number }>());
  const pendingMoves = useRef(new Map<string, { x: number; y: number }>());
  const pinned = useRef(new Set<string>());
  const moveTimer = useRef<number | undefined>(undefined);

  const invalidateRef = useRef(invalidate);
  useLayoutEffect(() => {
    invalidateRef.current = invalidate;
  });

  const call = useCallback(
    async (fn: () => Promise<unknown>, message?: string) => {
      try {
        await fn();
        invalidateRef.current("docflow", "docflow-templates");
        if (message) notify(message);
        return true;
      } catch (err) {
        notify(err instanceof Error ? err.message : "Действие не выполнено", "error");
        return false;
      }
    },
    [notify],
  );

  const onColor = useCallback(
    (id: string, color: string) => void call(() => api.patch(`/api/servers/${serverId}/docflow/nodes/${id}`, { color })),
    [call, serverId],
  );
  const onDelete = useCallback(
    (item: DocflowNode) => void call(() => api.del(`/api/servers/${serverId}/docflow/nodes/${item.id}`), "Удалено"),
    [call, serverId],
  );
  const onTitle = useCallback(
    (id: string, title: string) => {
      window.clearTimeout(titleTimers.current.get(id));
      if (docflowNoteError(title)) {
        titleTimers.current.delete(id);
        return;
      }
      const timer = window.setTimeout(() => {
        titleTimers.current.delete(id);
        void call(() => api.patch(`/api/servers/${serverId}/docflow/nodes/${id}`, { title }));
      }, 500);
      titleTimers.current.set(id, timer);
    },
    [call, serverId],
  );
  const onLayout = useCallback(
    (id: string, patch: NoteLayout) => {
      // Кнопку показываем только после подтверждения API, чтобы не перекрывать обновления с сервера.
      if (patch.copyEnabled === undefined) setDraftLayout((prev) => ({ ...prev, [id]: { ...prev[id], ...patch } }));
      void call(() => api.patch(`/api/servers/${serverId}/docflow/nodes/${id}`, patch));
    },
    [call, serverId],
  );
  const onRemoveEdge = useCallback(
    (id: string) => void call(() => api.del(`/api/servers/${serverId}/docflow/edges/${id}`), "Связь удалена"),
    [call, serverId],
  );

  const flushMoves = useCallback(
    async (final: boolean) => {
      window.clearTimeout(moveTimer.current);
      moveTimer.current = undefined;
      const positions = [...pendingMoves.current.entries()].map(([id, p]) => ({ id, x: Math.round(p.x), y: Math.round(p.y) }));
      pendingMoves.current.clear();
      if (!positions.length) return;
      try {
        await api.put(`/api/servers/${serverId}/docflow/layout`, { positions });
        if (final) invalidateRef.current("docflow");
      } catch (err) {
        notify(err instanceof Error ? err.message : "Не удалось сохранить расположение", "error");
      }
    },
    [notify, serverId],
  );

  const rememberMoves = useCallback(
    (moved: Node[], final: boolean) => {
      const now = Date.now();
      for (const node of moved) {
        pendingMoves.current.set(node.id, { x: node.position.x, y: node.position.y });
        recentMoves.current.set(node.id, { x: node.position.x, y: node.position.y, at: now });
      }
      if (final) void flushMoves(true);
      else if (moveTimer.current === undefined) moveTimer.current = window.setTimeout(() => void flushMoves(false), LIVE_SAVE_MS);
    },
    [flushMoves],
  );

  const flushRef = useRef(flushMoves);
  useLayoutEffect(() => {
    flushRef.current = flushMoves;
  });
  useEffect(() => () => void flushRef.current(true), []);

  const items = useMemo(
    () => (snapshot.data?.nodes ?? []).map((n) => ({ ...n, ...draftLayout[n.id] })),
    [snapshot.data, draftLayout],
  );

  useEffect(() => {
    const places = layoutPositions(items, snapshot.data?.edges ?? []);

    const unplaced = snapshot.data
      ? items.filter((item) => (item.posX === null || item.posY === null) && !pinned.current.has(item.id) && places.has(item.id))
      : [];
    if (unplaced.length) {
      for (const item of unplaced) pinned.current.add(item.id);
      const positions = unplaced.map((item) => {
        const place = places.get(item.id)!;
        return { id: item.id, x: Math.round(place.x), y: Math.round(place.y) };
      });
      void api
        .put(`/api/servers/${serverId}/docflow/layout`, { positions })
        .then(() => invalidateRef.current("docflow"))
        .catch(() => {
          for (const item of unplaced) pinned.current.delete(item.id);
        });
    }
    const now = Date.now();
    setNodes((prev) => {
      const onCanvas = new Map(prev.map((n) => [n.id, n]));
      return items.map((item) => {
        const old = onCanvas.get(item.id);
        const recent = recentMoves.current.get(item.id);
        const held = recent && now - recent.at < LOCAL_HOLD_MS ? { x: recent.x, y: recent.y } : null;
        const position = old?.dragging ? old.position : (held ?? places.get(item.id)!);
        const note = item.kind === "GROUP";
        return {
          id: item.id,
          type: note ? "docflowNote" : "docflowDocument",
          position,
          // Без прежних размеров React Flow временно скрывает поле при обновлении данных.
          ...(note ? { width: widthOf(item), measured: old?.measured } : {}),
          ...(old?.dragging ? { dragging: true } : {}),
          data: { item, editing, onColor, onDelete, onTitle, onLayout } as unknown as Record<string, unknown>,
          draggable: editing,
          connectable: editing,
        };
      });
    });

    setEdges(
      (snapshot.data?.edges ?? []).map((e) => ({
        id: e.id,
        type: "deletable",
        source: e.sourceId,
        target: e.targetId,
        sourceHandle: e.sourceHandle || "bottom",
        targetHandle: e.targetHandle || "top",
        animated: true,
        data: { editing, onRemove: onRemoveEdge } as unknown as Record<string, unknown>,
      })),
    );
  }, [snapshot.data, items, editing, onColor, onDelete, onTitle, onLayout, onRemoveEdge, setNodes, setEdges, serverId]);

  const openDocument = (item: DocflowNode) => {
    if (!item.template) {
      notify("У документа не выбран шаблон", "error");
      return;
    }
    navigate(`/docflow/${item.template.seq}`);
  };

  async function add(kind: "GROUP" | "DOCUMENT") {
    const rect = canvasRef.current?.getBoundingClientRect();
    const center = rect ? screenToFlowPosition({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }) : { x: 0, y: 0 };
    const width = kind === "GROUP" ? GROUP_W : DOC_W;
    await call(
      () =>
        api.post(`/api/servers/${serverId}/docflow/nodes`, {
          kind,
          createTemplate: kind === "DOCUMENT",
          posX: Math.round(center.x - width / 2),
          posY: Math.round(center.y - 30),
        }),
      kind === "GROUP" ? "Заметка добавлена" : "Документ добавлен",
    );
  }

  if (snapshot.isLoading) return <LoadingState label="Загружаем документооборот" />;
  if (snapshot.error) return <ErrorState error={snapshot.error} onRetry={() => void snapshot.refetch()} />;

  return (
    <div className={`${CANVAS} ${editing ? "" : HANDLES_HIDDEN}`} ref={canvasRef}>
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodesChange={onNodesChange}
        onNodeDrag={(_event, _node, moved) => rememberMoves(moved, false)}
        onNodeDragStop={(_event, _node, moved) => rememberMoves(moved, true)}
        onNodeClick={(event, node) => {
          if (event.target instanceof Element && event.target.closest(".react-flow__handle, .docflow-actions")) return;
          const item = items.find((i) => i.id === node.id);
          if (item?.kind === "DOCUMENT") openDocument(item);
        }}
        onConnect={(connection: Connection) =>
          void call(() =>
            api.post(`/api/servers/${serverId}/docflow/edges`, {
              sourceId: connection.source,
              targetId: connection.target,
              sourceHandle: connection.sourceHandle ?? undefined,
              targetHandle: connection.targetHandle ?? undefined,
            }),
          )
        }
        onEdgeDoubleClick={(_event, edge) => editing && onRemoveEdge(edge.id)}
        connectionMode={ConnectionMode.Loose}
        nodesDraggable={editing}
        nodesConnectable={editing}
        colorMode="dark"
        elementsSelectable={false}
        deleteKeyCode={null}
        minZoom={0.1}
        maxZoom={1.6}
        proOptions={{ hideAttribution: false }}
        fitView
        fitViewOptions={{ padding: 0.25, maxZoom: 1 }}
      >
        <Background variant={BackgroundVariant.Dots} gap={18} size={1} />
      </ReactFlow>

      <div className="absolute grid bottom-4 z-10 flex items-center gap-1 p-[.3rem] border border-rule rounded-xl bg-[color-mix(in_srgb,var(--color-panel)_92%,transparent)] backdrop-blur-[6px] right-4 [&_button]:inline-flex [&_button]:items-center [&_button]:justify-center [&_button]:w-9 [&_button]:h-9 [&_button]:rounded-lg! [&_button]:text-ink [&_button:hover]:bg-elevated max-[900px]:bottom-[4.6rem]" role="toolbar">
        <button type="button" onClick={() => void fitView({ padding: 0.25, maxZoom: 1, duration: 200 })}>
          <Icon d={ICONS.fit} />
        </button>
        <button type="button" onClick={() => void zoomIn({ duration: 150 })}>
          <Icon d={ICONS.zoomIn} />
        </button>
        <button type="button" onClick={() => void zoomOut({ duration: 150 })}>
          <Icon d={ICONS.zoomOut} />
        </button>
      </div>

      <div className="absolute bottom-4 z-10 flex items-center gap-1 p-[.3rem] border border-rule rounded-xl bg-[color-mix(in_srgb,var(--color-panel)_92%,transparent)] backdrop-blur-[6px] left-1/2 [transform:translateX(-50%)] w-max max-w-[calc(100%_-_2rem)] flex-wrap justify-center" role="toolbar" aria-label="Документооборот">
        {editing && (
          <>
            <button type="button" className="btn btn-secondary h-9 gap-2 whitespace-nowrap border-transparent py-0 max-[640px]:px-[.7rem]" aria-label="Добавить документ" onClick={() => void add("DOCUMENT")}>
              <Icon d={ICONS.document} />
              <span className="max-[640px]:hidden">Добавить документ</span>
            </button>
            <button type="button" className="btn btn-secondary h-9 gap-2 whitespace-nowrap border-transparent py-0 max-[640px]:px-[.7rem]" aria-label="Добавить заметку" onClick={() => void add("GROUP")}>
              <Icon d={ICONS.note} />
              <span className="max-[640px]:hidden">Добавить заметку</span>
            </button>
          </>
        )}
        <button
          type="button"
          className="btn btn-ghost h-9 gap-2 whitespace-nowrap py-0 font-medium max-[640px]:px-[.7rem]"
          aria-label={editing ? "Скрыть редактор" : "Показать редактор"}
          onClick={() => setEditing((v) => !v)}
        >
          <Icon d={editing ? ICONS.hide : ICONS.show} />
          <span className="max-[640px]:hidden">{editing ? "Скрыть редактор" : "Показать редактор"}</span>
        </button>
      </div>
    </div>
  );
}

export default function Docflow({ serverId }: { serverId: string }) {
  usePageTitle("Документооборот");
  return (
    <ReactFlowProvider>
      <FlowBoard serverId={serverId} />
    </ReactFlowProvider>
  );
}
