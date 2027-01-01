import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { AppError } from "@court/shared";
import {
  PANEL_ROLES,
  canUsePanel,
  deputyPermissionsOfGrant,
  effectiveScopes,
  environmentLabels,
  grantableDeputyPermissions,
  hasSiteAccess,
  parseCourtGuildIds,
  type AccessGrant,
  type AccessRole,
} from "@court/core";
import type { AppContext } from "../context";
import type { Guards } from "../middleware/rbac";
import {
  OAUTH_RETURN_COOKIE,
  OAUTH_STATE_COOKIE,
  SESSION_COOKIE,
  clearCookieOptions,
  sessionCookieOptions,
} from "../auth/cookies";

const exchangeBody = z.object({
  code: z.string().min(1).max(200),
  state: z.string().min(1).max(200),
});

const FORMS_HOST_PATH = /^\/(?:f\/)?[a-z0-9-]{1,60}$/;
const PANEL_FORM_PATH = /^\/f\/[a-z0-9-]{1,60}$/;

// Вернуться после входа можно только на страницу формы: forms.…/<адрес> или /f/<адрес> панели.
export function formReturnUrl(raw: unknown, env: { PUBLIC_WEB_URL: string; FORMS_PUBLIC_URL?: string }): string | null {
  if (typeof raw !== "string" || raw.length > 300) return null;
  try {
    const url = new URL(raw);
    if (url.search || url.hash) return null;
    const formsHost = env.FORMS_PUBLIC_URL ? new URL(env.FORMS_PUBLIC_URL).origin : null;
    const allowed =
      (url.origin === formsHost && FORMS_HOST_PATH.test(url.pathname)) ||
      (url.origin === new URL(env.PUBLIC_WEB_URL).origin && PANEL_FORM_PATH.test(url.pathname));
    return allowed ? `${url.origin}${url.pathname}` : null;
  } catch {
    return null;
  }
}

function rightsOf(grant: AccessGrant) {
  return {
    scopes: effectiveScopes(grant),
    permissions: deputyPermissionsOfGrant(grant),
    grantablePermissions: grantableDeputyPermissions(grant),
  };
}

