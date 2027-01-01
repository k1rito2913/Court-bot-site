import { normalizeStyleRef } from "@/lib/document-styles";
import { MAX_CONTENT_LENGTH, normalizeContent } from "@/lib/doc-content";

export function readBookmarkInput(body: Record<string, unknown>) {
  const out: { title?: string; content?: string; style?: string } = {};
  if (body.content !== undefined) {
    const doc = normalizeContent(body.content);
    const content = JSON.stringify(doc);
    if (content.length > MAX_CONTENT_LENGTH) return { error: "Закладка слишком большая" } as const;
    out.content = content;
    if (body.title === undefined) out.title = (doc.documentCode || doc.title.replace(/\s+/g, " ") || "Закладка").trim().slice(0, 160);
  }
  if (body.title !== undefined) out.title = String(body.title).replace(/\s+/g, " ").trim().slice(0, 160) || "Закладка";
  if (body.style !== undefined) out.style = normalizeStyleRef(String(body.style));
  return { data: out } as const;
}
