import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { guardApi } from "@/lib/access";
import { normalizeDocumentStyle, stylesForRole } from "@/lib/document-styles";
import { panelUrl } from "@/lib/env";
import { prisma } from "@/lib/prisma";
import { apiRoute } from "@/lib/api";

// Отпечаток схемы: количество и время последнего изменения, без самих строк.
async function flowVersion(viewerKey: string): Promise<string> {
  const [nodes, edges, templates, settings] = await Promise.all([
    prisma.flowNode.aggregate({ _count: { _all: true }, _max: { updatedAt: true } }),
    prisma.flowEdge.aggregate({ _count: { _all: true }, _max: { createdAt: true } }),
    prisma.template.aggregate({ _count: { _all: true }, _max: { updatedAt: true } }),
    prisma.setting.findUnique({ where: { id: "main" }, select: { updatedAt: true } }),
  ]);
  const stamp = [
    viewerKey,
    nodes._count._all,
    nodes._max.updatedAt?.getTime(),
    edges._count._all,
    edges._max.createdAt?.getTime(),
    templates._count._all,
    templates._max.updatedAt?.getTime(),
    settings?.updatedAt.getTime(),
  ].join(":");
  return `W/"${createHash("sha1").update(stamp).digest("base64url")}"`;
}

// Схема документооборота.
async function handleGET(req: Request) {
  const g = await guardApi("judge");
  if (g.response) return g.response;
  const me = g.viewer;

  // Схема не менялась — отвечаем без данных.
  const etag = await flowVersion([me.serverId, me.legacyRole, me.canManageTemplates, panelUrl() ?? ""].join("|"));
  if (req.headers.get("if-none-match") === etag) return new Response(null, { status: 304, headers: { ETag: etag } });

  const [nodes, edges, templates, settings] = await Promise.all([
    prisma.flowNode.findMany({ orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }], include: { template: { select: { id: true, seq: true, name: true, style: true, documentType: true } } } }),
    prisma.flowEdge.findMany({ orderBy: { createdAt: "asc" }, select: { id: true, sourceId: true, sourceHandle: true, targetId: true, targetHandle: true } }),
    me.canManageTemplates ? prisma.template.findMany({ orderBy: [{ documentType: "asc" }, { name: "asc" }], select: { id: true, name: true, documentType: true } }) : Promise.resolve([]),
    prisma.setting.findUnique({ where: { id: "main" } }),
  ]);
  const allowed = new Set(stylesForRole(me.legacyRole));
  const visible = me.canManageTemplates ? nodes : nodes.filter((n) => n.kind === "GROUP" || n.template);
  const ids = new Set(visible.map((n) => n.id));
  const body = {
    access: { canEdit: false, manageUrl: me.canManageTemplates && panelUrl() ? `${panelUrl()}/s/${me.serverId}/docflow` : null },
    courtName: settings?.courtName || "Судебная власть",
    nodes: visible.map((n) => ({
      id: n.id,
      kind: n.kind,
      title: n.kind === "DOCUMENT" && n.template ? n.template.name : n.title,
      color: n.color,
      sortOrder: n.sortOrder,
      posX: n.posX,
      posY: n.posY,
      width: n.width,
      textAlign: n.textAlign,
      copyEnabled: n.copyEnabled,
      template: n.template ? { ...n.template, usable: allowed.has(normalizeDocumentStyle(n.template.style)) } : null,
    })),
    edges: edges.filter((e) => ids.has(e.sourceId) && ids.has(e.targetId)),
    templates,
  };
  return NextResponse.json(body, { headers: { ETag: etag } });
}

export const GET = apiRoute(handleGET);
