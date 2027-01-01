import type { PrismaClient } from "./generated/client";
import { docflowNodeCaption, docflowNoteError } from "@court/core";

// Документооборот.
export type NodeKind = "GROUP" | "DOCUMENT";

export const NOTE_ALIGNS = ["left", "center", "right", "justify"] as const;
export type NoteAlign = (typeof NOTE_ALIGNS)[number];
// Ширина заметки: первая — стандартная.
export const NOTE_WIDTHS = [260, 360, 480, 640] as const;

export type DocflowNode = {
  id: string;
  kind: NodeKind;
  title: string;
  color: string | null;
  sortOrder: number;
  posX: number | null;
  posY: number | null;
  width: number | null;
  textAlign: NoteAlign | null;
  copyEnabled: boolean;
  template: { id: string; seq: number; name: string; style: string; documentType: string } | null;
};

export type DocflowSnapshot = {
  nodes: DocflowNode[];
  edges: { id: string; sourceId: string; sourceHandle: string; targetId: string; targetHandle: string }[];
  templates: { id: string; name: string; documentType: string; style: string }[];
  updatedAt: string | null;
};

type Db = Pick<PrismaClient, "flowNode" | "flowEdge" | "template" | "$transaction">;

const SIDES = new Set(["top", "right", "bottom", "left"]);
const COLOR = /^#[0-9a-f]{6}$/i;

export function nodeTitle(node: { kind: string; title: string; template?: { name: string } | null }): string {
  return node.kind === "DOCUMENT" && node.template ? node.template.name : node.title;
}

export async function loadDocflow(db: Db): Promise<DocflowSnapshot> {
  const [nodes, edges, templates] = await Promise.all([
    db.flowNode.findMany({
      orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
      include: { template: { select: { id: true, seq: true, name: true, style: true, documentType: true, updatedAt: true } } },
    }),
    db.flowEdge.findMany({ orderBy: { createdAt: "asc" }, select: { id: true, sourceId: true, sourceHandle: true, targetId: true, targetHandle: true } }),
    db.template.findMany({ orderBy: [{ documentType: "asc" }, { name: "asc" }], select: { id: true, name: true, documentType: true, style: true } }),
  ]);
  const stamps = [
    ...nodes.map((n) => n.updatedAt.getTime()),
    ...nodes.map((n) => n.template?.updatedAt.getTime() ?? 0),
    ...edges.map(() => 0),
  ];
  return {
    nodes: nodes.map((n) => ({
      id: n.id,
      kind: n.kind as NodeKind,
      title: nodeTitle(n),
      color: n.color,
      sortOrder: n.sortOrder,
      posX: n.posX,
      posY: n.posY,
      width: n.width,
      textAlign: (NOTE_ALIGNS as readonly string[]).includes(n.textAlign ?? "") ? (n.textAlign as NoteAlign) : null,
      copyEnabled: n.copyEnabled,
      template: n.template ? { id: n.template.id, seq: n.template.seq, name: n.template.name, style: n.template.style, documentType: n.template.documentType } : null,
    })),
    edges: edges.map((e) => ({ ...e, sourceHandle: e.sourceHandle ?? "bottom", targetHandle: e.targetHandle ?? "top" })),
    templates,
    updatedAt: stamps.length ? new Date(Math.max(...stamps)).toISOString() : null,
  };
}

export type DocflowError = { error: string; status: number };
const fail = (error: string, status: number): DocflowError => ({ error, status });
export const isDocflowError = (value: unknown): value is DocflowError =>
  typeof value === "object" && value !== null && "error" in value && "status" in value;

