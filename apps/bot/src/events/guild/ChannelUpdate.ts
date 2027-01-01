import {
  AuditLogEvent,
  ChannelType,
  Events,
  PermissionFlagsBits,
  type Channel,
  type Guild,
  type GuildAuditLogsEntry,
} from "discord.js";
import { channelsToRestore, type ChannelChange } from "@court/core";
import { Event } from "../../base/Event";
import type { CourtClient } from "../../client/CourtClient";

// Перемещение каналов.
export default class ChannelUpdate extends Event<Events.ChannelUpdate> {
  private readonly recent = new Map<string, number>();
  private readonly restoring = new Map<string, { parentId: string | null; position: number }>();
  private readonly batches = new Map<string, { changes: ChannelChange[]; timer: NodeJS.Timeout; done: Promise<Set<string>>; resolve: (ids: Set<string>) => void }>();

  constructor(client: CourtClient) {
    super(client, { name: Events.ChannelUpdate, description: "Аудит перемещения Discord-каналов" });
  }

  async execute(oldChannel: Channel, newChannel: Channel): Promise<void> {
    if (!isGuildChannel(oldChannel) || !isGuildChannel(newChannel)) return;
    if (oldChannel.guildId !== newChannel.guildId) return;

    const parentChanged = oldChannel.parentId !== newChannel.parentId;
    const positionChanged = oldChannel.rawPosition !== newChannel.rawPosition;
    if (!parentChanged && !positionChanged) return;

    const server = await this.client.services.servers.getByGuildId(newChannel.guildId);
    if (!server) return;

    const reverted = await this.restoreLockedChannel(server, oldChannel, newChannel);

    const dedupeKey = `${newChannel.guildId}:${newChannel.id}:${newChannel.parentId ?? "root"}:${newChannel.rawPosition}`;
    const now = Date.now();
    const previous = this.recent.get(dedupeKey);
    if (previous && now - previous < 3_000) return;
    this.recent.set(dedupeKey, now);
    setTimeout(() => {
      const value = this.recent.get(dedupeKey);
      if (value === now) this.recent.delete(dedupeKey);
    }, 3_500).unref();

    const guild = newChannel.guild;
    const entry = await this.findChannelAuditEntry(guild, newChannel.id);
    const executor = entry?.executor ?? null;

    if (executor?.id && executor.id === this.client.user?.id) return;

    const actorName = executor?.globalName ?? executor?.username ?? null;
    const actorDiscordId = executor?.id ?? null;
    const actorRole = executor
      ? await this.resolveActorRole(guild, executor.id)
      : null;

    const beforeCategory = oldChannel.parent?.name ?? "Без категории";
    const afterCategory = newChannel.parent?.name ?? "Без категории";
    const positionText = positionChanged
      ? `позиция ${oldChannel.rawPosition} → ${newChannel.rawPosition}`
      : "позиция не изменялась";
    const categoryText = parentChanged
      ? `категория «${beforeCategory}» → «${afterCategory}»`
      : "категория не изменялась";
    const actorText = actorName
      ? `${actorName} (${executor!.id})`
      : executor
        ? `пользователь ${executor.id}`
        : "исполнитель не определён";

    await this.client.services.audit({
      serverId: server.id,
      actorDiscordId,
      actorUsername: executor?.username ?? null,
      actorGlobalName: executor?.globalName ?? null,
      actorRole,
      isDeveloper: false,
      action: "CHANNEL_MOVED",
      entity: "channel",
      entityId: newChannel.id,
      summary:
        `Канал #${newChannel.name} перемещён: ${categoryText}; ${positionText}. Кто: ${actorText}.` +
        (reverted ? " Категория закрыта для перемещений — канал возвращён на прежнее место." : ""),
      before: {
        channelId: oldChannel.id,
        channelName: oldChannel.name,
        channelType: oldChannel.type,
        parentId: oldChannel.parentId,
        parentName: beforeCategory,
        position: oldChannel.rawPosition,
      },
      after: {
        channelId: newChannel.id,
        channelName: newChannel.name,
        channelType: newChannel.type,
        parentId: newChannel.parentId,
        parentName: afterCategory,
        position: newChannel.rawPosition,
        executorDiscordId: executor?.id ?? null,
        executorName: actorName,
        auditLogId: entry?.id ?? null,
        reverted,
      },
    });
  }

  private async restoreLockedChannel(
    server: { channelMoveLock: boolean; lockedCategoryIds: string[] },
    oldChannel: PositionedGuildChannel,
    newChannel: PositionedGuildChannel,
  ): Promise<boolean> {
    const own = this.restoring.get(newChannel.id);
    if (own && own.parentId === newChannel.parentId && own.position === newChannel.rawPosition) {
      this.restoring.delete(newChannel.id);
      return false;
    }
    if (!server.channelMoveLock || server.lockedCategoryIds.length === 0) return false;

    const guildId = newChannel.guildId;
    let batch = this.batches.get(guildId);
    if (!batch) {
      let resolve!: (ids: Set<string>) => void;
      const done = new Promise<Set<string>>((r) => (resolve = r));
      batch = { changes: [], timer: setTimeout(() => undefined, 0), done, resolve };
      this.batches.set(guildId, batch);
    }
    const current = batch;
    const earlier = current.changes.find((c) => c.channelId === newChannel.id);
    if (earlier) {
      earlier.afterParentId = newChannel.parentId;
      earlier.afterPosition = newChannel.rawPosition;
    } else {
      current.changes.push({
        channelId: newChannel.id,
        beforeParentId: oldChannel.parentId,
        afterParentId: newChannel.parentId,
        beforePosition: oldChannel.rawPosition,
        afterPosition: newChannel.rawPosition,
        group: sortGroup(newChannel),
      });
    }
    clearTimeout(current.timer);
    current.timer = setTimeout(() => {
      this.batches.delete(guildId);
      void this.restoreBatch(server, newChannel.guild, current.changes).then(current.resolve, () => current.resolve(new Set()));
    }, 800);

    return (await current.done).has(newChannel.id);
  }

