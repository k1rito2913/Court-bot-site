import { renderSecretFrom, signRenderToken, verifyRenderSignature, type RenderPageKind } from "@court/shared/render-token";

// Подпись ссылок рендера.
export type RenderKind = "document" | "warrant";
export type { RenderPageKind };

const secret = () => renderSecretFrom(process.env);

export function renderToken(kind: RenderPageKind, id: string, ttlMs = 60_000): string {
  return signRenderToken(secret(), kind, id, ttlMs);
}

export function verifyRenderToken(kind: RenderPageKind, id: string, token: string | undefined | null): boolean {
  return verifyRenderSignature(secret(), kind, id, token);
}
