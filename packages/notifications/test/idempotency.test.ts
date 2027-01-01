import { strict as assert } from "node:assert";
import { createHash } from "node:crypto";
import { describe, it } from "node:test";
import { DiscordRestDelivery } from "../src/delivery";

function captureRest() {
  const calls: { route: string; body: Record<string, unknown> }[] = [];

  const rest = {
    post: async (route: string, options: { body: Record<string, unknown> }) => {
      calls.push({ route, body: options.body });
      return { id: `msg-${calls.length}` };
    },
    patch: async (route: string, options: { body: Record<string, unknown> }) => {
      calls.push({ route, body: options.body });
      return { id: "msg-edited" };
    },
    setToken: () => rest,
  };

  const delivery = new DiscordRestDelivery("token");
  (delivery as unknown as { rest: typeof rest }).rest = rest;

  return { delivery, calls };
}

const nonceOf = (body: Record<string, unknown>) => body.nonce as string | undefined;

describe("Идемпотентность отправки сообщений", () => {
  it("одинаковый ключ операции даёт одинаковый nonce", async () => {
    const a = captureRest();
    const b = captureRest();

    await a.delivery.sendText("chan-1", "текст", { idempotencyKey: "case-1:hearing:abc" });
    await b.delivery.sendText("chan-1", "текст", { idempotencyKey: "case-1:hearing:abc" });

    assert.equal(nonceOf(a.calls[0]!.body), nonceOf(b.calls[0]!.body));
    assert.equal(a.calls[0]!.body.enforce_nonce, true);
  });

  it("nonce не зависит от состояния процесса", async () => {
    const expected = BigInt(
      `0x${createHash("sha256").update("stable-key").digest("hex").slice(0, 32)}`,
    )
      .toString(36)
      .slice(0, 25);

    const { delivery, calls } = captureRest();
    await delivery.sendText("chan-1", "текст", { idempotencyKey: "stable-key" });

    assert.equal(nonceOf(calls[0]!.body), expected);
  });

  it("разные операции дают разные nonce", async () => {
    const { delivery, calls } = captureRest();

    await delivery.sendText("chan-1", "a", { idempotencyKey: "case-1:card" });
    await delivery.sendText("chan-1", "b", { idempotencyKey: "case-1:notice" });

    assert.notEqual(nonceOf(calls[0]!.body), nonceOf(calls[1]!.body));
  });

  it("nonce укладывается в лимит Discord", async () => {
    const { delivery, calls } = captureRest();

    await delivery.sendText("chan-1", "текст", {
      idempotencyKey: `case:${"x".repeat(500)}`,
    });

    assert.ok((nonceOf(calls[0]!.body) ?? "").length <= 25);
  });

  it("сто одновременных отправок одной операции идут с одним nonce", async () => {
    const { delivery, calls } = captureRest();

    await Promise.all(
      Array.from({ length: 100 }, () =>
        delivery.sendText("chan-1", "текст", { idempotencyKey: "one-operation" }),
      ),
    );

    assert.equal(calls.length, 100, "запросов ровно столько, сколько вызовов");
    assert.equal(new Set(calls.map((call) => nonceOf(call.body))).size, 1);
  });

  it("без ключа nonce не ставится — enforce_nonce не должен срабатывать вслепую", async () => {
    const { delivery, calls } = captureRest();

    await delivery.sendText("chan-1", "текст");

    assert.equal(nonceOf(calls[0]!.body), undefined);
    assert.equal(calls[0]!.body.enforce_nonce, undefined);
  });

  it("отправка embed тоже несёт ключ операции", async () => {
    const { delivery, calls } = captureRest();
    const { ContainerBuilder } = await import("discord.js");

    await delivery.send(
      "chan-1",
      new ContainerBuilder().addTextDisplayComponents((t) => t.setContent("текст")),
      undefined,
      undefined,
      { idempotencyKey: "case-1:card" },
    );

    assert.equal(calls[0]!.body.enforce_nonce, true);
    assert.ok(nonceOf(calls[0]!.body));
  });

  it("правка сообщения обходится без nonce", async () => {
    const { delivery, calls } = captureRest();
    const { ContainerBuilder } = await import("discord.js");

    await delivery.replaceWithEmbed("chan-1", "msg-1", new ContainerBuilder().addTextDisplayComponents((t) => t.setContent("x")));

    assert.equal(nonceOf(calls[0]!.body), undefined);
  });
});
