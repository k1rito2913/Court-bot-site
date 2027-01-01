import type { CookieSerializeOptions } from "@fastify/cookie";
import type { AppEnv } from "@court/shared";

export { SESSION_COOKIE } from "@court/db";
export const OAUTH_STATE_COOKIE = "court_oauth_state";
// Куда вернуть после входа: страница формы, с которой начали вход.
export const OAUTH_RETURN_COOKIE = "court_oauth_return";

// Параметры cookie сессии.
export function sessionCookieOptions(env: AppEnv, maxAgeSeconds: number): CookieSerializeOptions {
  return {
    httpOnly: true,
    sameSite: env.sessionCookie.sameSite,
    secure: env.sessionCookie.secure,
    path: "/",
    maxAge: maxAgeSeconds,
    ...(env.SESSION_COOKIE_DOMAIN ? { domain: env.SESSION_COOKIE_DOMAIN } : {}),
  };
}

export function clearCookieOptions(env: AppEnv): CookieSerializeOptions {
  return {
    httpOnly: true,
    sameSite: env.sessionCookie.sameSite,
    secure: env.sessionCookie.secure,
    path: "/",
    ...(env.SESSION_COOKIE_DOMAIN ? { domain: env.SESSION_COOKIE_DOMAIN } : {}),
  };
}