export async function createNode(
  db: Db,
  input: { kind: NodeKind; title?: string; templateId?: string | null; createTemplate?: boolean; documentType?: string; posX?: number | null; posY?: number | null; authorId: string },
) {
  const kind: NodeKind = input.kind === "DOCUMENT" ? "DOCUMENT" : "GROUP";
  const title = kind === "GROUP" ? input.title ?? "Новая заметка" : input.title?.trim() || "Новый документ";
  if (kind === "GROUP") {
    const error = docflowNoteError(title);
    if (error) return fail(error, 400);
  } else if (title.length > 200) return fail("Название документа не должно превышать 200 символов", 400);
  let templateId = input.templateId || null;
  if (templateId && !(await db.template.findUnique({ where: { id: templateId }, select: { id: true } }))) return fail("Шаблон не найден", 404);
  if (kind === "DOCUMENT" && !templateId && input.createTemplate !== false) {
    const template = await db.template.create({
      data: {
        name: title.replace(/\s+/g, " "),
        documentType: (input.documentType || "Определение суда").slice(0, 80),
        style: "SUPREME",
        content: JSON.stringify({ title, documentCode: "", sections: [{ id: "s1", title: "", html: "Пример содержимого..." }] }),
        createdById: input.authorId,
        updatedById: input.authorId,
      },
      select: { id: true },
    });
    templateId = template.id;
  }
  return db.flowNode.create({
    data: {
      kind,
      title,
      templateId: kind === "DOCUMENT" ? templateId : null,
      sortOrder: await db.flowNode.count(),
      posX: input.posX ?? null,
      posY: input.posY ?? null,
    },
  });
}

export async function updateNode(
  db: Db,
  id: string,
  patch: { title?: string; color?: string | null; templateId?: string | null; posX?: number | null; posY?: number | null; width?: number | null; textAlign?: string | null; copyEnabled?: boolean },
) {
  const node = await db.flowNode.findUnique({ where: { id }, select: { id: true, kind: true, title: true } });
  if (!node) return fail("Узел не найден", 404);
  const data: Record<string, unknown> = {};
  if (patch.title !== undefined) {
    if (node.kind === "DOCUMENT") return fail("Название документа задаётся названием его шаблона", 400);
    const error = docflowNoteError(patch.title);
    if (error) return fail(error, 400);
    data.title = patch.title;
  }
  if (patch.color !== undefined) {
    if (patch.color !== null && !COLOR.test(String(patch.color))) return fail("Цвет задаётся в формате #RRGGBB", 400);
    data.color = patch.color ? String(patch.color).toLowerCase() : null;
  }
  if (patch.templateId !== undefined) {
    if (node.kind !== "DOCUMENT") return fail("Шаблон устанавливается только документу", 400);
    const templateId = patch.templateId ? String(patch.templateId) : null;
    if (templateId && !(await db.template.findUnique({ where: { id: templateId }, select: { id: true } }))) return fail("Шаблон не найден", 404);
    data.templateId = templateId;
  }
  if (patch.width !== undefined) {
    if (node.kind !== "GROUP") return fail("Ширина меняется только у заметки", 400);
    if (patch.width !== null && !(NOTE_WIDTHS as readonly number[]).includes(patch.width)) return fail("Неизвестная ширина", 400);
    data.width = patch.width === NOTE_WIDTHS[0] ? null : patch.width;
  }
  if (patch.textAlign !== undefined) {
    if (node.kind !== "GROUP") return fail("Выравнивание меняется только у заметки", 400);
    if (patch.textAlign !== null && !(NOTE_ALIGNS as readonly string[]).includes(patch.textAlign)) return fail("Неизвестное выравнивание", 400);
    data.textAlign = patch.textAlign;
  }
  if (patch.copyEnabled !== undefined) {
    if (node.kind !== "GROUP") return fail("Копирование доступно только у заметки", 400);
    data.copyEnabled = patch.copyEnabled;
  }
  for (const axis of ["posX", "posY"] as const) {
    if (patch[axis] === null) data[axis] = null;
    else if (patch[axis] !== undefined && Number.isFinite(Number(patch[axis]))) data[axis] = Number(patch[axis]);
  }
  const updated = await db.flowNode.update({ where: { id: node.id }, data });
  const onlyMoved = Object.keys(data).every((key) => key === "posX" || key === "posY");
  return { node: updated, onlyMoved };
}

export async function deleteNode(db: Db, id: string) {
  const node = await db.flowNode.findUnique({ where: { id }, select: { id: true, title: true, template: { select: { name: true } }, kind: true } });
  if (!node) return fail("Узел не найден", 404);
  await db.flowNode.delete({ where: { id: node.id } });
  return { title: nodeTitle(node) };
}

