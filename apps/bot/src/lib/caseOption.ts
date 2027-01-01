import type { ChatInputCommandInteraction } from "discord.js";
import type { CaseCardView } from "@court/core";
import type { CourtClient } from "../client/CourtClient";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function resolveCaseOption(
  client: CourtClient,
  interaction: ChatInputCommandInteraction,
  serverId: string,
): Promise<CaseCardView | null> {
  const raw = interaction.options.getString("обращение", true).trim();

  if (UUID.test(raw)) {
    const found = await client.services.caseAdmin.findById(serverId, raw);
    if (found) return found;

    await interaction.editReply("Обращение не найдено на этом сервере.");
    return null;
  }

  const matches = await client.services.caseAdmin.search(serverId, raw, 5);

  if (matches.length === 0) {
    await interaction.editReply(
      `По запросу «${raw}» обращений не найдено. Выберите тему из подсказок.`,
    );
    return null;
  }

  if (matches.length > 1) {
    const list = matches.map((m) => `• ${m.title}`).join("\n");
    await interaction.editReply(
      `По запросу «${raw}» подходит несколько обращений — уточните и выберите из подсказок:\n${list}`,
    );
    return null;
  }

  return client.services.caseAdmin.findById(serverId, matches[0]!.caseId);
}
