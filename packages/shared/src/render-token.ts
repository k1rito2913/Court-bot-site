import { createHmac, timingSafeEqual } from "node:crypto";

// Подпись ссылок рендера.
export type RenderPageKind = "document" | "warrant" | "preview";

const sign = (secret: string, payload: string) => createHmac("sha256", secret).update(payload).digest("base64url");

export function signRenderToken(secret: string, kind: RenderPageKind, id: string, ttlMs = 60_000, now = Date.now()): string {
  const exp = now + ttlMs;
  return `${exp}.${sign(secret, `${kind}:${id}:${exp}`)}`;
}

export function verifyRenderSignature(secret: string, kind: RenderPageKind, id: string, token: string | undefined | null, now = Date.now()): boolean {
  if (!token || !secret) return false;
  const [expRaw, sig] = token.split(".");
  const exp = Number(expRaw);
  if (!sig || !Number.isFinite(exp) || exp < now) return false;
  const expected = Buffer.from(sign(secret, `${kind}:${id}:${exp}`));
  const given = Buffer.from(sig);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

export const renderSecretFrom = (env: object): string => {
  const { RENDER_SECRET, SESSION_SECRET } = env as { RENDER_SECRET?: unknown; SESSION_SECRET?: unknown };
  const pick = (value: unknown) => (typeof value === "string" ? value : "");
  return pick(RENDER_SECRET) || pick(SESSION_SECRET);
};
