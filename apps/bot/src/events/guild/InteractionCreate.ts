import { randomUUID } from "node:crypto";
import { Collection, Events, MessageFlags, PermissionsBitField, type Interaction } from "discord.js";
import { Event } from "../../base/Event";
import type { CourtClient } from "../../client/CourtClient";

// Маршрутизация взаимодействий.
export default class InteractionCreate extends Event<Events.InteractionCreate> {
  constructor(client: CourtClient) {
    super(client, { name: Events.InteractionCreate, description: "Обработка взаимодействий" });
  }

  async execute(interaction: Interaction): Promise<void> {
    if (!interaction.isAutocomplete()) void this.journalInteraction(interaction);

    if (interaction.isAutocomplete()) {
      await this.client.commands.get(interaction.commandName)?.autocomplete(interaction);
      return;
    }

    if (interaction.isButton() || interaction.isModalSubmit() || interaction.isStringSelectMenu()) {
      const [prefix, action, ...args] = interaction.customId.split(":");
      const handler = this.client.components.get(`${prefix}:${action}`);
      await handler?.execute(interaction, args, this.client);
      return;
    }

    if (!interaction.isChatInputCommand() || !interaction.inGuild()) return;

    const command = this.client.commands.get(interaction.commandName);
    if (!command) {
      await interaction.reply({ content: "Команда не найдена.", flags: MessageFlags.Ephemeral });
      return;
    }

    if (command.dev && !this.client.isDeveloper(interaction.user.id)) {
      await interaction.reply({ content: "Нет доступа.", flags: MessageFlags.Ephemeral });
      return;
    }

    const context = {
      isDeveloper: this.client.isDeveloper(interaction.user.id),
      isGuildAdmin:
        interaction.memberPermissions?.has(PermissionsBitField.Flags.ManageGuild) ?? false,
    };

    if (command.allowCourtMembers) {
      const inStaff = await this.client.services.servers.isStaffMember(
        interaction.guildId,
        interaction.user.id,
      );

      if (!inStaff && !context.isDeveloper) {
        const role = await this.client.services.servers.resolveRole(
          interaction.guildId,
          interaction.user.id,
          context,
        );

        if (role !== "LEADER" && role !== "DEPUTY_LEADER") {
          await interaction.reply({
            content:
              "Команда доступна тем, кто внесён в состав суда. " +
              "Попросите добавить вас в разделе «Состав».",
            flags: MessageFlags.Ephemeral,
          });
          return;
        }
      }
    } else if (!command.allowStaff) {
      const role = await this.client.services.servers.resolveRole(
        interaction.guildId,
        interaction.user.id,
        context,
      );

      if (role !== "DEVELOPER" && role !== "LEADER" && role !== "DEPUTY_LEADER") {
        await interaction.reply({
          content:
            "Команда доступна только лидеру, заместителю лидера. " +
            "Свои обращения ведите командой `/обращение статус`.",
          flags: MessageFlags.Ephemeral,
        });
        return;
      }
    }

    if (command.requiredScope && !command.allowCourtMembers) {
      const allowed = await this.client.services.servers.hasScope(
        interaction.guildId,
        interaction.user.id,
        command.requiredScope,
        context,
      );

      if (!allowed) {
        await interaction.reply({
          content:
            `Недостаточно прав: нужно право «Управление сервером» либо доступ ${command.requiredScope}, ` +
            "выданный администратором в панели.",
          flags: MessageFlags.Ephemeral,
        });
        return;
      }
    }

    const remaining = this.checkCooldown(command.name, interaction.user.id, command.cooldown);
    if (remaining > 0) {
      await interaction.reply({
        content: `Не так быстро — повторите через ${remaining.toFixed(1)} с.`,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const group = interaction.options.getSubcommandGroup(false);
    const sub = interaction.options.getSubcommand(false);
    const key = [interaction.commandName, group, sub].filter(Boolean).join(".");

    try {
      const subCommand = this.client.subCommands.get(key);
      if (subCommand) await subCommand.execute(interaction);
      else await command.execute(interaction);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const errorId = randomUUID().slice(0, 8);
      this.client.logger.error({ err, command: key || command.name, errorId }, "Ошибка выполнения команды");
      this.client.services.journal.error("Ошибка выполнения команды", {
        command: key || command.name,
        err: message,
        errorId,
        discordUserId: interaction.user.id,
      });

      const content = this.client.isDeveloper(interaction.user.id)
        ? `Команда завершилась ошибкой (код ${errorId}):\n\`\`\`\n${message.slice(0, 1500)}\n\`\`\``
        : `Команда не выполнена из-за внутренней ошибки. Код обращения: \`${errorId}\` — передайте его разработчику.`;
      const payload = { content, flags: MessageFlags.Ephemeral } as const;

      if (interaction.replied || interaction.deferred) await interaction.followUp(payload);
      else await interaction.reply(payload);
    }
  }

  private checkCooldown(commandName: string, userId: string, cooldown: number): number {
    if (!this.client.cooldowns.has(commandName)) {
      this.client.cooldowns.set(commandName, new Collection());
    }
    const timestamps = this.client.cooldowns.get(commandName)!;
    const now = Date.now();
    const expiresAt = (timestamps.get(userId) ?? 0) + cooldown * 1_000;

    if (now < expiresAt) return (expiresAt - now) / 1_000;

    timestamps.set(userId, now);
    setTimeout(() => timestamps.delete(userId), cooldown * 1_000).unref();
    return 0;
  }

  private async journalInteraction(interaction: Interaction): Promise<void> {
    try {
      if (!interaction.inGuild()) return;
      const server = await this.client.services.servers.getByGuildId(interaction.guildId);
      if (!server) return;

      let summary: string;
      let details: Record<string, unknown>;

      if (interaction.isChatInputCommand()) {
        const flatten = (options: readonly { name: string; value?: unknown; options?: readonly unknown[] }[]): string[] =>
          options.flatMap((option) =>
            option.options?.length
              ? [option.name, ...flatten(option.options as never)]
              : [option.value === undefined ? option.name : `${option.name}: ${String(option.value)}`],
          );
        const parts = flatten(interaction.options.data as never);
        summary = `Команда /${interaction.commandName}${parts.length ? ` ${parts.join(", ")}` : ""}`;
        details = { command: interaction.commandName, options: parts };
      } else if (interaction.isButton()) {
        summary = `Нажата кнопка ${interaction.customId}`;
        details = { customId: interaction.customId, messageId: interaction.message.id };
      } else if (interaction.isStringSelectMenu()) {
        summary = `Выбор в списке ${interaction.customId}: ${interaction.values.join(", ")}`;
        details = { customId: interaction.customId, values: interaction.values };
      } else if (interaction.isModalSubmit()) {
        summary = `Отправлено окно ${interaction.customId}`;
        details = { customId: interaction.customId };
      } else {
        summary = `Взаимодействие типа ${interaction.type}`;
        details = { type: interaction.type };
      }

      await this.client.services.audit({
        serverId: server.id,
        actorDiscordId: interaction.user.id,
        actorUsername: interaction.user.username,
        actorGlobalName: interaction.user.globalName,
        actorRole: null,
        isDeveloper: this.client.isDeveloper(interaction.user.id),
        action: "BOT_INTERACTION",
        entity: "discord_interaction",
        entityId: interaction.id,
        summary: summary.slice(0, 500),
        after: { ...details, channelId: interaction.channelId },
      });
    } catch {
      // Не критично.
    }
  }
}
