// Оформления актов.
export const DOCUMENT_STYLE_IDS = [
  "SUPREME",
  "FEDERAL_DECISION",
  "APPEAL_DECISION",
  "CASSATION_DECISION",
] as const;

export type DocumentStyleId = (typeof DOCUMENT_STYLE_IDS)[number];

export const DOCUMENT_STYLE_CATALOGUE: { id: DocumentStyleId; name: string; caption: string }[] = [
  { id: "SUPREME", name: "Supreme Court", caption: "Судебный акт верховного суда" },
  { id: "FEDERAL_DECISION", name: "Federal Court", caption: "Судебный акт федерального суда" },
  { id: "APPEAL_DECISION", name: "Court of Appeal", caption: "Судебный акт апелляционного суда" },
  { id: "CASSATION_DECISION", name: "Court of Cassation", caption: "Судебный акт кассационного суда" },
];

export const isDocumentStyleId = (value: unknown): value is DocumentStyleId =>
  typeof value === "string" && (DOCUMENT_STYLE_IDS as readonly string[]).includes(value);

const LEGACY_STYLES: Record<string, DocumentStyleId> = {
  CLASSIC: "SUPREME",
  MODERN: "FEDERAL_DECISION",
  GOVERNMENT: "APPEAL_DECISION",
};

// Свой шаблон листа записывается как «ОСНОВА#номер»: основа задаёт суд, печать и права, номер — сам шаблон.
const DESIGN_REF = /^([A-Z_]+)#([1-9]\d{0,8})$/;

export function parseStyleRef(value: unknown): { base: DocumentStyleId; design: number | null } {
  if (typeof value === "string") {
    const match = DESIGN_REF.exec(value);
    if (match && isDocumentStyleId(match[1])) return { base: match[1], design: Number(match[2]) };
  }
  if (isDocumentStyleId(value)) return { base: value, design: null };
  return { base: (typeof value === "string" && LEGACY_STYLES[value.toUpperCase()]) || "SUPREME", design: null };
}

export const styleRef = (base: DocumentStyleId, design: number): string => `${base}#${design}`;

// Оформление вместе со ссылкой на свой шаблон, если она есть.
export function normalizeStyleRef(value: unknown): string {
  const { base, design } = parseStyleRef(value);
  return design === null ? base : styleRef(base, design);
}

// Только основа: суд, печать и права считаются по ней.
export function normalizeDocumentStyle(value: unknown): DocumentStyleId {
  return parseStyleRef(value).base;
}
