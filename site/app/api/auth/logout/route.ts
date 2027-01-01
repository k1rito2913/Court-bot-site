import { NextResponse } from "next/server";
import { getViewer } from "@/lib/access";
import { apiRoute } from "@/lib/api";
import { botAudit } from "@/lib/audit";
import { botSessions } from "@/lib/bot/runtime";
import { SESSION_COOKIE, readSessionToken, sessionCookieOptions } from "@/lib/session";

export const dynamic = "force-dynamic";

// Выход.
async function handlePOST() {
  const viewer = await getViewer().catch(() => null);
  const token = await readSessionToken();
  if (token) await botSessions().destroy(token);
  if (viewer) {
    await botAudit(viewer, {
      action: "SITE_SESSION_REVOKED",
      entity: "session",
      entityId: viewer.userId,
      summary: `Выход из системы: сессия сотрудника ${viewer.displayName} закрыта`,
    });
  }
  const res = NextResponse.json({ ok: true });
  res.cookies.set(SESSION_COOKIE, "", { ...sessionCookieOptions(0), maxAge: 0 });
  return res;
}

export const POST = apiRoute(handlePOST);