export async function saveLayout(db: Db, input: { reset?: boolean; positions?: { id?: unknown; x?: unknown; y?: unknown }[] }) {
  if (input.reset === true) {
    await db.flowNode.updateMany({ data: { posX: null, posY: null } });
    return { saved: 0 };
  }
  const positions = (input.positions ?? []).slice(0, 500).filter((p) => typeof p.id === "string" && Number.isFinite(Number(p.x)) && Number.isFinite(Number(p.y)));
  await db.$transaction(
    positions.map((p) => db.flowNode.updateMany({ where: { id: String(p.id) }, data: { posX: Math.round(Number(p.x)), posY: Math.round(Number(p.y)) } })),
  );
  return { saved: positions.length };
}

export async function createEdge(db: Db, input: { sourceId: string; targetId: string; sourceHandle?: string; targetHandle?: string }) {
  const sourceHandle = SIDES.has(String(input.sourceHandle)) ? String(input.sourceHandle) : "bottom";
  const targetHandle = SIDES.has(String(input.targetHandle)) ? String(input.targetHandle) : "top";
  if (!input.sourceId || !input.targetId) return fail("Укажите узлы связи", 400);
  if (input.sourceId === input.targetId && sourceHandle === targetHandle) return fail("Точку нельзя соединить саму с собой", 400);
  const found = await db.flowNode.findMany({ where: { id: { in: [input.sourceId, input.targetId] } }, select: { id: true, title: true, kind: true, template: { select: { name: true } } } });
  if (found.length !== new Set([input.sourceId, input.targetId]).size) return fail("Узел не найден", 404);
  const exists = await db.flowEdge.findFirst({ where: { sourceId: input.sourceId, sourceHandle, targetId: input.targetId, targetHandle }, select: { id: true } });
  if (exists) return fail("Такая связь уже есть", 409);
  const edge = await db.flowEdge.create({ data: { sourceId: input.sourceId, sourceHandle, targetId: input.targetId, targetHandle } });
  const name = (id: string) => docflowNodeCaption(nodeTitle(found.find((n) => n.id === id)!));
  return { edge, summary: `Связь «${name(input.sourceId)}» → «${name(input.targetId)}»` };
}

export async function deleteEdge(db: Db, id: string) {
  const edge = await db.flowEdge.findUnique({
    where: { id },
    include: { source: { select: { title: true, kind: true, template: { select: { name: true } } } }, target: { select: { title: true, kind: true, template: { select: { name: true } } } } },
  });
  if (!edge) return fail("Связь не найдена", 404);
  await db.flowEdge.delete({ where: { id: edge.id } });
  return { summary: `Удалена связь «${docflowNodeCaption(nodeTitle(edge.source))}» → «${docflowNodeCaption(nodeTitle(edge.target))}»` };
}

export type NodeSnapshot = {
  node: { id: string; parentId: string | null; kind: string; title: string; color: string | null; templateId: string | null; sortOrder: number; posX: number | null; posY: number | null; width?: number | null; textAlign?: string | null; copyEnabled?: boolean };
  edges: { id: string; sourceId: string; sourceHandle: string | null; targetId: string; targetHandle: string | null }[];
};
export type EdgeSnapshot = { edge: { id: string; sourceId: string; sourceHandle: string | null; targetId: string; targetHandle: string | null } };

const EDGE_FIELDS = { id: true, sourceId: true, sourceHandle: true, targetId: true, targetHandle: true } as const;

export async function snapshotNode(db: Db, id: string): Promise<NodeSnapshot | null> {
  const node = await db.flowNode.findUnique({
    where: { id },
    select: { id: true, parentId: true, kind: true, title: true, color: true, templateId: true, sortOrder: true, posX: true, posY: true, width: true, textAlign: true, copyEnabled: true },
  });
  if (!node) return null;
  const edges = await db.flowEdge.findMany({ where: { OR: [{ sourceId: id }, { targetId: id }] }, select: EDGE_FIELDS });
  return { node, edges };
}

export async function snapshotEdge(db: Db, id: string): Promise<EdgeSnapshot | null> {
  const edge = await db.flowEdge.findUnique({ where: { id }, select: EDGE_FIELDS });
  return edge ? { edge } : null;
}

const isNodeSnapshot = (value: unknown): value is NodeSnapshot =>
  Boolean(value && typeof value === "object" && (value as NodeSnapshot).node && typeof (value as NodeSnapshot).node.id === "string" && Array.isArray((value as NodeSnapshot).edges));
