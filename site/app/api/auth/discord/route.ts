import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { discordAuthorizeUrl } from "@court/shared/discord-oauth";
import { cookieSecure, discordClient, oauthRedirectUri, siteUrl } from "@/lib/env";
import { rateLimit } from "@/lib/rate-limit";
import { safeNextPath } from "@/lib/safe-url";

export const dynamic = "force-dynamic";
const OAUTH_STATE_COOKIE = "sa_oauth_state";

// Вход через Discord.
export async function GET(req: Request) {
  const limited = rateLimit(req, "auth", "discord-start");
  if (limited) return limited;
  const { clientId, clientSecret } = discordClient();
  if (!clientId || !clientSecret) {
    return NextResponse.redirect(new URL("/auth/login?error=" + encodeURIComponent("Вход через Discord не настроен: нет DISCORD_CLIENT_ID / DISCORD_CLIENT_SECRET"), siteUrl()));
  }
  const next = safeNextPath(new URL(req.url).searchParams.get("next"));
  const state = crypto.randomBytes(24).toString("base64url");
  const res = NextResponse.redirect(discordAuthorizeUrl({ clientId, redirectUri: oauthRedirectUri() }, state));
  res.cookies.set(OAUTH_STATE_COOKIE, `${state}.${Buffer.from(next).toString("base64url")}`, {
    httpOnly: true,
    sameSite: "lax",
    path: "/api/auth/discord",
    maxAge: 600,
    secure: cookieSecure(),
  });
  return res;
}
