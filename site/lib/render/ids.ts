import { randomBytes, randomInt } from "node:crypto";

const BASE62 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const SHORT = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";

export function imageId(): string {
  const bytes = randomBytes(32);
  let out = "";
  for (let i = 0; i < 32; i += 1) out += BASE62[bytes[i]! % 62];
  return out;
}

export function shortCode(): string {
  let out = "";
  for (let i = 0; i < 6; i += 1) out += SHORT[randomInt(SHORT.length)];
  return out;
}
