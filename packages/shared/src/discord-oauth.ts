import { AppError } from "./errors";

// Вход через Discord.
export interface DiscordProfile {
  id: string;
  username: string;
  globalName: string | null;
  avatarUrl: string | null;
}

export interface DiscordOAuthConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}

const DISCORD_API = "https://discord.com/api/v10";

export function discordAuthorizeUrl(config: Pick<DiscordOAuthConfig, "clientId" | "redirectUri">, state: string): string {
  const params = new URLSearchParams({
    client_id: config.clientId,
    response_type: "code",
    redirect_uri: config.redirectUri,
    scope: "identify",
    state,
  });
  return `https://discord.com/oauth2/authorize?${params.toString()}`;
}

export async function exchangeDiscordCode(config: DiscordOAuthConfig, code: string): Promise<string> {
  let response: Response;
  try {
    response = await fetch(`${DISCORD_API}/oauth2/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: config.clientId,
        client_secret: config.clientSecret,
        grant_type: "authorization_code",
        code,
        redirect_uri: config.redirectUri,
      }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new AppError("Discord не отвечает — попробуйте войти ещё раз", "OAUTH_FAILED", 502);
  }

  if (!response.ok) {
    throw new AppError(`Discord отклонил код авторизации (${response.status}). Проверьте Redirect URI в Developer Portal`, "OAUTH_FAILED", 401);
  }

  const data = (await response.json().catch(() => ({}))) as { access_token?: string };
  if (!data.access_token) throw new AppError("Discord не вернул токен", "OAUTH_FAILED", 401);
  return data.access_token;
}

export async function fetchDiscordProfile(accessToken: string): Promise<DiscordProfile> {
  let response: Response;
  try {
    response = await fetch(`${DISCORD_API}/users/@me`, {
      headers: { authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new AppError("Не удалось получить профиль Discord", "OAUTH_FAILED", 502);
  }
  if (!response.ok) throw new AppError(`Не удалось получить профиль Discord (${response.status})`, "OAUTH_FAILED", 502);

  const user = (await response.json()) as { id: string; username: string; global_name: string | null; avatar: string | null };
  return {
    id: user.id,
    username: user.username,
    globalName: user.global_name,
    avatarUrl: user.avatar ? `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png` : null,
  };
}

export async function discordProfileFromCode(config: DiscordOAuthConfig, code: string): Promise<DiscordProfile> {
  return fetchDiscordProfile(await exchangeDiscordCode(config, code));
}
