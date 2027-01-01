import { randomBytes } from "node:crypto";
import { discordAuthorizeUrl, exchangeDiscordCode, fetchDiscordProfile, type DiscordProfile } from "@court/shared";

export type { DiscordProfile };

// Вход через Discord.
export class DiscordOAuth {
  constructor(
    private readonly config: { clientId: string; clientSecret: string; redirectUri: string },
  ) {}

  get isConfigured(): boolean {
    return Boolean(this.config.clientId && this.config.clientSecret && this.config.redirectUri);
  }

  createState(): string {
    return randomBytes(16).toString("base64url");
  }

  authorizeUrl(state: string): string {
    return discordAuthorizeUrl(this.config, state);
  }

  exchangeCode(code: string): Promise<string> {
    return exchangeDiscordCode(this.config, code);
  }

  fetchProfile(accessToken: string): Promise<DiscordProfile> {
    return fetchDiscordProfile(accessToken);
  }
}
