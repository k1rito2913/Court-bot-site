import { REST } from "@discordjs/rest";
import { Routes } from "discord.js";
import type { Logger } from "@court/shared";

export interface DiscordDirectory {
  channels: { id: string; name: string; category: string | null; isForum: boolean }[];
  categories: { id: string; name: string }[];
  roles: { id: string; name: string; color: string }[];
}

export interface DirectoryMember {
  discordUserId: string;
  username: string;
  nickname: string | null;
  globalName: string | null;
  avatarUrl: string | null;
  isBot: boolean;
}

const TEXT_CHANNEL_TYPES = new Set([0, 5, 15, 16]);
const FORUM_CHANNEL_TYPES = new Set([15, 16]);
const CATEGORY_TYPE = 4;

// Справочник сервера.
export class DiscordDirectoryClient {
  private readonly rest: REST;
  private readonly membersCache = new Map<string, { at: number; members: DirectoryMember[] }>();

  constructor(
    token: string,
    private readonly logger: Logger,
  ) {
    this.rest = new REST({ version: "10", timeout: 10_000 }).setToken(token);
  }

  async fetchUser(discordUserId: string): Promise<DirectoryMember | null> {
    try {
      const user = (await this.rest.get(Routes.user(discordUserId))) as RawMember["user"];

      return {
        discordUserId: user.id,
        username: user.username,
        nickname: null,
        globalName: user.global_name ?? null,
        avatarUrl: avatarUrl(user),
        isBot: Boolean(user.bot),
      };
    } catch (err) {
      this.logger.warn(
        { discordUserId, err: String(err) },
        "Не удалось получить профиль пользователя Discord",
      );
      return null;
    }
  }

  async searchByUsername(guildId: string, query: string): Promise<DirectoryMember[]> {
    const needle = query.trim().toLowerCase().replace(/^@/, "");
    if (needle.length < 2) return [];

    try {
      const found = (await this.rest.get(Routes.guildMembersSearch(guildId), {
        query: new URLSearchParams({ query: needle, limit: "10" }),
      })) as RawMember[];

      return found
        .filter((m) => !m.user.bot)
        .map((m) => ({
          discordUserId: m.user.id,
          username: m.user.username,
          nickname: m.nick ?? null,
          globalName: m.user.global_name ?? null,
          avatarUrl: avatarUrl(m.user),
          isBot: false,
        }));
    } catch (err) {
      this.logger.warn({ guildId, err: String(err) }, "Поиск по имени не удался");
      return [];
    }
  }

  async channelGuildId(channelId: string): Promise<string | null> {
    try {
      const channel = (await this.rest.get(Routes.channel(channelId))) as { guild_id?: string };
      return channel.guild_id ?? null;
    } catch (err) {
      this.logger.warn({ channelId, err: String(err) }, "Не удалось определить сервер канала");
      return null;
    }
  }

  // Нужен Server Members Intent.
  async listMembers(guildId: string): Promise<DirectoryMember[]> {
    const cached = this.membersCache.get(guildId);
    if (cached && Date.now() - cached.at < 60_000) return cached.members;
    let members: DirectoryMember[] = [];
    try {
      const found = (await this.rest.get(Routes.guildMembers(guildId), {
        query: new URLSearchParams({ limit: "1000" }),
      })) as RawMember[];
      members = found
        .filter((m) => !m.user.bot)
        .map((m) => ({
          discordUserId: m.user.id,
          username: m.user.username,
          nickname: m.nick ?? null,
          globalName: m.user.global_name ?? null,
          avatarUrl: avatarUrl(m.user),
          isBot: false,
        }));
    } catch (err) {
      this.logger.warn({ guildId, err: String(err) }, "Не удалось получить участников сервера");
    }
    this.membersCache.set(guildId, { at: Date.now(), members });
    return members;
  }

  async directory(guildId: string): Promise<DiscordDirectory> {
    try {
      const [channels, roles] = await Promise.all([
        this.rest.get(Routes.guildChannels(guildId)) as Promise<RawChannel[]>,
        this.rest.get(Routes.guildRoles(guildId)) as Promise<RawRole[]>,
      ]);

      const categories = new Map(
        channels.filter((c) => c.type === CATEGORY_TYPE).map((c) => [c.id, c.name]),
      );

      return {
        categories: [...categories].map(([id, name]) => ({ id, name })),
        channels: channels
          .filter((c) => TEXT_CHANNEL_TYPES.has(c.type))
          .sort((a, b) => (a.position ?? 0) - (b.position ?? 0))
          .map((c) => ({
            id: c.id,
            name: c.name,
            category: c.parent_id ? (categories.get(c.parent_id) ?? null) : null,
            isForum: FORUM_CHANNEL_TYPES.has(c.type),
          })),
        roles: roles
          .filter((r) => r.id !== guildId)
          .sort((a, b) => b.position - a.position)
          .map((r) => ({
            id: r.id,
            name: r.name,
            color: r.color.toString(16).padStart(6, "0"),
          })),
      };
    } catch (err) {
      this.logger.warn({ guildId, err: String(err) }, "Не удалось получить каналы и роли сервера");
      return { channels: [], categories: [], roles: [] };
    }
  }
}

interface RawChannel {
  id: string;
  name: string;
  type: number;
  position?: number;
  parent_id?: string | null;
}

interface RawRole {
  id: string;
  name: string;
  color: number;
  position: number;
}

function avatarUrl(user: { id: string; avatar?: string | null }): string {
  if (user.avatar) {
    return `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png?size=128`;
  }
  return defaultAvatarUrl(user.id);
}

export function defaultAvatarUrl(discordUserId: string): string {
  const index = Number((BigInt(discordUserId) >> 22n) % 6n);
  return `https://cdn.discordapp.com/embed/avatars/${index}.png`;
}

interface RawMember {
  nick?: string | null;
  user: {
    id: string;
    username: string;
    global_name?: string | null;
    avatar?: string | null;
    bot?: boolean;
  };
}
