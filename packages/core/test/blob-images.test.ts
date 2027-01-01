import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { blobImageUrl, withBlobImages } from "../src/blob-images";

describe("картинки из ответа сервера — адресом blob:, а не data:", () => {
  const jpeg = `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xd9]).toString("base64")}`;

  it("data: превращается в blob:, одна картинка — один адрес", async () => {
    const url = blobImageUrl(jpeg);
    assert.match(url, /^blob:/);
    assert.equal(blobImageUrl(jpeg), url);
    const blob = await (await fetch(url)).blob();
    assert.equal(blob.type, "image/jpeg");
    assert.deepEqual([...new Uint8Array(await blob.arrayBuffer())], [0xff, 0xd8, 0xff, 0xd9]);
  });

  it("обычные адреса и испорченные data: не трогает", () => {
    assert.equal(blobImageUrl("/api/images/abc"), "/api/images/abc");
    assert.equal(blobImageUrl("https://cdn.example/x.png"), "https://cdn.example/x.png");
    assert.equal(blobImageUrl("data:image/png;base64,%%%"), "data:image/png;base64,%%%");
  });

  it("список листов: меняется только src", () => {
    const [page] = withBlobImages([{ src: jpeg, page: 1, width: 10, height: 20 }]);
    assert.match(page!.src, /^blob:/);
    assert.equal(page!.width, 10);
  });
});
