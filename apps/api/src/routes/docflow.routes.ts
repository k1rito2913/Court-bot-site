import type { FastifyInstance, FastifyRequest } from "fastify";
import { AppError } from "@court/shared";
import { MAX_LAYOUT_LENGTH, docflowNodeCaption, emptyLayout, normalizeDocumentStyle, normalizeLayout, serializeLayout, styleRef } from "@court/core";
import {
  createEdge,
  createNode,
  deleteEdge,
  deleteNode,
  isDocflowError,
  loadDocflow,
  NOTE_WIDTHS,
  saveLayout,
  snapshotEdge,
  snapshotNode,
  updateNode,
} from "@court/db";
import type { AppContext } from "../context";
import { audit, describeChanges } from "../audit";
import { SCOPES, type Guards } from "../middleware/rbac";
import { docflowEdgeBody, docflowLayoutBody, docflowNodeBody, docflowNodePatch, docflowTemplateBody, docflowTemplatePatch, idParams, sheetDesignBody, sheetDesignPatch } from "../schemas";

const ALIGN_LABELS: Record<string, string> = { left: "по левому краю", center: "по центру", right: "по правому краю", justify: "по ширине" };

// Документооборот.
export function registerDocflowRoutes(app: FastifyInstance, ctx: AppContext, guards: Guards): void {
  const manage = { preHandler: guards.requireServerAccess(SCOPES.docflowManage) };
  const unwrap = <T>(result: T | { error: string; status: number }): T => {
    if (isDocflowError(result)) throw new AppError(result.error, result.status === 404 ? "NOT_FOUND" : "BAD_REQUEST", result.status);
    return result;
  };

  app.get("/api/servers/:serverId/docflow", manage, async () => loadDocflow(ctx.prisma));

  app.post("/api/servers/:serverId/docflow/nodes", manage, async (request, reply) => {
    const body = docflowNodeBody.parse(request.body);
    const node = unwrap(await createNode(ctx.prisma, { ...body, authorId: request.currentUser!.userId }));
    await audit(ctx, request, {
      serverId: request.serverId!,
      action: "DOCFLOW_NODE_CREATED",
      entity: "docflow",
      entityId: node.id,
      summary: `${body.kind === "DOCUMENT" ? "Добавлен документ" : "Добавлена заметка"} «${docflowNodeCaption(node.title)}»`,
      after: { kind: node.kind, title: node.title },
    });
    reply.code(201);
    return node;
  });

  app.patch("/api/servers/:serverId/docflow/nodes/:id", manage, async (request) => {
    const { id } = idParams.parse(request.params);
    const body = docflowNodePatch.parse(request.body);
    const previous = await ctx.prisma.flowNode.findUnique({ where: { id }, select: { title: true, color: true, templateId: true, width: true, textAlign: true, copyEnabled: true } });
    const { node, onlyMoved } = unwrap(await updateNode(ctx.prisma, id, body));
    if (!onlyMoved) {
      await audit(ctx, request, {
        serverId: request.serverId!,
        action: "DOCFLOW_NODE_UPDATED",
        entity: "docflow",
        entityId: node.id,
        summary: `Узел документооборота «${docflowNodeCaption(previous?.title || node.title)}»: ${
          describeChanges(previous, body, { title: "название", color: "цвет", templateId: "шаблон", width: "ширина", textAlign: "выравнивание", copyEnabled: "копирование" }, {
            color: (v) => (v ? String(v) : "без цвета"),
            templateId: (v) => (v ? "привязан" : "не привязан"),
            width: (v) => String(v ? NOTE_WIDTHS.indexOf(Number(v) as (typeof NOTE_WIDTHS)[number]) + 1 : 1),
            textAlign: (v) => ALIGN_LABELS[String(v)] ?? "по центру",
          }) || "изменён"
        }`,
        before: previous ?? undefined,
        after: body,
      });
    }
    return node;
  });

  app.delete("/api/servers/:serverId/docflow/nodes/:id", manage, async (request) => {
    const { id } = idParams.parse(request.params);
    const snapshot = await snapshotNode(ctx.prisma, id);
    const removed = unwrap(await deleteNode(ctx.prisma, id));
    await audit(ctx, request, {
      serverId: request.serverId!,
      action: "DOCFLOW_NODE_DELETED",
      entity: "docflow",
      entityId: id,
      summary: `Удалён узел документооборота «${docflowNodeCaption(removed.title)}»`,
      before: snapshot,
    });
    return { ok: true };
  });

  app.put("/api/servers/:serverId/docflow/layout", manage, async (request) => {
    const body = docflowLayoutBody.parse(request.body ?? {});
    return saveLayout(ctx.prisma, body);
  });

  app.post("/api/servers/:serverId/docflow/edges", manage, async (request, reply) => {
    const body = docflowEdgeBody.parse(request.body);
    const { edge, summary } = unwrap(await createEdge(ctx.prisma, body));
    await audit(ctx, request, { serverId: request.serverId!, action: "DOCFLOW_EDGE_CREATED", entity: "docflow", entityId: edge.id, summary });
    reply.code(201);
    return edge;
  });

  app.delete("/api/servers/:serverId/docflow/edges/:id", manage, async (request) => {
    const { id } = idParams.parse(request.params);
    const snapshot = await snapshotEdge(ctx.prisma, id);
    const { summary } = unwrap(await deleteEdge(ctx.prisma, id));
    await audit(ctx, request, { serverId: request.serverId!, action: "DOCFLOW_EDGE_DELETED", entity: "docflow", entityId: id, summary, before: snapshot });
    return { ok: true };
  });

  app.get("/api/servers/:serverId/docflow/templates", manage, async () =>
    ctx.prisma.template.findMany({
      orderBy: [{ documentType: "asc" }, { name: "asc" }],
      select: { id: true, seq: true, name: true, description: true, documentType: true, style: true, content: true, updatedAt: true, _count: { select: { documents: true, nodes: true } } },
    }),
  );

  app.post("/api/servers/:serverId/docflow/templates", manage, async (request, reply) => {
    const body = docflowTemplateBody.parse(request.body);
    const item = await ctx.prisma.template.create({
      data: { ...body, createdById: request.currentUser!.userId, updatedById: request.currentUser!.userId },
    });
    await audit(ctx, request, { serverId: request.serverId!, action: "TEMPLATE_CREATED", entity: "template", entityId: item.id, summary: `Создан шаблон «${item.name}»`, after: { name: item.name, documentType: item.documentType } });
    reply.code(201);
    return item;
  });

  app.patch("/api/servers/:serverId/docflow/templates/:id", manage, async (request) => {
    const { id } = idParams.parse(request.params);
    const body = docflowTemplatePatch.parse(request.body);
    const before = await ctx.prisma.template.findUnique({
      where: { id },
      select: { name: true, description: true, documentType: true, style: true, content: true },
    });
    if (!before) throw new AppError("Шаблон не найден", "NOT_FOUND", 404);
    const item = await ctx.prisma.template.update({ where: { id }, data: { ...body, updatedById: request.currentUser!.userId } });
    await auditTemplateEdit(ctx, request, id, item.name, before, body);
    return item;
  });

  app.delete("/api/servers/:serverId/docflow/templates/:id", manage, async (request) => {
    const { id } = idParams.parse(request.params);
    const template = await ctx.prisma.template.findUnique({
      where: { id },
      select: { name: true, description: true, documentType: true, style: true, content: true, posX: true, posY: true, _count: { select: { documents: true } } },
    });
    if (!template) throw new AppError("Шаблон не найден", "NOT_FOUND", 404);
    if (template._count.documents > 0) throw new AppError("По шаблону есть оформленные акты — его нельзя удалить", "CONFLICT", 409);
    const nodes = await ctx.prisma.flowNode.findMany({ where: { templateId: id }, select: { id: true } });
    await ctx.prisma.template.delete({ where: { id } });
    const { _count: _documents, ...copy } = template;
    await audit(ctx, request, {
      serverId: request.serverId!,
      action: "TEMPLATE_DELETED",
      entity: "template",
      entityId: id,
      summary: `Удалён шаблон «${template.name}»`,
      before: { template: { id, ...copy }, nodeIds: nodes.map((n) => n.id) },
    });
    return { ok: true };
  });

  // Свои шаблоны листа.
  const designFields = { id: true, seq: true, name: true, base: true, layout: true, updatedAt: true } as const;

  app.get("/api/servers/:serverId/docflow/designs", manage, async () => {
    const [items, settings] = await Promise.all([
      ctx.prisma.sheetDesign.findMany({ orderBy: { createdAt: "asc" }, select: designFields }),
      ctx.prisma.setting.findUnique({ where: { id: "main" }, select: { stateName: true } }),
    ]);
    return { stateName: settings?.stateName ?? "ШТАТ САН-АНДРЕАС", items };
  });

  app.post("/api/servers/:serverId/docflow/designs", manage, async (request, reply) => {
    const body = sheetDesignBody.parse(request.body);
    const item = await ctx.prisma.sheetDesign.create({
      data: {
        name: body.name,
        // Новый шаблон — пустой лист. Суд по умолчанию меняется в редакторе.
        base: "SUPREME",
        layout: serializeLayout(emptyLayout()),
        createdById: request.currentUser!.userId,
        updatedById: request.currentUser!.userId,
      },
      select: designFields,
    });
    await audit(ctx, request, {
      serverId: request.serverId!,
      action: "SHEET_DESIGN_CREATED",
      entity: "sheetDesign",
      entityId: item.id,
      summary: `Создан шаблон листа «${item.name}»`,
      after: { name: item.name, base: item.base },
    });
    reply.code(201);
    return item;
  });

  app.patch("/api/servers/:serverId/docflow/designs/:id", { ...manage, bodyLimit: MAX_LAYOUT_LENGTH + 4096 }, async (request) => {
    const { id } = idParams.parse(request.params);
    const body = sheetDesignPatch.parse(request.body);
    const before = await ctx.prisma.sheetDesign.findUnique({ where: { id }, select: { seq: true, name: true, base: true } });
    if (!before) throw new AppError("Шаблон не найден", "NOT_FOUND", 404);
    const rebased = body.base !== undefined && body.base !== before.base;
    const update = ctx.prisma.sheetDesign.update({
      where: { id },
      data: {
        ...(body.name !== undefined ? { name: body.name } : {}),
        ...(body.base !== undefined ? { base: body.base } : {}),
        ...(body.layout !== undefined ? { layout: serializeLayout(normalizeLayout(body.layout)) } : {}),
        updatedById: request.currentUser!.userId,
      },
      select: designFields,
    });
    let item: Awaited<typeof update>;
    if (rebased) {
      // Суд записан в оформлении документов («СУД#номер»): заготовки и закладки переходят на новый суд вместе с шаблоном.
      // Уже оформленные акты остаются с тем судом, с которым были выпущены.
      const from = styleRef(normalizeDocumentStyle(before.base), before.seq);
      const to = styleRef(body.base!, before.seq);
      [item] = await ctx.prisma.$transaction([
        update,
        ctx.prisma.template.updateMany({ where: { style: from }, data: { style: to } }),
        ctx.prisma.bookmark.updateMany({ where: { style: from }, data: { style: to } }),
      ]);
    } else item = await update;

    const renamed = body.name !== undefined && body.name !== before.name;
    // Правки расположения идут потоком: в журнал попадает одна запись на сеанс редактирования.
    const recent = renamed || rebased
      ? null
      : await ctx.prisma.auditLog.findFirst({
          where: {
            serverId: request.serverId!,
            action: "SHEET_DESIGN_UPDATED",
            entityId: id,
            actorId: request.currentUser!.userId,
            createdAt: { gte: new Date(Date.now() - TEMPLATE_EDIT_SESSION_MS) },
          },
          select: { id: true },
        });
    if (recent) request.auditWritten = true;
    else {
      await audit(ctx, request, {
        serverId: request.serverId!,
        action: "SHEET_DESIGN_UPDATED",
        entity: "sheetDesign",
        entityId: id,
        summary: renamed
          ? `Шаблон листа «${before.name}» переименован в «${item.name}»`
          : rebased
            ? `У шаблона листа «${item.name}» изменён суд`
            : `Изменён шаблон листа «${item.name}»`,
        before: renamed || rebased ? { name: before.name, base: before.base } : undefined,
        after: { name: item.name, base: item.base },
      });
    }
    return item;
  });

  app.delete("/api/servers/:serverId/docflow/designs/:id", manage, async (request) => {
    const { id } = idParams.parse(request.params);
    const design = await ctx.prisma.sheetDesign.findUnique({ where: { id }, select: { seq: true, name: true, base: true } });
    if (!design) throw new AppError("Шаблон не найден", "NOT_FOUND", 404);
    // Ссылка на шаблон — «СУД#номер»; суд у шаблона мог смениться, поэтому ищем по номеру.
    const style = { endsWith: `#${design.seq}` };
    const [templates, documents] = await Promise.all([
      ctx.prisma.template.count({ where: { style } }),
      ctx.prisma.document.count({ where: { style } }),
    ]);
    if (templates + documents > 0) {
      throw new AppError("Шаблон используется в документах — сначала выберите для них другой шаблон", "CONFLICT", 409);
    }
    await ctx.prisma.sheetDesign.delete({ where: { id } });
    await audit(ctx, request, {
      serverId: request.serverId!,
      action: "SHEET_DESIGN_DELETED",
      entity: "sheetDesign",
      entityId: id,
      summary: `Удалён шаблон листа «${design.name}»`,
      before: { name: design.name, base: design.base },
    });
    return { ok: true };
  });
}

