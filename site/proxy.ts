import { NextRequest, NextResponse } from "next/server";
import { SESSION_COOKIE, looksLikeSessionToken, sessionCookieOptions } from "@/lib/session-cookie";
import { NONCE_HEADER, makeNonce, pageCsp } from "@/lib/csp";
import { DEFAULT_NEXT_PATH, safeNextPath } from "@/lib/safe-url";
import { cookieSecure, siteUrl } from "@/lib/env";

// Маршруты без входа.
const PUBLIC_PAGES = ["/auth/login", "/render"];
const PUBLIC_API = ["/api/auth/discord", "/api/auth/logout", "/api/auth/session-expired", "/api/health", "/api/render/preview"];
const PANEL_PUBLIC_PAGES = ["/calendar", "/report", "/bonus"];
const PANEL_PUBLIC_API = ["/api/public/calendar", "/api/public/reports", "/api/public/bonus", "/api/app/settings"];
const isPanelPublic = (pathname: string) =>
  [...PANEL_PUBLIC_PAGES, ...PANEL_PUBLIC_API].some((prefix) => matches(pathname, prefix));

const STATIC_PREFIXES = ["/_next", "/assets", "/favicon"];
const STATIC_FILE = /\.(png|jpg|jpeg|svg|webp|ico|css|js|map|txt|woff2?)$/i;

const matches = (pathname: string, prefix: string) => pathname === prefix || pathname.startsWith(prefix + "/");

const MUTATING = new Set(["POST", "PUT", "PATCH", "DELETE"]);

// Защита от CSRF.
function csrfProblem(req: NextRequest): NextResponse | null {
  if (!MUTATING.has(req.method)) return null;
  const origin = req.headers.get("origin");
  if (origin) {
    let originHost = "";
    try {
      originHost = new URL(origin).host.toLowerCase();
    } catch {
      originHost = "";
    }
    const allowed = new Set(
      [req.headers.get("x-forwarded-host"), req.headers.get("host"), safeHost(siteUrl())]
        .filter((value): value is string => Boolean(value))
        .map((value) => value.split(",")[0]!.trim().toLowerCase()),
    );
    if (!originHost || !allowed.has(originHost)) {
      return NextResponse.json({ error: "Запрос с недопустимого источника" }, { status: 403 });
    }
  }
  const type = (req.headers.get("content-type") || "").split(";")[0]!.trim().toLowerCase();
  if (type === "text/plain" || type === "application/x-www-form-urlencoded") {
    return NextResponse.json({ error: "Ожидается JSON (application/json)" }, { status: 415 });
  }
  return null;
}

function safeHost(url: string) {
  try {
    return new URL(url).host;
  } catch {
    return "";
  }
}

function sessionMaxAge() {
  const hours = Number(process.env.SESSION_TTL_HOURS);
  return (hours > 0 ? hours : 720) * 3_600;
}

// Продление cookie.
function renewSessionCookie(res: NextResponse, token: string) {
  const domain = process.env.SESSION_COOKIE_DOMAIN || undefined;
  res.cookies.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: cookieSecure(),
    path: "/",
    maxAge: sessionMaxAge(),
    ...(domain ? { domain } : {}),
  });
}

// API только по списку, не по расширению.
function isPublic(pathname: string) {
  if (pathname === "/docket" || pathname === "/api/docket") return true;
  if (isPanelPublic(pathname)) return true;
  if (pathname === "/api" || pathname.startsWith("/api/")) return PUBLIC_API.some((prefix) => matches(pathname, prefix));
  if (matches(pathname, "/uploads")) return false;
  if (STATIC_PREFIXES.some((prefix) => pathname.startsWith(prefix))) return true;
  if (PUBLIC_PAGES.some((prefix) => matches(pathname, prefix))) return true;
  return STATIC_FILE.test(pathname);
}

// Проверка сессии и CSP.
export async function proxy(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  const isApi = pathname === "/api" || pathname.startsWith("/api/");
  const token = req.cookies.get(SESSION_COOKIE)?.value;
  const valid = looksLikeSessionToken(token);

  if (!valid && !isPublic(pathname)) {
    const next = safeNextPath(`${pathname}${search}`);
    const res = isApi
      ? NextResponse.json({ error: "Не авторизован" }, { status: 401 })
      : NextResponse.redirect(new URL(`/auth/login?next=${encodeURIComponent(next)}`, req.url));
    if (token) res.cookies.set(SESSION_COOKIE, "", { ...sessionCookieOptions(0), maxAge: 0 });
    return res;
  }
  if (valid && pathname === "/") {
    return NextResponse.redirect(new URL(DEFAULT_NEXT_PATH, req.url));
  }
  if (pathname === "/docflow/create" && !req.nextUrl.searchParams.get("documentId")) {
    return NextResponse.redirect(new URL("/docflow", req.url));
  }
  if (isApi) {
    const blocked = csrfProblem(req);
    if (blocked) return blocked;
  }
  if (isPanelPublic(pathname)) return NextResponse.next();
  if (isApi || STATIC_PREFIXES.some((prefix) => pathname.startsWith(prefix)) || STATIC_FILE.test(pathname)) return NextResponse.next();

  const nonce = makeNonce();
  const csp = pageCsp(nonce);
  const headers = new Headers(req.headers);
  headers.set(NONCE_HEADER, nonce);
  headers.set("Content-Security-Policy", csp);
  const res = NextResponse.next({ request: { headers } });
  res.headers.set("Content-Security-Policy", csp);
  if (valid && token) renewSessionCookie(res, token);
  return res;
}

export const config = { matcher: ["/((?!_next/static|_next/image).*)"] };
