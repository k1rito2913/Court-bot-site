import { cookies } from "next/headers";
import { botSessions } from "@/lib/bot/runtime";

import { SESSION_COOKIE, sessionCookieOptions, sessionMaxAge } from "@/lib/session-cookie";

export { SESSION_COOKIE, sessionCookieOptions, sessionMaxAge };

export type SessionIdentity = { userId: string; discordUserId: string };

export async function readSessionToken() {
  return (await cookies()).get(SESSION_COOKIE)?.value || null;
}

// Текущая сессия.
export async function readSession(): Promise<SessionIdentity | null> {
  const token = await readSessionToken();
  if (!token) return null;
  const session = await botSessions().resolve(token);
  if (!session) return null;
  return { userId: session.user.userId, discordUserId: session.user.discordUserId };
}
