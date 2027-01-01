import { DOCUMENT_STYLE_IDS, normalizeDocumentStyle, normalizeStyleRef } from "@/lib/document-styles";
import { MAX_CONTENT_LENGTH, normalizeContent, templateContent } from "@/lib/doc-content";

export const DOCUMENT_TYPES = ["Решение суда", "Постановление суда", "Определение суда", "Судебный ордер", "Протокол заседания", "Уведомление"];

export function readTemplateInput(body: Record<string, unknown>, partial = false) {
  const out: { name?: string; description?: string; documentType?: string; style?: string; content?: string; posX?: number | null; posY?: number | null } = {};
  const doc = body.document && typeof body.document === "object" ? normalizeContent(body.document) : body.sections !== undefined ? normalizeContent({ sections: body.sections }) : null;

  if (body.name !== undefined || (!partial && !doc?.title)) {
    const name = String(body.name ?? "").replace(/\s+/g, " ").trim();
    if (!name) return { error: "Укажите название шаблона" } as const;
    if (name.length > 160) return { error: "Название шаблона слишком длинное" } as const;
    out.name = name;
  } else if (doc?.title && body.name === undefined) {
    out.name = doc.title.replace(/\s+/g, " ").trim().slice(0, 160);
  }
  if (body.description !== undefined) out.description = String(body.description).slice(0, 500);
  if (body.documentType !== undefined || !partial) out.documentType = (String(body.documentType ?? "").trim() || DOCUMENT_TYPES[0]).slice(0, 80);
  if (body.style !== undefined || !partial) {
    const style = normalizeDocumentStyle(String(body.style ?? ""));
    if (!(DOCUMENT_STYLE_IDS as readonly string[]).includes(style)) return { error: "Неизвестное оформление" } as const;
    out.style = normalizeStyleRef(String(body.style ?? ""));
  }
  if (doc) {
    if (!doc.sections.length) return { error: "Добавьте хотя бы один раздел" } as const;
    if (doc.sections.length > 60) return { error: "Слишком много разделов" } as const;
    out.content = templateContent(doc);
    if (out.content.length > MAX_CONTENT_LENGTH) return { error: "Текст шаблона слишком большой" } as const;
  } else if (!partial) {
    return { error: "Добавьте хотя бы один раздел" } as const;
  }
  for (const axis of ["posX", "posY"] as const) {
    if (body[axis] === null) out[axis] = null;
    else if (body[axis] !== undefined) {
      const n = Number(body[axis]);
      if (!Number.isFinite(n)) return { error: "Некорректная позиция" } as const;
      out[axis] = n;
    }
  }
  return { data: out } as const;
}
