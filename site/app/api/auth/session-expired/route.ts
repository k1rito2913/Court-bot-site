import { NextResponse } from "next/server";
import { siteUrl } from "@/lib/env";
import { SESSION_COOKIE, sessionCookieOptions } from "@/lib/session";

export const dynamic = "force-dynamic";

// Сессия истекла.
export function GET() {
  const res = NextResponse.redirect(new URL("/auth/login", siteUrl()));
  res.cookies.set(SESSION_COOKIE, "", { ...sessionCookieOptions(0), maxAge: 0 });
  return res;
}
