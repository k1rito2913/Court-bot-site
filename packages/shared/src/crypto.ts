import { createHash } from "node:crypto";

export function stableHash(...parts: (string | number | null | undefined)[]): string {
  return createHash("sha256")
    .update(parts.map((p) => String(p ?? "")).join("|"))
    .digest("hex")
    .slice(0, 32);
}

export const sha256 = (value: string): string =>
  createHash("sha256").update(value).digest("hex");
