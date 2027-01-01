import { strict as assert } from "node:assert";
import { it } from "node:test";
import { MessageFlags, type ChatInputCommandInteraction, type InteractionEditReplyOptions } from "discord.js";
import Staff from "../src/commands/staff/Staff";
import type { CourtClient } from "../src/client/CourtClient";

it("/состав ставит флаг Components V2 только при отправке готового ответа", async () => {
  const client = { services: {
    servers: { getByGuildId: async () => ({ id: "server" }) },
    staff: { listPositions: async () => [] },
  } } as unknown as CourtClient;
  const replies: InteractionEditReplyOptions[] = [];
  const interaction = {
    guildId: "guild",
    deferReply: async (options?: unknown) => assert.equal(options, undefined),
    editReply: async (options: InteractionEditReplyOptions) => replies.push(options),
  } as unknown as ChatInputCommandInteraction;
  await new Staff(client).execute(interaction);
  assert.equal(replies.length, 1);
  assert.equal(replies[0]?.flags, MessageFlags.IsComponentsV2);
  assert.deepEqual(replies[0]?.allowedMentions, { parse: [] });
  assert.equal(replies[0]?.components?.length, 1);
  assert.match(JSON.stringify(replies[0]?.components), /Кадровый состав/);
  assert.equal(replies[0]?.embeds, undefined);
  assert.equal(replies[0]?.content, undefined);
});
