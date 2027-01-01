import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { avatarFallback } from "../src/avatar";

const ID = "274871739878604801";

describe("Запасной адрес устаревшей ссылки на аватар", () => {
  it("ссылка на CDN Discord — /api/avatars/<id>", () => {
    assert.equal(avatarFallback(`https://cdn.discordapp.com/avatars/${ID}/a1b2c3.png?size=128`), `/api/avatars/${ID}`);
  });

  it("уже запасной адрес или стандартный аватар — больше не меняется", () => {
    assert.equal(avatarFallback(`http://localhost:5173/api/avatars/${ID}`), null);
    assert.equal(avatarFallback("https://cdn.discordapp.com/embed/avatars/3.png"), null);
  });
});
