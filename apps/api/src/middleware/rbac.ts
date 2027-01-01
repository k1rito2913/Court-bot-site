import type { FastifyReply, FastifyRequest } from "fastify";
import { ForbiddenError, AppError } from "@court/shared";
import { PANEL_ROLES, ROLE_LABELS, SCOPES, can, canUsePanel, type AccessRole, type Scope } from "@court/core";
import type { AppContext } from "../context";
import { SESSION_COOKIE, sessionCookieOptions } from "../auth/cookies";

export { SESSION_COOKIE };


// Проверка прав.
export function createGuards(ctx: AppContext) {
  async function requireAuth(request: FastifyRequest, reply?: FastifyReply): Promise<void> {
    const token = request.cookies[SESSION_COOKIE];
    if (!token) throw new AppError("Требуется авторизация", "UNAUTHORIZED", 401);

    const resolved = await ctx.sessions.resolve(token);
    if (!resolved) throw new AppError("Сессия истекла", "UNAUTHORIZED", 401);

    if (resolved.renewedUntil && reply) {
      reply.setCookie(SESSION_COOKIE, token, sessionCookieOptions(ctx.env, ctx.sessions.ttlSeconds));
    }

    request.currentUser = {
      ...resolved.user,
      isDeveloper: ctx.env.systemAdminDiscordIds.includes(resolved.user.discordUserId),
    };
  }

  function requireServerAccess(scope: Scope | Scope[]) {
    const required = Array.isArray(scope) ? scope : [scope];
    return async function guard(request: FastifyRequest, reply: FastifyReply): Promise<void> {
      await requireAuth(request, reply);

      const params = request.params as { serverId?: string };
      const serverId = params.serverId;
      if (!serverId) throw new AppError("Не указан сервер", "VALIDATION_ERROR", 400);

      const server = await ctx.prisma.server.findFirst({
        where: { id: serverId, deletedAt: null },
        select: { id: true },
      });
      if (!server) throw new AppError("Сервер не найден", "NOT_FOUND", 404);

      const user = request.currentUser!;

      if (user.isDeveloper) {
        request.serverId = serverId;
        request.accessRole = "DEVELOPER";
        request.accessGrant = { role: "DEVELOPER", extraScopes: [] };
        return;
      }

      const permission = await ctx.prisma.permission.findUnique({
        where: { serverId_userId: { serverId, userId: user.userId } },
        select: { role: true, scopes: true },
      });

      if (!permission) throw new ForbiddenError("Нет доступа к этому серверу");

      const role: AccessRole = permission.role as AccessRole;

      if (!canUsePanel(role)) {
        throw new ForbiddenError(
          "Веб-панель доступна только лидеру, заместителю лидера. Обращения ведутся командами бота в Discord.",
        );
      }

      const grant = {
        role,
        extraScopes: Array.isArray(permission?.scopes) ? (permission.scopes as string[]) : [],
      };

      if (!required.some((needed) => can(grant, needed))) {
        throw new ForbiddenError(
          `Недостаточно прав: нужно «${required.join("» или «")}», ваша роль — ${ROLE_LABELS[grant.role]}`,
        );
      }

      request.serverId = serverId;
      request.accessRole = grant.role;
      request.accessGrant = grant;
    };
  }

  async function requireDeveloper(request: FastifyRequest, reply?: FastifyReply): Promise<void> {
    await requireAuth(request, reply);
    if (!request.currentUser?.isDeveloper) {
      throw new ForbiddenError("Раздел доступен только разработчику");
    }
    request.accessRole = "DEVELOPER";
    request.accessGrant = { role: "DEVELOPER", extraScopes: [] };
  }

  // Состав суда или руководство.
  async function requireCourtMember(request: FastifyRequest, reply?: FastifyReply): Promise<void> {
    await requireAuth(request, reply);
    const user = request.currentUser!;
    if (user.isDeveloper) return;

    const [permission, member] = await Promise.all([
      ctx.prisma.permission.findFirst({
        where: { userId: user.userId, role: { in: PANEL_ROLES }, server: { deletedAt: null } },
        select: { id: true },
      }),
      ctx.prisma.serverMember.findFirst({
        where: { userId: user.userId, isActive: true, server: { deletedAt: null } },
        select: { id: true },
      }),
    ]);
    if (!permission && !member) throw new ForbiddenError("Доступно только составу суда и руководству");
  }

  async function viewerHasScope(request: FastifyRequest, serverId: string, scope: Scope): Promise<boolean> {
    if (!request.cookies[SESSION_COOKIE]) return false;
    const probe = Object.create(request, { params: { value: { serverId } } }) as FastifyRequest;
    try {
      await requireServerAccess(scope)(probe, undefined as unknown as FastifyReply);
      return true;
    } catch {
      return false;
    }
  }

  return { requireAuth, requireServerAccess, requireDeveloper, requireCourtMember, viewerHasScope };
}

export type Guards = ReturnType<typeof createGuards>;

export { SCOPES };