const isEdgeSnapshot = (value: unknown): value is EdgeSnapshot =>
  Boolean(value && typeof value === "object" && (value as EdgeSnapshot).edge && typeof (value as EdgeSnapshot).edge.sourceId === "string");

export async function nodeRestorable(db: Db, snapshot: unknown): Promise<{ ok: true } | { ok: false; reason: string }> {
  if (!isNodeSnapshot(snapshot)) return { ok: false, reason: "Удалено до того, как журнал начал сохранять копии" };
  const exists = await db.flowNode.findUnique({ where: { id: snapshot.node.id }, select: { id: true } });
  return exists ? { ok: false, reason: "Уже на месте" } : { ok: true };
}

// Возврат узла из копии.
export async function restoreNode(db: Db, snapshot: unknown) {
  if (!isNodeSnapshot(snapshot)) return fail("Копии удалённого нет — вернуть нельзя", 409);
  const { node, edges } = snapshot;
  if (await db.flowNode.findUnique({ where: { id: node.id }, select: { id: true } })) return fail("Узел уже на месте", 409);

  const templateId = node.templateId && (await db.template.findUnique({ where: { id: node.templateId }, select: { id: true } })) ? node.templateId : null;
  const parentId = node.parentId && (await db.flowNode.findUnique({ where: { id: node.parentId }, select: { id: true } })) ? node.parentId : null;
  const created = await db.flowNode.create({
    data: {
      id: node.id,
      parentId,
      kind: node.kind,
      title: node.title,
      color: node.color,
      templateId,
      sortOrder: node.sortOrder,
      posX: node.posX,
      posY: node.posY,
      width: node.width ?? null,
      textAlign: node.textAlign ?? null,
      copyEnabled: node.copyEnabled ?? false,
    },
    select: { id: true, kind: true, title: true, template: { select: { name: true } } },
  });

  const ends = new Set(edges.flatMap((e) => [e.sourceId, e.targetId]));
  const present = new Set((await db.flowNode.findMany({ where: { id: { in: [...ends] } }, select: { id: true } })).map((n) => n.id));
  let restoredEdges = 0;
  for (const edge of edges) {
    if (!present.has(edge.sourceId) || !present.has(edge.targetId)) continue;
    const duplicate = await db.flowEdge.findFirst({
      where: { OR: [{ id: edge.id }, { sourceId: edge.sourceId, sourceHandle: edge.sourceHandle, targetId: edge.targetId, targetHandle: edge.targetHandle }] },
      select: { id: true },
    });
    if (duplicate) continue;
    await db.flowEdge.create({ data: edge });
    restoredEdges += 1;
  }
  return { id: created.id, title: nodeTitle(created), kind: created.kind, restoredEdges, skippedEdges: edges.length - restoredEdges, templateLost: Boolean(node.templateId) && !templateId };
}

export async function edgeRestorable(db: Db, snapshot: unknown): Promise<{ ok: true } | { ok: false; reason: string }> {
  if (!isEdgeSnapshot(snapshot)) return { ok: false, reason: "Удалено до того, как журнал начал сохранять копии" };
  const { edge } = snapshot;
  const found = await db.flowNode.findMany({ where: { id: { in: [edge.sourceId, edge.targetId] } }, select: { id: true } });
  if (found.length !== new Set([edge.sourceId, edge.targetId]).size) return { ok: false, reason: "Одного из узлов связи уже нет" };
  const exists = await db.flowEdge.findFirst({
    where: { sourceId: edge.sourceId, sourceHandle: edge.sourceHandle, targetId: edge.targetId, targetHandle: edge.targetHandle },
    select: { id: true },
  });
  return exists ? { ok: false, reason: "Такая связь уже есть" } : { ok: true };
}

export async function restoreEdge(db: Db, snapshot: unknown) {
  if (!isEdgeSnapshot(snapshot)) return fail("Копии удалённого нет — вернуть нельзя", 409);
  const { edge } = snapshot;
  return createEdge(db, { sourceId: edge.sourceId, targetId: edge.targetId, sourceHandle: edge.sourceHandle ?? undefined, targetHandle: edge.targetHandle ?? undefined });
}
