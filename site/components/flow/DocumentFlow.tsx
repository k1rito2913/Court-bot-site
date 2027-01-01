"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { CopyTextButton } from "@court/ui";
import { ErrorState, Loading } from "@/components/ui/States";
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
  type Edge,
  type EdgeProps,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import { runAfterEffect } from "@/lib/ui/run-after-effect";

type TemplateRef = { id: string; seq: number; name: string; style: string; documentType: string; usable: boolean };
type Item = {
  id: string;
  kind: "GROUP" | "DOCUMENT";
  title: string;
  color: string | null;
  sortOrder: number;
  posX: number | null;
  posY: number | null;
  width: number | null;
  textAlign: string | null;
  copyEnabled: boolean;
  template: TemplateRef | null;
};
type Link_ = { id: string; sourceId: string; sourceHandle: string | null; targetId: string; targetHandle: string | null };
type FlowData = { access: { canEdit: boolean; manageUrl: string | null }; courtName: string; nodes: Item[]; edges: Link_[]; templates: { id: string; name: string; documentType: string }[] };

const GROUP_W = 260;
const GROUP_H = 60;
const DOC_W = 280;
const DOC_H = 112;
const GAP_X = 36;
const GAP_Y = 32;
const LEVEL_GAP = 110;
const widthOf = (item: Item) => (item.kind === "GROUP" ? (item.width ?? GROUP_W) : DOC_W);

// Выравнивание текста заметки, заданное в панели.
const ALIGN_CLASS: Record<string, string> = { left: "text-left", center: "text-center", right: "text-right", justify: "text-justify" };
const heightOf = (item: Item) => (item.kind === "GROUP" ? GROUP_H : DOC_H);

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
};

