import { parseDiscordIdList } from "@court/shared/rules";

// Настройки сайта.
export function siteUrl() {
  return (process.env.SITE_PUBLIC_URL || "http://localhost:3100").replace(/\/+$/, "");
}

export function oauthRedirectUri() {
  return process.env.SITE_OAUTH_REDIRECT_URI || `${siteUrl()}/api/auth/discord/callback`;
}

export function discordClient() {
  return { clientId: process.env.DISCORD_CLIENT_ID || "", clientSecret: process.env.DISCORD_CLIENT_SECRET || "" };
}

export function calendarPublicUrl() {
  return (process.env.CALENDAR_PUBLIC_URL || "").replace(/\/+$/, "");
}

export function panelUrl() {
  return (process.env.PUBLIC_WEB_URL || "").replace(/\/+$/, "");
}

export function cookieSecure() {
  if (process.env.SITE_COOKIE_SECURE === "true") return true;
  if (process.env.SITE_COOKIE_SECURE === "false") return false;
  return siteUrl().startsWith("https://");
}

export function developerDiscordIds() {
  return new Set(parseDiscordIdList(process.env.SYSTEM_ADMIN_DISCORD_IDS));
}
