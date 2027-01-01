import { randomUUID } from "node:crypto";
import type { DocContent } from "@/lib/doc-content";

// Временный рендер.
export type DocumentPreviewPayload = {
  type: "document";
  content: DocContent;
  style: string;
  placeholders: boolean;
  compact: boolean;
  showCase: boolean;
  backgroundOnly: boolean;
  voided: boolean;
  filed: boolean;
  filedBy: string | null;
  honorable: boolean;
  honorableSeal: string | null;
  documentNumber: string | null;
};
export type WarrantPreviewPayload = { type: "warrant"; warrant: Record<string, unknown> };
export type PreviewPayload = DocumentPreviewPayload | WarrantPreviewPayload;

const TTL = 2 * 60_000;
const store: Map<string, { payload: PreviewPayload; expires: number }> = ((globalThis as Record<string, unknown>).__courtRenderPreview ??= new Map()) as Map<
  string,
  { payload: PreviewPayload; expires: number }
>;

export function putPreview(payload: PreviewPayload): string {
  const now = Date.now();
  for (const [key, value] of store) if (value.expires < now) store.delete(key);
  const id = randomUUID();
  store.set(id, { payload, expires: now + TTL });
  return id;
}

export function takePreview(id: string): PreviewPayload | null {
  const entry = store.get(id);
  if (!entry || entry.expires < Date.now()) return null;
  return entry.payload;
}

export function dropPreview(id: string) {
  store.delete(id);
}
