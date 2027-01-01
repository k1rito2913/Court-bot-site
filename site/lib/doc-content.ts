// Формат документа.
export type Signer = { name: string; position: string; signatureImage?: string | null };
export type DocSection = { id: string; title: string; html: string; newPage?: boolean };
export type DocContent = {
  title: string;
  documentCode: string;
  caseNumber: string;
  date: string;
  sections: DocSection[];
  signers: Signer[];
};

export const MAX_CONTENT_LENGTH = 400_000;

export const makeId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

const escapeHtml = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function textToHtml(text: string) {
  const clean = String(text ?? "").replace(/\r\n/g, "\n");
  if (!clean.trim()) return "";
  return clean
    .split(/\n{2,}/)
    .map((p) => `<p>${escapeHtml(p).replace(/\n/g, "<br>")}</p>`)
    .join("");
}

export function htmlToText(html: string) {
  return String(html ?? "")
    .replace(/<\s*br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export const today = () => new Date().toISOString().slice(0, 10);

type RawSection = { id?: unknown; title?: unknown; html?: unknown; body?: unknown; newPage?: unknown };

export function normalizeContent(raw: unknown, fallback: Partial<DocContent> = {}): DocContent {
  let data: unknown = raw;
  if (typeof raw === "string") {
    try {
      data = JSON.parse(raw || "{}");
    } catch {
      data = { sections: [{ title: "", body: raw }] };
    }
  }
  const obj = (Array.isArray(data) ? { sections: data } : data && typeof data === "object" ? data : {}) as Record<string, unknown>;
  const sections = (Array.isArray(obj.sections) ? (obj.sections as RawSection[]) : []).map((s) => ({
    id: typeof s?.id === "string" && s.id ? s.id : makeId(),
    title: String(s?.title ?? ""),
    html: typeof s?.html === "string" ? s.html : textToHtml(String(s?.body ?? "")),
    ...(s?.newPage === true ? { newPage: true } : {}),
  }));
  let signers: Signer[] = Array.isArray(obj.signers)
    ? (obj.signers as { name?: unknown; position?: unknown; signatureImage?: unknown }[]).map((s) => ({
        name: String(s?.name ?? ""),
        position: String(s?.position ?? ""),
        ...(typeof s?.signatureImage === "string" && s.signatureImage ? { signatureImage: s.signatureImage } : {}),
      }))
    : [];
  if (!signers.length && (obj.author || obj.position)) signers = [{ name: String(obj.author ?? ""), position: String(obj.position ?? "") }];
  return {
    title: String(obj.title ?? fallback.title ?? ""),
    documentCode: String(obj.documentCode ?? fallback.documentCode ?? ""),
    caseNumber: String(obj.caseNumber ?? fallback.caseNumber ?? ""),
    date: String(obj.date ?? fallback.date ?? ""),
    sections: sections.length ? sections : fallback.sections ?? [],
    signers: signers.length ? signers : fallback.signers ?? [],
  };
}

export function templateContent(content: DocContent) {
  return JSON.stringify({ title: content.title, documentCode: content.documentCode, sections: content.sections });
}

export const MAX_DOCUMENT_CODE_LENGTH = 120;

export function documentCodeOf(raw: unknown): string | null {
  const code = normalizeContent(raw).documentCode.replace(/\s+/g, " ").trim();
  return code ? code.slice(0, MAX_DOCUMENT_CODE_LENGTH) : null;
}

export function primarySigner(content: DocContent) {
  return content.signers.find((s) => s.name.trim()) ?? null;
}
