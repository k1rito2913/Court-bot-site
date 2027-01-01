import { cookieSecure } from "@/lib/env";

export const SESSION_COOKIE = "court_session";

export function looksLikeSessionToken(value: string | undefined | null) {
  return Boolean(value && /^[A-Za-z0-9_-]{32,128}$/.test(value));
}

export function sessionMaxAge() {
  const hours = Number(process.env.SESSION_TTL_HOURS);
  return (hours > 0 ? hours : 720) * 3_600;
}

// Параметры cookie.
export function sessionCookieOptions(maxAge = sessionMaxAge()) {
  const domain = process.env.SESSION_COOKIE_DOMAIN || undefined;
  return { httpOnly: true, sameSite: "lax" as const, secure: cookieSecure(), path: "/", maxAge, ...(domain ? { domain } : {}) };
}
