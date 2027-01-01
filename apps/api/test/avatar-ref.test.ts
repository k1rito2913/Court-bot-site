import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { avatarRef } from "../src/avatars";

const ID = "274871739878604801";
const CDN = `https://cdn.discordapp.com/avatars/${ID}/a1b2c3.png?size=128`;

describe("Ссылка на аватар в списках панели", () => {
  it("сохранённая ссылка на CDN Discord — сразу в <img>", () => {
    assert.equal(avatarRef({ discordUserId: ID, username: "judge", avatarUrl: CDN }), CDN);
  });

  it("ссылки нет — аватар по Discord ID через сервер", () => {
    assert.equal(avatarRef({ discordUserId: ID, username: "judge", avatarUrl: null }), `/api/avatars/${ID}`);
  });

  it("сохранённый только по ID — через сервер: он подтянет и имя", () => {
    assert.equal(avatarRef({ discordUserId: ID, username: ID, avatarUrl: CDN }), `/api/avatars/${ID}`);
  });

  it("ссылка не на CDN Discord — через сервер", () => {
    assert.equal(avatarRef({ discordUserId: ID, username: "judge", avatarUrl: "https://example.com/a.png" }), `/api/avatars/${ID}`);
  });

  it("локальная учётка — своя ссылка как есть", () => {
    assert.equal(avatarRef({ discordUserId: "local-1", isLocalOnly: true, avatarUrl: "/x.png" }), "/x.png");
  });
});