const TEMPLATE_FIELDS = ["name", "description", "documentType", "style", "content"] as const;
type TemplateFields = Partial<Record<(typeof TEMPLATE_FIELDS)[number], string>>;
const TEMPLATE_EDIT_SESSION_MS = 10 * 60_000;

async function auditTemplateEdit(
  ctx: AppContext,
  request: FastifyRequest,
  id: string,
  name: string,
  previous: Required<TemplateFields>,
  body: TemplateFields,
) {
  const changed = TEMPLATE_FIELDS.filter((field) => body[field] !== undefined && body[field] !== previous[field]);
  const before: TemplateFields = Object.fromEntries(changed.map((field) => [field, previous[field]]));
  const after: TemplateFields = Object.fromEntries(changed.map((field) => [field, body[field]!]));
  const savedAt = new Date();

  const session = changed.length
    ? await ctx.prisma.auditLog.findFirst({
        where: {
          serverId: request.serverId!,
          action: "TEMPLATE_UPDATED",
          entityId: id,
          actorId: request.currentUser!.userId,
          createdAt: { gte: new Date(savedAt.getTime() - 6 * 3_600_000) },
        },
        orderBy: { createdAt: "desc" },
        select: { id: true, before: true, after: true },
      })
    : null;
  const sessionAfter = (session?.after ?? {}) as TemplateFields & { savedAt?: string };
  const reverted = session
    ? await ctx.prisma.auditLog.count({ where: { serverId: request.serverId!, after: { path: ["revertOf"], equals: session.id } } })
    : 0;
  const fresh = session && !reverted && sessionAfter.savedAt && savedAt.getTime() - new Date(sessionAfter.savedAt).getTime() <= TEMPLATE_EDIT_SESSION_MS;

  if (fresh) {
    const sessionBefore = (session.before ?? {}) as TemplateFields;
    await ctx.prisma.auditLog.update({
      where: { id: session.id },
      data: {
        summary: `Изменён шаблон «${name}»`,
        before: { ...before, ...sessionBefore },
        after: { ...sessionAfter, ...after, savedAt: savedAt.toISOString() },
      },
    });
    request.auditWritten = true;
    return;
  }

  await audit(ctx, request, {
    serverId: request.serverId!,
    action: "TEMPLATE_UPDATED",
    entity: "template",
    entityId: id,
    summary: `Изменён шаблон «${name}»`,
    before: changed.length ? before : { name: previous.name },
    after: changed.length ? { ...after, savedAt: savedAt.toISOString() } : { name },
  });
}
