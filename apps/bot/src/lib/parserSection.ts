import type { AutocompleteInteraction, ChatInputCommandInteraction } from "discord.js";
import type { ParserSectionView } from "../client/services";
import type { CourtClient } from "../client/CourtClient";
import { requireServer } from "./guards";

export async function resolveSection(
  client: CourtClient,
  interaction: ChatInputCommandInteraction,
): Promise<{ serverId: string; section: ParserSectionView } | null> {
  const server = await requireServer(client, interaction);
  if (!server) return null;

  const requested = interaction.options.getString("раздел");
  const section = await client.services.parser.resolve(server.id, requested);

  if (section) return { serverId: server.id, section };

  const all = await client.services.parser.list(server.id);

  if (all.length === 0) {
    await interaction.editReply(
      "Разделы не настроены. Добавьте первый: `/парсер добавить название:Федеральный суд url:<ссылка>`",
    );
    return null;
  }

  await interaction.editReply(
    requested
      ? `Раздел «${requested}» не найден. Доступны: ${all.map((s) => s.name).join(", ")}`
      : `Разделов несколько — укажите нужный в параметре «раздел»: ${all.map((s) => s.name).join(", ")}`,
  );
  return null;
}

export async function autocompleteSections(
  client: CourtClient,
  interaction: AutocompleteInteraction,
): Promise<void> {
  if (!interaction.guildId) {
    await interaction.respond([]);
    return;
  }

  const server = await client.services.servers.getByGuildId(interaction.guildId);
  if (!server) {
    await interaction.respond([]);
    return;
  }

  const query = interaction.options.getFocused().toLowerCase();
  const sections = await client.services.parser.list(server.id);

  await interaction.respond(
    sections
      .filter((s) => s.name.toLowerCase().includes(query))
      .slice(0, 25)
      .map((s) => ({
        name: `${s.name} · ${s.isEnabled ? "включён" : "выключен"} · дел ${s.casesCount}`,
        value: s.id,
      })),
  );
}
