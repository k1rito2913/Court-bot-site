import { strict as assert } from "node:assert";
import { it } from "node:test";
import { ComponentType, type Message } from "discord.js";
import type { CourtClient } from "../src/client/CourtClient";
import MessageDelete from "../src/events/guild/MessageDelete";

it("журнал удаления читает вводную строку и заголовок карточки Components V2", async () => {
  const logged: unknown[] = [];
  const client = {
    user: { id: "bot" },
    guilds: { cache: new Map() },
    services: {
      servers: { getByGuildId: async () => ({ id: "server" }) },
      artifacts: { markMessageMissing: async () => 1 },
      sync: { messageDeleted: async () => true },
      audit: async (value: { after: unknown }) => logged.push(value.after),
    },
  } as unknown as CourtClient;
  await new MessageDelete(client).execute({
    id: "message", guildId: "guild", channelId: "channel", author: { id: "bot" },
    content: "", embeds: [], components: [
      { type: ComponentType.TextDisplay, content: "Назначение" },
      { type: ComponentType.Container, components: [
        { type: ComponentType.TextDisplay, content: "## [Обращение](https://forum.example)\nСтатус" },
      ] },
    ],
  } as unknown as Message);
  assert.deepEqual(logged, [{
    channelId: "channel", messageId: "message", executorDiscordId: null,
    content: "Назначение", embedTitles: ["Обращение"],
  }]);
});
