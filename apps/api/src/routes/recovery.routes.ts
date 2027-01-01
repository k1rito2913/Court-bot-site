import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { DISCORD_ARTIFACT_KINDS } from "@court/core";
import type { AppContext } from "../context";
import { audit } from "../audit";
import { deletionEventFor } from "../audit-restore";
import { SCOPES, type Guards } from "../middleware/rbac";
import { idParams } from "../schemas";

const artifactsQuery = z.object({
  kind: z.enum(DISCORD_ARTIFACT_KINDS).optional(),
  state: z.enum(["ACTIVE", "MISSING", "CHANNEL_MISSING"]).optional(),
  caseId: z.uuid().optional(),
  includeSuperseded: z
    .enum(["true", "false"])
    .transform((v) => v === "true")
    .optional(),
  page: z.coerce.number().int().min(1).default(1),
  perPage: z.coerce.number().int().min(1).max(100).default(50),
});

const snowflake = z.string().regex(/^\d{17,20}$/);

const probeBody = z.object({
  entries: z
    .array(
      z.object({
        channelId: snowflake,
        messageId: snowflake.nullable().optional(),
        artifactId: z.uuid().nullable().optional(),
      }),
    )
    .min(1)
    .max(50),
});

const restoreBody = z.object({ target: z.string().min(3).max(120) });

// Восстановление объектов Discord.
export function registerRecoveryRoutes(app: FastifyInstance, ctx: AppContext, guards: Guards): void {
  const manage = { preHandler: guards.requireServerAccess(SCOPES.auditRestore) };

  app.get("/api/servers/:serverId/recovery", manage, async (request) =>
    ctx.recovery.overview(request.serverId!),
  );

  app.get("/api/servers/:serverId/recovery/cases/:id", manage, async (request) => {
    const { id } = idParams.parse(request.params);
    return { items: await ctx.recovery.caseObjects(request.serverId!, id) };
  });

  app.get("/api/servers/:serverId/recovery/artifacts", manage, async (request) => {
    const query = artifactsQuery.parse(request.query);
    return ctx.recovery.artifacts(request.serverId!, query);
  });

  app.post("/api/servers/:serverId/recovery/probe", manage, async (request) => {
    const { entries } = probeBody.parse(request.body);
    const states = await ctx.recovery.probe(
      request.serverId!,
      entries.map((e) => ({ channelId: e.channelId, messageId: e.messageId ?? null, artifactId: e.artifactId ?? null })),
    );
    request.auditWritten = true;
    return { states };
  });

  app.post("/api/servers/:serverId/recovery/restore", manage, async (request) => {
    const { target } = restoreBody.parse(request.body);
    const serverId = request.serverId!;

    const message = await ctx.recovery.restore(serverId, target);
    const revertOf = await deletionEventFor(ctx, serverId, target);

    await audit(ctx, request, {
      serverId,
      action: "DISCORD_OBJECT_RESTORED",
      entity: "discord",
      entityId: target,
      summary: `Восстановление в Discord (${target}): ${message}`,
      after: revertOf ? { target, revertOf } : { target },
    });

    return { ok: true, message };
  });

  app.post("/api/servers/:serverId/recovery/commands", manage, async (request) => {
    const delivered = await ctx.recovery.resyncCommands();

    await audit(ctx, request, {
      serverId: request.serverId!,
      action: "DISCORD_COMMANDS_RESYNC",
      entity: "discord",
      summary: "Запрошена перерегистрация slash-команд бота",
    });

    return { ok: delivered };
  });
}
