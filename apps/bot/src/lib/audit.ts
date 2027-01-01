import type { PrismaClient } from "@court/db";
import type { AccessRole } from "@court/core";

// Журнал действий через бота.
export async function auditFromBot(
  prisma: PrismaClient,
  input: {
    serverId: string;
    actorDiscordId: string | null;
    actorUsername?: string | null;
    actorGlobalName?: string | null;
    actorRole: AccessRole | null;
    isDeveloper: boolean;
    action: string;
    entity: string;
    entityId?: string | null;
    summary: string;
    before?: unknown;
    after?: unknown;
  },
): Promise<void> {
  try {
    let actorId: string | null = null;
    if (input.actorDiscordId) {
      const actor = await prisma.user.upsert({
        where: { discordUserId: input.actorDiscordId },
        update: {
          ...(input.actorUsername ? { username: input.actorUsername } : {}),
          ...(input.actorGlobalName !== undefined ? { globalName: input.actorGlobalName ?? null } : {}),
        },
        create: {
          discordUserId: input.actorDiscordId,
          username: input.actorUsername ?? input.actorDiscordId,
          globalName: input.actorGlobalName ?? null,
          isDeveloper: input.isDeveloper,
        },
        select: { id: true },
      });
      actorId = actor.id;
    }

    await prisma.auditLog.create({
      data: {
        serverId: input.serverId,
        actorId,
        action: input.action,
        entity: input.entity,
        entityId: input.entityId ?? null,
        summary: input.summary,
        actorRole: input.actorRole,
        origin: "bot",
        before:
          input.before === undefined || input.before === null
            ? undefined
            : (JSON.parse(JSON.stringify(input.before)) as never),
        after:
          input.after === undefined || input.after === null
            ? undefined
            : (JSON.parse(JSON.stringify(input.after)) as never),
      },
    });
  } catch {
    // Не критично.
  }
}

export async function auditCommand(
  client: import("../client/CourtClient").CourtClient,
  interaction: import("discord.js").ChatInputCommandInteraction,
  serverId: string,
  entry: { action: string; entity: string; entityId?: string | null; summary: string; before?: unknown; after?: unknown },
): Promise<void> {
  try {
    const isDeveloper = client.isDeveloper(interaction.user.id);
    const role = interaction.guildId
      ? await client.services.servers
          .resolveRole(interaction.guildId, interaction.user.id, {
            isDeveloper,
            isGuildAdmin: interaction.memberPermissions?.has("ManageGuild") ?? false,
          })
          .catch(() => null)
      : null;
    await client.services.audit({
      serverId,
      actorDiscordId: interaction.user.id,
      actorUsername: interaction.user.username,
      actorGlobalName: interaction.user.globalName,
      actorRole: role,
      isDeveloper,
      action: entry.action,
      entity: entry.entity,
      entityId: entry.entityId ?? null,
      summary: entry.summary.slice(0, 500),
      before: entry.before,
      after: entry.after,
    });
  } catch {
    // Не критично.
  }
}

export function channelLabel(interaction: import("discord.js").ChatInputCommandInteraction, channelId: string | null | undefined): string {
  if (!channelId) return "—";
  const channel = interaction.guild?.channels.cache.get(channelId);
  return channel ? `#${channel.name}` : `канал ${channelId}`;
}
