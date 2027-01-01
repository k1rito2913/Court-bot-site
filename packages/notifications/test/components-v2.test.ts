import { strict as assert } from "node:assert";
import { it } from "node:test";
import { ContainerBuilder, MessageFlags, TextDisplayBuilder } from "discord.js";
import { DiscordRestDelivery, type MessageComponents } from "../src/delivery";
import { restorableBody } from "../src/recovery-client";
import { componentMessage } from "../src/message-components";

const card = (value: string) => new ContainerBuilder().addTextDisplayComponents(new TextDisplayBuilder().setContent(value));
const lead = "<@&123456789012345678> <@987654321098765432>";
const actions: MessageComponents = [{ type: 1, components: [{ type: 2, style: 1, label: "Принять", custom_id: "approve" }] }];
const first = card("Назначение <@111111111111111111>");
const second = card("Дело");

function capture(previous: unknown = {}) {
  const delivery = new DiscordRestDelivery("test");
  const calls: Record<string, unknown>[] = [];
  const save = async (_route: string, { body }: { body: Record<string, unknown> }) => {
    calls.push(body);
    return { id: "1" };
  };
  Object.assign(delivery, { rest: { get: async () => structuredClone(previous), post: save, patch: save } });
  return { delivery, calls };
}

it("канал и форум получают Components V2, уведомления разрешены только для вводной строки", async () => {
  const { delivery, calls } = capture();
  await delivery.send("1", first, lead, actions, { replyToMessageId: "2", idempotencyKey: "test" });
  await delivery.sendToForum("1", "Дело", first, lead, actions);
  const payload = {
    flags: MessageFlags.IsComponentsV2,
    components: [{ type: 10, content: lead }, first.toJSON(), ...actions],
    allowed_mentions: { parse: [], users: ["987654321098765432"], roles: ["123456789012345678"] },
  };
  assert.deepEqual(calls[1], { name: "Дело", message: payload });
  assert.equal(typeof calls[0]?.nonce, "string");
  assert.deepEqual(calls[0], { ...payload, nonce: calls[0]?.nonce, enforce_nonce: true,
    message_reference: { message_id: "2", fail_if_not_exists: false } });
});

it("общая длина всех карточек и строки упоминаний не превышает 4000", () => {
  const long = card("я".repeat(3000));
  const { components } = componentMessage([long, long], lead);
  const text = JSON.stringify(components).match(/я+/g)!;
  assert.equal(text.length, 2);
  assert.ok(text.join("").length + 2 + lead.length <= 4000);
  assert.deepEqual(long.toJSON().components[0], { type: 10, content: "я".repeat(3000) });
});

it("обновление и удаление второй карточки сохраняют вводную строку, первую карточку и кнопки", async () => {
  const before = componentMessage([first, second], lead, actions);
  const { delivery, calls } = capture(before);
  const changed = card("Назначено заседание");
  await delivery.replaceEmbed("1", "2", 1, changed);
  await delivery.trimEmbeds("1", "2", 1);
  const prefix = [{ type: 10, content: lead }, first.toJSON()];
  assert.deepEqual(calls[0]?.components, [...prefix, changed.toJSON(), ...actions]);
  assert.deepEqual(calls[1]?.components, [...prefix, ...actions]);
  assert.deepEqual(restorableBody({ ...before, nonce: "x", enforce_nonce: true }), before);
});

it("при редактировании старых сообщений очищает поля Discord и сохраняет ссылку при восстановлении", async () => {
  const older = { content: lead, embeds: [{ title: "Заявка", url: "https://example.com", description: "Описание" },
    { title: "Прежний статус" }], components: actions };
  const { delivery, calls } = capture(older);
  await delivery.replaceEmbed("1", "2", 1, second);
  await delivery.edit("1", "2", second, actions);
  await delivery.replaceWithEmbed("1", "2", second);
  await delivery.rewrite("1", "2", [first, second], lead);
  assert.equal(calls.length, 4);
  for (const body of calls) {
    assert.equal(body.flags, MessageFlags.IsComponentsV2);
    assert.deepEqual(body.embeds, []);
    assert.equal(body.content, null);
    assert.deepEqual(body.allowed_mentions, { parse: [] });
  }
  const restored = restorableBody(older);
  assert.ok(!("embeds" in restored || "content" in restored));
  const components = restored.components as MessageComponents;
  assert.ok(JSON.stringify(components).includes("[Заявка](https://example.com)"));
  assert.deepEqual(calls[0]?.components, [...components.slice(0, 2), second.toJSON(), ...actions]);
  assert.deepEqual(calls[1]?.components, [second.toJSON(), ...actions]);
  assert.deepEqual(calls[2]?.components, [second.toJSON()]);
  assert.deepEqual(calls[3]?.components, componentMessage([first, second], lead).components);
});

it("вебхук включает with_components для карточек, включая повторную отправку в форум и правки", async (t) => {
  const url = "https://discord.com/api/webhooks/111111111111111111/abcdefghijklmnopqrst";
  const requests: { url: string; body: Record<string, unknown> }[] = [];
  t.mock.method(globalThis, "fetch", async (input: string, init: RequestInit) => {
    requests.push({ url: input, body: JSON.parse(String(init.body)) });
    return requests.length === 1 ? Response.json({ code: 220001 }, { status: 400 }) : Response.json({ id: "2" });
  });
  const { delivery } = capture();
  await delivery.sendToWebhook(url, first, lead, undefined, "Дело");
  await delivery.editWebhookMessage(url, "2", second);
  await delivery.sendToWebhook(url, [], "Текст");
  assert.equal(requests.length, 4);
  for (const req of requests.slice(0, 3)) {
    assert.equal(new URL(req.url).searchParams.get("with_components"), "true");
    assert.equal(req.body.flags, MessageFlags.IsComponentsV2);
  }
  assert.deepEqual(requests[1]?.body, { ...componentMessage(first, lead), thread_name: "Дело" });
  assert.equal(requests[2]?.body.embeds, null);
  assert.equal(requests[2]?.body.content, null);
  assert.deepEqual(requests[2]?.body.components, [second.toJSON()]);
  assert.deepEqual(requests[3]?.body, { content: "Текст", allowed_mentions: { parse: ["roles", "users"] } });
});