  private async restoreBatch(
    server: { channelMoveLock: boolean; lockedCategoryIds: string[] },
    guild: Guild,
    changes: ChannelChange[],
  ): Promise<Set<string>> {
    const snapshot = [...guild.channels.cache.values()].filter(isGuildChannel).map((c) => ({
      id: c.id,
      parentId: c.parentId,
      position: c.rawPosition,
      group: sortGroup(c),
    }));
    const ids = channelsToRestore(server, changes, snapshot);
    if (ids.length === 0) return new Set();

    const targets = ids.map((id) => {
      const change = changes.find((c) => c.channelId === id)!;
      return {
        channel: id,
        parent: change.beforeParentId,
        position: change.beforePosition,
        parentChanged: change.beforeParentId !== change.afterParentId,
      };
    });
    for (const target of targets) {
      const place = { parentId: target.parent, position: target.position };
      this.restoring.set(target.channel, place);
      setTimeout(() => {
        if (this.restoring.get(target.channel) === place) this.restoring.delete(target.channel);
      }, 15_000).unref();
    }

    try {
      for (const target of targets.filter((t) => t.parentChanged)) {
        await guild.channels.setPositions([{ channel: target.channel, parent: target.parent, position: target.position }]);
      }
      const positionsOnly = targets.filter((t) => !t.parentChanged).map((t) => ({ channel: t.channel, position: t.position }));
      if (positionsOnly.length) await guild.channels.setPositions(positionsOnly);
      this.client.logger.info(
        { guildId: guild.id, channels: targets.map(({ channel, parent, position }) => ({ channel, parent, position })) },
        "Каналы возвращены на прежние места: категория закрыта для перемещений",
      );
      return new Set(ids);
    } catch (err) {
      for (const target of targets) this.restoring.delete(target.channel);
      this.client.logger.warn({ guildId: guild.id, channels: ids, err: String(err) }, "Не удалось вернуть каналы на место");
      return new Set();
    }
  }

  private async findChannelAuditEntry(
    guild: Guild,
    channelId: string,
  ): Promise<GuildAuditLogsEntry<AuditLogEvent.ChannelUpdate> | null> {
    const me = guild.members.me;
    if (me && !me.permissions.has(PermissionFlagsBits.ViewAuditLog)) {
      this.warnNoAuditAccess(guild.id);
      return null;
    }
    this.noAuditAccess.delete(guild.id);

    for (const delayMs of [0, 250, 500]) {
      if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));

      try {
        const logs = await guild.fetchAuditLogs({
          type: AuditLogEvent.ChannelUpdate,
          limit: 25,
        });

        // logs.entries - Collection, не массив.
        const candidates = [...logs.entries.values()].filter((entry) => {
          if (entry.targetId !== channelId) return false;
          const age = Date.now() - entry.createdTimestamp;
          return age >= -1_000 && age <= 10_000;
        });

        const matching = candidates.sort((a, b) => b.createdTimestamp - a.createdTimestamp)[0];
        if (matching) return matching;
      } catch (err) {
        const code = (err as { code?: unknown } | null)?.code;
        if (code === 50013 || code === 50001) {
          this.warnNoAuditAccess(guild.id);
          return null;
        }
        this.client.logger.debug(
          { guildId: guild.id, channelId, err },
          "Не удалось получить Audit Log перемещения канала",
        );
      }
    }

    return null;
  }

  private readonly noAuditAccess = new Set<string>();

  private warnNoAuditAccess(guildId: string): void {
    if (this.noAuditAccess.has(guildId)) return;
    this.noAuditAccess.add(guildId);
    this.client.logger.warn(
      { guildId },
      "У бота нет права «Просмотр журнала аудита» (View Audit Log) на сервере — исполнитель перемещения каналов не определяется",
    );
  }

  private async resolveActorRole(
    guild: Guild,
    discordUserId: string,
  ): Promise<import("@court/core").AccessRole | null> {
    try {
      const member = await guild.members.fetch(discordUserId);
      return this.client.services.servers.resolveRole(guild.id, discordUserId, {
        isDeveloper: this.client.isDeveloper(discordUserId),
        isGuildAdmin: member.permissions.has("ManageGuild"),
      });
    } catch {
      return null;
    }
  }
}

type PositionedGuildChannel = Extract<Channel, { guildId: string; rawPosition: number }>;

function isGuildChannel(channel: Channel): channel is PositionedGuildChannel {
  return "guildId" in channel && typeof channel.guildId === "string" && "rawPosition" in channel;
}

function sortGroup(channel: PositionedGuildChannel): string {
  if (channel.type === ChannelType.GuildCategory) return "category";
  if (channel.type === ChannelType.GuildVoice || channel.type === ChannelType.GuildStageVoice) return "voice";
  return "text";
}