export function registerAuthRoutes(app: FastifyInstance, ctx: AppContext, guards: Guards): void {
  // Вход через Discord.
  app.get("/api/auth/discord", async (request, reply) => {
    if (!ctx.oauth.isConfigured) {
      throw new AppError(
        "Вход через Discord не настроен: задайте DISCORD_CLIENT_SECRET и OAUTH_REDIRECT_URI.",
        "OAUTH_NOT_CONFIGURED",
        503,
      );
    }

    const state = ctx.oauth.createState();
    reply.setCookie(OAUTH_STATE_COOKIE, state, {
      ...sessionCookieOptions(ctx.env, 600),
      signed: true,
    });

    const returnTo = formReturnUrl((request.query as { returnTo?: unknown }).returnTo, ctx.env);
    if (returnTo) reply.setCookie(OAUTH_RETURN_COOKIE, returnTo, { ...sessionCookieOptions(ctx.env, 600), signed: true });
    else reply.clearCookie(OAUTH_RETURN_COOKIE, clearCookieOptions(ctx.env));

    return { url: ctx.oauth.authorizeUrl(state) };
  });

  // Обмен кода на сессию.
  app.post("/api/auth/discord", async (request, reply) => {
    const body = exchangeBody.parse(request.body);

    const cookie = request.cookies[OAUTH_STATE_COOKIE];
    const unsigned = cookie ? request.unsignCookie(cookie) : null;

    if (!unsigned?.valid || unsigned.value !== body.state) {
      ctx.journal.warn("Неудачная попытка входа", {
        kind: "auth",
        reason: "state",
        ip: request.ip,
        userAgent: request.headers["user-agent"] ?? null,
      });

      throw new AppError("Сессия входа устарела, попробуйте ещё раз", "OAUTH_FAILED", 400);
    }
    reply.clearCookie(OAUTH_STATE_COOKIE, clearCookieOptions(ctx.env));

    const profile = await ctx.oauth.fetchProfile(await ctx.oauth.exchangeCode(body.code));
    const isDeveloper = ctx.env.systemAdminDiscordIds.includes(profile.id);

    const user = await ctx.prisma.user.upsert({
      where: { discordUserId: profile.id },
      update: {
        username: profile.username,
        globalName: profile.globalName,
        avatarUrl: profile.avatarUrl,
        lastLoginAt: new Date(),
        isDeveloper,
      },
      create: {
        discordUserId: profile.id,
        username: profile.username,
        globalName: profile.globalName,
        avatarUrl: profile.avatarUrl,
        isDeveloper,
        lastLoginAt: new Date(),
      },
    });

    await startSession(ctx, request, reply, user.id);

    const saved = request.cookies[OAUTH_RETURN_COOKIE];
    const unsignedReturn = saved ? request.unsignCookie(saved) : null;
    const returnTo = unsignedReturn?.valid ? formReturnUrl(unsignedReturn.value, ctx.env) : null;
    if (saved) reply.clearCookie(OAUTH_RETURN_COOKIE, clearCookieOptions(ctx.env));

    ctx.logger.info({ userId: user.id }, "Вход через Discord");
    ctx.journal.info("Вход через Discord", { kind: "auth", userId: user.id, ip: request.ip });
    return { ok: true, returnTo };
  });

  // Возврат от Discord.
  app.get("/api/auth/discord/callback", async (request, reply) => {
    const { code, state } = request.query as { code?: string; state?: string };

    if (!code || !state) {
      return reply.redirect(`${ctx.env.PUBLIC_WEB_URL}/?error=missing_params`);
    }

    const redirectUrl = new URL("/auth/callback", ctx.env.PUBLIC_WEB_URL);
    redirectUrl.searchParams.set("code", code);
    redirectUrl.searchParams.set("state", state);

    return reply.redirect(redirectUrl.toString());
  });

  app.get("/api/auth/me", { preHandler: guards.requireAuth }, async (request) => {
    const user = request.currentUser!;

    const all = await ctx.prisma.server.findMany({
      where: { deletedAt: null },
      select: { id: true, name: true, iconUrl: true, discordGuildId: true, settings: true },
      orderBy: { name: "asc" },
    });
    const labels = environmentLabels(all);
    const labelOf = (id: string) => labels.get(id) ?? "Окружение";

    if (user.isDeveloper) {
      const grant: AccessGrant = { role: "DEVELOPER", extraScopes: [] };
      const rights = rightsOf(grant);
      return {
        user,
        servers: all.map(({ settings: _settings, ...s }) => ({ ...s, label: labelOf(s.id), role: "DEVELOPER" as const, ...rights })),
        access: { panel: true, site: true, siteUrl: ctx.env.SITE_PUBLIC_URL ?? null },
      };
    }

    const [permissions] = await Promise.all([
      ctx.prisma.permission.findMany({
        where: {
          userId: user.userId,
          role: { in: PANEL_ROLES },
          server: { deletedAt: null },
        },
        include: {
          server: { select: { id: true, name: true, iconUrl: true, discordGuildId: true } },
        },
      }),
    ]);

    const servers = permissions.map((p) => ({
      ...p.server,
      label: labelOf(p.server.id),
      role: p.role,
      ...rightsOf({ role: p.role as AccessRole, extraScopes: Array.isArray(p.scopes) ? (p.scopes as string[]) : [] }),
    }));

    const order = new Map(all.map((server, index) => [server.id, index]));
    servers.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));

    const site = await siteAccessFor(ctx, user.userId);
    return { user, servers, access: { panel: servers.length > 0, site, siteUrl: ctx.env.SITE_PUBLIC_URL ?? null } };
  });

  // Почему панель не пускает.
  app.get("/api/auth/diagnostics", { preHandler: guards.requireAuth }, async (request) => {
    const user = request.currentUser!;

    const [servers, permissions] = await Promise.all([
      ctx.prisma.server.count({ where: { deletedAt: null } }),
      ctx.prisma.permission.findMany({
        where: { userId: user.userId },
        select: { role: true, serverId: true },
      }),
    ]);

    const own = {
      discordUserId: user.discordUserId,
      isDeveloper: user.isDeveloper,
      permissions: permissions.map((p) => ({ serverId: p.serverId, role: p.role })),
      panelAccess:
        user.isDeveloper ||
        permissions.some((p) => canUsePanel(p.role)),
    };
    if (!user.isDeveloper) return own;
    return {
      ...own,
      developerListConfigured: ctx.env.systemAdminDiscordIds.length > 0,
      serversRegistered: servers,
      cookie: ctx.env.sessionCookie,
      publicWebUrl: ctx.env.PUBLIC_WEB_URL,
      oauthConfigured: ctx.oauth.isConfigured,
    };
  });

  app.post("/api/auth/logout", async (request, reply) => {
    const token = request.cookies[SESSION_COOKIE];
    if (token) {
      request.sessionUserId = (await ctx.sessions.resolve(token).catch(() => null))?.user.userId;
      await ctx.sessions.destroy(token);
    }
    reply.clearCookie(SESSION_COOKIE, clearCookieOptions(ctx.env));
    return { ok: true };
  });

  // Выход со всех устройств.
  app.post("/api/auth/logout-all", { preHandler: guards.requireAuth }, async (request, reply) => {
    const count = await ctx.sessions.destroyAllFor(request.currentUser!.userId);
    reply.clearCookie(SESSION_COOKIE, clearCookieOptions(ctx.env));
    return { ok: true, sessionsClosed: count };
  });
}

async function startSession(
  ctx: AppContext,
  request: { headers: Record<string, unknown>; ip: string; cookies: Record<string, string | undefined> },
  reply: { setCookie: (name: string, value: string, options: object) => unknown },
  userId: string,
): Promise<void> {
  const previous = request.cookies[SESSION_COOKIE];
  if (previous) await ctx.sessions.destroy(previous).catch(() => undefined);

  const token = await ctx.sessions.create(userId, {
    userAgent: request.headers["user-agent"] as string | undefined,
    ipAddress: request.ip,
  });

  reply.setCookie(SESSION_COOKIE, token, sessionCookieOptions(ctx.env, ctx.sessions.ttlSeconds));
}

async function siteAccessFor(ctx: AppContext, userId: string): Promise<boolean> {
  const guildIds = parseCourtGuildIds(ctx.env.COURT_GUILD_ID);
  const servers = await ctx.prisma.server.findMany({
    where: guildIds.length ? { discordGuildId: { in: guildIds }, deletedAt: null } : { deletedAt: null, isActive: true },
    select: { id: true },
  });
  if (!servers.length) return false;
  const serverIds = servers.map((server) => server.id);
  const [permissions, members] = await Promise.all([
    ctx.prisma.permission.findMany({ where: { serverId: { in: serverIds }, userId }, select: { serverId: true, role: true } }),
    ctx.prisma.serverMember.findMany({ where: { serverId: { in: serverIds }, userId, isActive: true }, select: { serverId: true } }),
  ]);
  return servers.some((server) =>
    hasSiteAccess({
      isDeveloper: false,
      role: (permissions.find((p) => p.serverId === server.id)?.role as AccessRole | undefined) ?? null,
      inRoster: members.some((m) => m.serverId === server.id),
    }),
  );
}
