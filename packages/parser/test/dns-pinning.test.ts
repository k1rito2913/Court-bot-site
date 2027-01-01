import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { publicOnlyLookup } from "../src/http";

const lookup = (hostname: string, all: boolean) =>
  new Promise<{ err: NodeJS.ErrnoException | null; address: unknown }>((resolve) =>
    publicOnlyLookup(hostname, { all }, (err, address) => resolve({ err, address })),
  );

describe("Разрешение имени для соединений парсера", () => {
  it("имя, разрешившееся в loopback, отклоняется при подключении", async () => {
    for (const all of [false, true]) {
      const { err } = await lookup("localhost", all);
      assert.equal(err?.code, "EPRIVATEADDRESS", `all=${all}`);
    }
  });

  it("IP-литерал частной сети тоже отклоняется", async () => {
    const { err } = await lookup("10.0.0.1", false);
    assert.equal(err?.code, "EPRIVATEADDRESS");
  });

  it("публичный IP-литерал проходит", async () => {
    const { err, address } = await lookup("93.184.216.34", false);
    assert.equal(err, null);
    assert.equal(address, "93.184.216.34");
  });
});
