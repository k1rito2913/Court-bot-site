import { DOCUMENT_STYLE_CATALOGUE, normalizeDocumentStyle, normalizeStyleRef, parseStyleRef, styleRef, type DocumentStyleId } from "@court/core/document-styles";

export type RosterMember = { id: string; name: string; position: string; honorable?: boolean };

export type SheetSection ={ id: string; title: string; html: string; newPage?: boolean };
export type SheetSigner = { name: string; position: string };
export type SheetContent = {
  title: string;
  documentCode: string;
  caseNumber?: string;
  date: string;
  sections: SheetSection[];
  signers: SheetSigner[];
};

export { normalizeDocumentStyle, normalizeStyleRef, parseStyleRef, styleRef, type DocumentStyleId };


export const STYLE_GROUPS: { title: string; styles: { id: DocumentStyleId; label: string; caption: string }[] }[] = [
  { title: "Верховный суд", ids: ["SUPREME" ] },
  { title: "Федеральный суд", ids: ["FEDERAL_DECISION" ] },
  { title: "Апелляционный суд", ids: ["APPEAL_DECISION" ] },
].map((group) => ({
  title: group.title,
  styles: group.ids.map((id, index) => ({
    id: id as DocumentStyleId,
    label: `Вариант ${index + 1}`,
    caption: DOCUMENT_STYLE_CATALOGUE.find((s) => s.id === id)?.caption ?? id,
  })),
}));

// Суд, на оформлении которого построен шаблон.
export function styleCourtTitle(style: string): string {
  const id = normalizeDocumentStyle(style);
  return STYLE_GROUPS.find((group) => group.styles.some((s) => s.id === id))?.title ?? id;
}

// Свой шаблон листа подписывается своим названием, встроенный — судом и вариантом.
export function styleShortLabel(style: string, designs: { seq: number; name: string }[] = []): string {
  const { base: id, design } = parseStyleRef(style);
  if (design !== null) return designs.find((d) => d.seq === design)?.name ?? "Свой шаблон";
  for (const group of STYLE_GROUPS) {
    const index = group.styles.findIndex((s) => s.id === id);
    if (index >= 0) return `${group.title} (вариант ${index + 1})`;
  }
  return id;
}

export const todayIso = (): string => {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
};

export const makeId = (): string =>
  typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
