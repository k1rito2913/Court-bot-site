import {
  AuditLogEvent,
  ComponentType,
  Events,
  type Message,
  type PartialMessage,
  type User,
} from "discord.js";
import { Event } from "../../base/Event";
import type { CourtClient } from "../../client/CourtClient";

// Удалённые сообщения бота.
export default class MessageDelete extends Event<Events.MessageDelete> {
  constructor(client: CourtClient) {
    super(client, { name: Events.MessageDelete, description: "Восстановление удалённых сообщений" });
  }

  async execute(message: Message | PartialMessage): Promise<void> {
    if (!message.guildId) return;
    if (message.author && message.author.id !== this.client.user?.id) return;

    const server = await this.client.services.servers.getByGuildId(message.guildId);
    if (!server) return;

    const marked = await this.client.services.artifacts.markMessageMissing(message.id).catch(() => 0);
    const handled = await this.client.services.sync.messageDeleted(server.id, message.id);

    if (handled || marked > 0 || message.author?.id === this.client.user?.id) {
      void this.journalDeletion(server.id, message);
    }

    if (handled) return;

    const forgotten = await this.client.services.caseCards.forgetEmbedByMessage(message.id);
    if (forgotten) {
      await this.client.services.caseCards.suppressCard(forgotten.caseId);
      this.client.logger.info(
        { caseId: forgotten.caseId },
        "Карточка обращения удалена — вернуть её можно в разделе «Аудит» → «Объекты Discord»",
      );
    }
  }

  private async journalDeletion(serverId: string, message: Message | PartialMessage): Promise<void> {
    try {
      const botId = this.client.user?.id;
      const guild = message.guildId ? this.client.guilds.cache.get(message.guildId) : undefined;
      let executor: User | null = null;

      if (guild && botId) {
        for (const delayMs of [800, 2_000]) {
          await new Promise((resolve) => setTimeout(resolve, delayMs));
          try {
            const logs = await guild.fetchAuditLogs({ type: AuditLogEvent.MessageDelete, limit: 20 });
            const entry = [...logs.entries.values()].find((item) => {
              const channel = (item.extra as { channel?: { id?: string } } | null)?.channel;
              return (
                item.targetId === botId &&
                channel?.id === message.channelId &&
                Date.now() - item.createdTimestamp < 10 * 60_000
              );
            });
            if (entry?.executor) {
              executor = entry.executor as User;
              break;
            }
          } catch {
            break;
          }
        }
      }

      const channelName =
        message.channel && "name" in message.channel && message.channel.name ? `#${message.channel.name}` : null;
      const who = executor
        ? `${executor.globalName ?? executor.username} (${executor.username}, ${executor.id})`
        : "исполнитель не определён — Discord не записал удаление в журнал аудита";

      // В Components V2 вводная строка и заголовки находятся в Text Display.
      const components = message.components ?? [];
      const lead = components.find((part) => part.type === ComponentType.TextDisplay);
      const titles = (message.embeds ?? []).map((embed) => embed.title).filter(Boolean);
      for (const component of components) {
        if (component.type !== ComponentType.Container) continue;
        const first = component.components[0];
        if (first?.type !== ComponentType.TextDisplay) continue;
        const title = first.content.match(/^#{1,3} ([^\n]+)/)?.[1];
        if (title) titles.push(title.replace(/^\[(.*)\]\(.*\)$/, "$1"));
      }

      await this.client.services.audit({
        serverId,
        actorDiscordId: executor?.id ?? null,
        actorUsername: executor?.username ?? null,
        actorGlobalName: executor?.globalName ?? null,
        actorRole: null,
        isDeveloper: false,
        action: "BOT_MESSAGE_DELETED",
        entity: "discord_message",
        entityId: message.id,
        summary: `Удалено сообщение бота${channelName ? ` в ${channelName}` : ""}. Кто: ${who}.`,
        after: {
          channelId: message.channelId,
          messageId: message.id,
          executorDiscordId: executor?.id ?? null,
          content: (message.content || lead?.content)?.slice(0, 500) || null,
          embedTitles: titles,
        },
      });
    } catch {
      // Не критично.
    }
  }
}
