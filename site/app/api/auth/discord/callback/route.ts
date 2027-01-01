import crypto from "node:crypto";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { loadViewer } from "@/lib/access";
import { logApiFailure } from "@/lib/api";
import { AppError } from "@court/shared";
import { discordProfileFromCode } from "@court/shared/discord-oauth";
import { botPrisma, botSessions } from "@/lib/bot/runtime";
import { defaultStyleForRole } from "@/lib/document-styles";
import { cookieSecure, discordClient, oauthRedirectUri, siteUrl } from "@/lib/env";
import { prisma } from "@/lib/prisma";
import { clientKey, rateLimit } from "@/lib/rate-limit";
import { DEFAULT_NEXT_PATH, safeNextPath } from "@/lib/safe-url";
import { SESSION_COOKIE, sessionCookieOptions } from "@/lib/session";

export const dynamic = "force-dynamic";
const STATE_COOKIE = "sa_oauth_state";

function sessionIp(req: Request): string | undefined {
  const key = clientKey(req);
  return key === "direct" || key === "unknown" ? undefined : key;
}

function back(path: string) {
  const res = NextResponse.redirect(new URL(path, siteUrl()));
  res.cookies.set(STATE_COOKIE, "", { path: "/api/auth/discord", maxAge: 0, secure: cookieSecure() });
  return res;
}
const fail = (reason: string) => back(`/auth/login?error=${encodeURIComponent(reason)}`);

// Возврат от Discord.
export async function GET(req: Request) {
  const limited = rateLimit(req, "auth", "discord-callback");
  if (limited) return limited;
  try {
    return await completeLogin(req);
  } catch (error) {
    const requestId = logApiFailure(error, { op: "discord-callback" });
    return fail(`Не удалось завершить вход через Discord. Сообщите администратору код обращения ${requestId}`);
  }
}

async function completeLogin(req: Request) {
  const url = new URL(req.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state") || "";
  const saved = (await cookies()).get(STATE_COOKIE)?.value || "";
  if (url.searchParams.get("error")) return fail("Вход через Discord отменён");
  const [expected, nextEncoded] = saved.split(".");
  if (!code || !state || !expected || expected.length !== state.length || !crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(state))) {
    return fail("Сессия входа устарела, попробуйте ещё раз");
  }
  let next = DEFAULT_NEXT_PATH;
  try {
    next = safeNextPath(Buffer.from(nextEncoded || "", "base64url").toString("utf8"));
  } catch {}

  const { clientId, clientSecret } = discordClient();
  let me;
  try {
    me = await discordProfileFromCode({ clientId, clientSecret, redirectUri: oauthRedirectUri() }, code);
  } catch (error) {
    if (error instanceof AppError && error.code === "OAUTH_FAILED") return fail(error.message);
    throw error;
  }

  const db = botPrisma();
  const profileData = { username: me.username, globalName: me.globalName, avatarUrl: me.avatarUrl };
  const user = await db.user.upsert({
    where: { discordUserId: me.id },
    update: profileData,
    create: { discordUserId: me.id, ...profileData },
    select: { id: true, discordUserId: true },
  });
  const viewer = await loadViewer(user.id, me.id);
  if (!viewer) throw new Error(`Не удалось загрузить пользователя ${user.id} сразу после входа`);
  const hasAccess = viewer.level !== "NONE";

  if (hasAccess) {
    await prisma.profile.upsert({
      where: { userId: user.id },
      update: { lastSeenAt: new Date() },
      create: { userId: user.id, position: viewer.positions[0] || "", documentStyle: defaultStyleForRole(viewer.legacyRole), lastSeenAt: new Date() },
    });
  }

  const previous = (await cookies()).get(SESSION_COOKIE)?.value;
  if (previous) await botSessions().destroy(previous).catch(() => undefined);

  const token = await botSessions().create(user.id, {
    userAgent: req.headers.get("user-agent") ?? undefined,
    ipAddress: sessionIp(req),
  });
  const res = back(hasAccess ? next : "/no-access");
  res.cookies.set(SESSION_COOKIE, token, sessionCookieOptions());
  return res;
}