// Начальная раскладка.
function primaryParents(items: Item[], links: Link_[]) {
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

function initialLayout(items: Item[], parent: Map<string, string>) {
  const children = new Map<string | null, Item[]>();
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
  const size = (item: Item): { w: number; childW: number } => {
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
  const place = (item: Item, left: number, top: number) => {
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

const SIDES = [
  { id: "top", position: Position.Top },
  { id: "right", position: Position.Right },
  { id: "bottom", position: Position.Bottom },
  { id: "left", position: Position.Left },
] as const;

const HANDLE = [
  "in-[.flow-page]:h-[11px] in-[.flow-page]:w-[11px] in-[.flow-page]:rounded-[999px] in-[.flow-page]:border-2 in-[.flow-page]:border-(--flow-edge) in-[.flow-page]:bg-panel",
  "in-[.flow-page]:pointer-events-none in-[.flow-page]:opacity-0 in-[.flow-page]:[transition:border-color_.15s,background_.15s]",
  "[.flow-page_&.connectingto]:border-accent [.flow-page_&.connectingto]:bg-accent-soft [.flow-page_&.valid]:border-accent [.flow-page_&.valid]:bg-accent-soft",
].join(" ");
const EDGE = [
  "in-[.flow-page]:animate-[flow-dash_1.1s_linear_infinite] in-[.flow-page]:[stroke-dasharray:6_5] in-[.flow-page]:stroke-[1.4] in-[.flow-page]:stroke-(--flow-edge)",
  String.raw`[.flow-page_.react-flow\_\_edge.animated_&]:animate-[flow-dash_1.1s_linear_infinite] [.flow-page_.react-flow\_\_edge.animated_&]:[stroke-dasharray:6_5]`,
  String.raw`[.flow-page_.react-flow\_\_edge.selected_&]:stroke-(--flow-edge)`,
  String.raw`motion-reduce:in-[.flow-page]:animate-none motion-reduce:[.flow-page_.react-flow\_\_edge.animated_&]:animate-none`,
].join(" ");

function Handles() {
  return (
    <>
      {SIDES.map((side) => (
        // Только для привязки связей: по умолчанию React Flow считает точку активной и показывает курсор соединения.
        <Handle key={side.id} id={side.id} type="source" position={side.position} isConnectable={false} className={HANDLE} />
      ))}
    </>
  );
}

function GroupNode({ data }: NodeProps) {
  const d = data as { title: string; color: string | null; width: number | null; textAlign: string | null; copyEnabled: boolean };
  const color = d.color || "#8a8a88";
  return (
    <div
      className="relative grid min-h-[60px] animate-none cursor-grab place-items-center rounded-xl border border-rule bg-panel px-[1.1rem] py-3 text-center text-ink shadow-panel [transition:none] active:cursor-grabbing [.react-flow\_\_node.dragging_&]:cursor-grabbing [.react-flow\_\_pane.dragging_&]:cursor-grabbing"
      style={{ width: d.width ?? GROUP_W, backgroundImage: `linear-gradient(${color}14, ${color}14)` }}>
      <Handles />
      {d.copyEnabled && <CopyTextButton text={d.title} className="absolute right-[-1.75rem] top-1 z-10" />}
      <span className={`w-full min-w-0 text-[.95rem] font-bold leading-[1.3] whitespace-pre-wrap wrap-anywhere ${ALIGN_CLASS[d.textAlign ?? ""] ?? "text-center"}`}>{d.title}</span>
    </div>
  );
}

const FINE_POINTER = "(pointer: fine)";
const subscribeFinePointer = (onChange: () => void) => {
  const mq = window.matchMedia(FINE_POINTER);
  mq.addEventListener("change", onChange);
  return () => mq.removeEventListener("change", onChange);
};
const useFinePointer = () => useSyncExternalStore(subscribeFinePointer, () => window.matchMedia(FINE_POINTER).matches, () => false);

function DocumentNode({ data }: NodeProps) {
  const d = data as { title: string; color: string | null; template: TemplateRef | null; active: boolean; href: string | null };
  const lockPan = useFinePointer();
  const className = [
    "flex w-[280px] flex-col items-center justify-center gap-0.5 rounded-xl border bg-panel px-5 py-3 text-center text-ink wrap-anywhere",
    "[transition:background-color_.18s_ease] hover:bg-[color-mix(in_srgb,var(--color-accent)_7%,var(--color-panel))]",
    d.href ? "cursor-pointer focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-[3px] focus-visible:outline-accent" : "cursor-default",
    d.active ? "border-accent shadow-[0_0_0_3px_var(--color-accent-soft),var(--panel-shadow)]" : "border-rule shadow-panel",
    !d.template || !d.template.usable ? "opacity-[.72]" : "",
    lockPan ? "nopan" : "",
  ].join(" ");
  const style = d.color ? { backgroundImage: `linear-gradient(${d.color}10, ${d.color}10)` } : undefined;
  const content = (
    <>
      <Handles />
      <span className="flex items-center justify-center gap-1 text-[.75rem] leading-4 text-muted">
        <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5" /></svg>
        Документ
      </span>
      <span className="text-[1rem] font-medium leading-normal whitespace-pre-line">{d.title}</span>
    </>
  );
  return d.href ? (
    <Link href={d.href} className={className} style={style} draggable={false}>
      {content}
    </Link>
  ) : (
    <div className={className} style={style}>
      {content}
    </div>
  );
}

function LinkEdge({ id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, data }: EdgeProps) {
  const [path, labelX, labelY] = getBezierPath({ sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition, curvature: 0.35 });
  const d = data as { removable?: boolean; onRemove?: (edgeId: string) => void } | undefined;
  return (
    <>
      <BaseEdge id={id} path={path} className={EDGE} />
      {d?.removable && (
        <EdgeLabelRenderer>
          <div className="absolute [pointer-events:all] z-2 nodrag nopan" style={{ transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)` }}>
            <button
              type="button"
              className="grid place-items-center w-[18px] h-[18px] rounded-[999px] cursor-pointer bg-panel text-muted border border-rule [transition:background-color_.15s_ease,color_.15s_ease,border-color_.15s_ease] [&_svg]:w-2 [&_svg]:h-2 hover:bg-danger-soft hover:text-danger hover:border-[color-mix(in_srgb,var(--color-danger)_45%,var(--color-rule))] focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-accent focus-visible:outline-offset-2"
              title="Удалить связь"
              aria-label="Удалить связь"
              onClick={(event) => {
                event.stopPropagation();
                d.onRemove?.(id);
              }}
            >
              <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden><path d="M2 2l6 6M8 2L2 8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
            </button>
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
}

const nodeTypes = { flowTopic: GroupNode, flowDocument: DocumentNode };
const edgeTypes = { flowLink: LinkEdge };

function ZoomControls() {
  const { fitView, zoomIn, zoomOut } = useReactFlow();
  return (
      <div className="absolute grid bottom-4 z-10 flex items-center gap-1 p-[.3rem] border border-rule rounded-xl bg-[color-mix(in_srgb,var(--color-panel)_92%,transparent)] backdrop-blur-[6px] right-4 [&_button]:inline-flex [&_button]:items-center [&_button]:justify-center [&_button]:w-9 [&_button]:h-9 [&_button]:rounded-lg! [&_button]:text-ink [&_button]:cursor-default [&_button:hover]:bg-elevated [&_button:focus-visible]:outline-solid [&_button:focus-visible]:outline-2 [&_button:focus-visible]:outline-rule-strong [&_button:focus-visible]:outline-offset-1 [@media(width<900px)]:bottom-[4.6rem]" role="toolbar">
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
  );
}

function Flow() {
  const router = useRouter();
  const { fitView } = useReactFlow();
  const canvasRef = useRef<HTMLDivElement>(null);
  const [data, setData] = useState<FlowData | null>(null);
  const [error, setError] = useState("");
  const [nodes, setNodes, onNodesChange] = useNodesState<Node>([]);
  const [edges, setEdges] = useEdgesState<Edge>([]);
  const manageUrl = data?.access.manageUrl ?? null;

  useEffect(() => {
    const block = (event: MouseEvent) => event.preventDefault();
    document.addEventListener("contextmenu", block);
    return () => document.removeEventListener("contextmenu", block);
  }, []);

  // Версия последней полученной схемы: сервер отвечает 304, если ничего не менялось.
  const etagRef = useRef<string | null>(null);
  const load = useCallback(async () => {
    const r = await fetch("/api/flow", { cache: "no-store", headers: etagRef.current ? { "If-None-Match": etagRef.current } : undefined });
    if (r.status === 304) return;
    const d = (await r.json().catch(() => ({}))) as FlowData & { error?: string };
    if (!r.ok) return setError(d.error || "Не удалось загрузить структуру");
    etagRef.current = r.headers.get("ETag");
    setData(d);
  }, []);

  // Опрос только пока вкладку видно; при возврате — сразу обновить.
  useEffect(() => {
    const cancelFirst = runAfterEffect(load);
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, 5_000);
    const onVisible = () => {
      if (document.visibilityState === "visible") void load();
    };
    window.addEventListener("focus", onVisible);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelFirst();
      window.clearInterval(timer);
      window.removeEventListener("focus", onVisible);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [load]);

  useEffect(() => {
    if (!data) return;
    const parent = primaryParents(data.nodes, data.edges);
    const auto = initialLayout(data.nodes, parent);
    const byId = new Map(data.nodes.map((n) => [n.id, n]));
    const resolved = new Map<string, { x: number; y: number }>();
    const resolve = (item: Item, depth = 0): { x: number; y: number } => {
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
    setNodes((prev) => {
      const onCanvas = new Map(prev.map((n) => [n.id, n]));
      return data.nodes.map((item) => {
        const next = {
          id: item.id,
          type: item.kind === "GROUP" ? "flowTopic" : "flowDocument",
          data: {
            title: item.title,
            color: item.color,
            width: item.width,
            textAlign: item.textAlign,
            copyEnabled: item.copyEnabled ?? false,
            template: item.template,
            active: false,
            href: item.kind === "DOCUMENT" && item.template?.usable ? `/docflow/template/${item.template.seq}` : null,
          },
          draggable: false,
          connectable: false,
          selectable: false,
        };
        // Положение всегда из базы: перенос в панели виден на сайте при следующем опросе.
        const old = onCanvas.get(item.id);
        return { ...old, ...next, position: resolve(item) };
      });
    });
  }, [data, setNodes]);

  useEffect(() => {
    if (!data) return;
    setEdges(
      data.edges.map((l) => ({
        id: l.id,
        source: l.sourceId,
        sourceHandle: l.sourceHandle || "bottom",
        target: l.targetId,
        targetHandle: l.targetHandle || "top",
        type: "flowLink",
        animated: true,
        selectable: false,
        focusable: false,
        interactionWidth: 0,
        data: { removable: false, onRemove: () => undefined },
      })),
    );
  }, [data, setEdges]);

  const loaded = Boolean(data);
  useEffect(() => {
    if (loaded) requestAnimationFrame(() => fitView({ padding: 0.15 }));
  }, [loaded, fitView]);

  function onNodeClick(event: React.MouseEvent, node: Node) {
    if (event.target instanceof Element && event.target.closest("a")) return;
    const item = data?.nodes.find((n) => n.id === node.id);
    if (item?.kind === "DOCUMENT" && item.template?.usable) router.push(`/docflow/template/${item.template.seq}`);
  }

  return (
    <div
      className="flow-page relative h-[calc(100vh-56px)] overflow-hidden supports-[height:100dvh]:h-[calc(100dvh-56px)] bg-canvas [--flow-dots:var(--color-rule)] [--flow-edge:var(--color-muted)] [&_.react-flow]:bg-transparent [&_.react-flow\_\_attribution]:hidden [&_.react-flow\_\_connectionline_path]:animate-[flow-dash_1.1s_linear_infinite] [&_.react-flow\_\_connectionline_path]:[stroke-dasharray:6_5] [&_.react-flow\_\_connectionline_path]:stroke-[1.5] [&_.react-flow\_\_connectionline_path]:stroke-accent [&_.react-flow\_\_edge]:pointer-events-none [&_.react-flow\_\_edge_path]:pointer-events-none"
      ref={canvasRef}
    >
      {manageUrl && (
        <div className="absolute z-10 top-4 left-4">
          <a className="btn btn-secondary" href={manageUrl}>
            К управлению
          </a>
        </div>
      )}

      {error && (
        <button type="button" className="absolute z-12 bottom-5 left-1/2 -translate-x-1/2 border border-danger bg-danger-soft text-danger rounded-[10px] py-2 px-[.9rem] text-[.85rem] font-semibold" onClick={() => setError("")}>
          {error}
        </button>
      )}

      {data ? (
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          onNodesChange={onNodesChange}
          onNodeClick={onNodeClick}
          connectionMode={ConnectionMode.Loose}
          nodesDraggable={false}
          nodesConnectable={false}
          elementsSelectable={false}
          nodesFocusable={false}
          edgesFocusable={false}
          deleteKeyCode={null}
          minZoom={0.1}
          maxZoom={1.6}
          proOptions={{ hideAttribution: false }}
        >
          <Background variant={BackgroundVariant.Dots} gap={20} size={1.2} color="var(--flow-dots)" />
          <ZoomControls />
        </ReactFlow>
      ) : (
        <div className="grid h-full place-items-center">{error ? <ErrorState message={error} onRetry={load} /> : <Loading label="Загружаем документооборот…" />}</div>
      )}

    </div>
  );
}

export default function DocumentFlow() {
  return (
    <ReactFlowProvider>
      <Flow />
    </ReactFlowProvider>
  );
}
