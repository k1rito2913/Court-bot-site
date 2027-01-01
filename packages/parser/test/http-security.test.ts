import test from "node:test";
import assert from "node:assert/strict";
import { assertPublicHttpUrl, isPrivateIp } from "../src/http";
import { PermanentError } from "@court/shared";

test("HTTP client rejects localhost/private literal destinations", async () => {
  await assert.rejects(() => assertPublicHttpUrl("http://127.0.0.1/admin"), PermanentError);
  await assert.rejects(() => assertPublicHttpUrl("http://10.0.0.5/"), PermanentError);
  await assert.rejects(() => assertPublicHttpUrl("http://192.168.1.1/"), PermanentError);
  await assert.rejects(() => assertPublicHttpUrl("http://localhost/"), PermanentError);
});

test("HTTP client rejects non-http protocols and embedded credentials", async () => {
  await assert.rejects(() => assertPublicHttpUrl("file:///etc/passwd"), PermanentError);
  await assert.rejects(() => assertPublicHttpUrl("https://user:pass@example.com/"), PermanentError);
});

test("закрытые адреса: NAT64, 6to4, Teredo и прочие переходные IPv6-диапазоны отклоняются (F-25)", async () => {
  for (const address of ["64:ff9b::a00:1", "64:ff9b::808:808", "2002:a00:1::1", "2001::1", "::ffff:10.0.0.1", "fe80::1", "fc00::1", "::1", "::", "100.64.0.1", "169.254.169.254", "198.18.0.1", "0.0.0.0", "255.255.255.255", "не адрес"]) {
    assert.equal(isPrivateIp(address), true, address);
  }
  for (const address of ["8.8.8.8", "93.184.216.34", "2001:4860:4860::8888"]) {
    assert.equal(isPrivateIp(address), false, address);
  }
  await assert.rejects(() => assertPublicHttpUrl("http://[64:ff9b::a00:1]/"), PermanentError);
  await assert.rejects(() => assertPublicHttpUrl("http://[2002:a00:1::1]/"), PermanentError);
});
