import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { sha256 } from "@court/shared";
import type { AppContext } from "../context";
import { avatarRef } from "../avatars";
import { SESSION_COOKIE } from "../auth/cookies";

type Guard = (request: FastifyRequest, reply: FastifyReply) => Promise<void>;

// Активные сессии.
export function registerSessionRoutes(
  app: FastifyInstance,
  ctx: AppContext,
  guards: { requireAuth: Guard },
) {
  const currentHashOf = (request: FastifyRequest): string | null => {
    const token = request.cookies[SESSION_COOKIE];
    return token ? sha256(token) : null;
  };

  app.get("/api/auth/sessions", { preHandler: guards.requireAuth }, async (request) => {
    const user = request.currentUser!;
    const currentHash = currentHashOf(request);

    const rows = await ctx.prisma.session.findMany({
      where: {
        expiresAt: { gt: new Date() },
        ...(user.isDeveloper ? {} : { userId: user.userId }),
      },
      orderBy: { lastSeenAt: "desc" },
      select: {
        id: true,
        userAgent: true,
        ipAddress: true,
        createdAt: true,
        expiresAt: true,
        lastSeenAt: true,
        tokenHash: true,
        userId: true,
        user: {
          select: { username: true, globalName: true, avatarUrl: true, discordUserId: true, isLocalOnly: true },
        },
      },
    });

    return rows.map(({ tokenHash, user: owner, userId, ...row }) => ({
      ...row,
      current: tokenHash === currentHash,
      mine: userId === user.userId,
      username: owner.username,
      globalName: owner.globalName,
      avatarUrl: avatarRef(owner),
      discordUserId: owner.discordUserId,
      isLocalOnly: owner.isLocalOnly,
    }));
  });

  app.delete("/api/auth/sessions", { preHandler: guards.requireAuth }, async (request) => {
    const token = request.cookies[SESSION_COOKIE];
    if (!token) return { ok: true, sessionsClosed: 0 };

    const result = await ctx.prisma.session.deleteMany({
      where: { userId: request.currentUser!.userId, tokenHash: { not: sha256(token) } },
    });

    ctx.logger.info(
      { userId: request.currentUser!.userId, closed: result.count },
      "Закрыты прочие сессии пользователя",
    );

    return { ok: true, sessionsClosed: result.count };
  });

  app.delete("/api/auth/sessions/:id", { preHandler: guards.requireAuth }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const user = request.currentUser!;

    const result = await ctx.prisma.session.deleteMany({
      where: { id, ...(user.isDeveloper ? {} : { userId: user.userId }) },
    });

    if (result.count === 0) {
      return reply.code(404).send({ error: "NOT_FOUND", message: "Сессия не найдена" });
    }

    ctx.logger.info({ actorUserId: user.userId, sessionId: id }, "Сессия закрыта");

    return { ok: true };
  });
}
