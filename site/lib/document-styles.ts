export { DOCUMENT_STYLE_IDS, normalizeDocumentStyle, normalizeStyleRef, parseStyleRef, type DocumentStyleId } from "@court/core/document-styles";
import { DOCUMENT_STYLE_CATALOGUE, DOCUMENT_STYLE_IDS, normalizeDocumentStyle, normalizeStyleRef, type DocumentStyleId } from "@court/core/document-styles";

export const DOCUMENT_STYLES: { id: DocumentStyleId; name: string; caption: string; preview: string }[] = DOCUMENT_STYLE_CATALOGUE.map((style) => ({
  ...style,
  preview:
    style.id.startsWith("FEDERAL")
      ? "border-l-8 border-[#5b1d28] bg-[#f7f1e6]"
      : style.id.startsWith("APPEAL")
        ? "border-y-4 border-[#173c62] bg-[#f7f2e8]"
        : "border-4 border-double border-amber-300 bg-amber-50",
}));

export const DOCUMENT_SEALS: Record<DocumentStyleId, { image: string; title: string; judge: string }> = {
  SUPREME: { image: "supreme-seal.png", title: "Supreme Court of the State of San Andreas", judge: "Supreme Judge" },
  FEDERAL_DECISION: { image: "federal-seal.png", title: "Federal Court of the State of San Andreas", judge: "Federal Judge" },
  APPEAL_DECISION: { image: "appeal-seal.png", title: "Court of Appeal of the State of San Andreas", judge: "Supreme Judge" },
  CASSATION_DECISION: { image: "Cassation-seal.png", title: "Court of Cassation of the State of San Andreas", judge: "Supreme Judge" },
};

export function isFederalStyle(style: string) {
  return style === "FEDERAL_DECISION" || style === "FEDERAL_OPINION" || style === "MODERN";
}

export function isAppealStyle(style: string) {
  return style === "APPEAL_DECISION" || style === "APPEAL_OPINION" || style === "GOVERNMENT";
}

export function isOpinionStyle(style: string) {
  return style.includes("OPINION");
}

export function sealAssetSrc(image?: string | null) {
  const file = image || "supreme-seal.png";
  return file.startsWith("/") ? file : `/assets/${file}`;
}

export const FEDERAL_JUDGE_STYLES: DocumentStyleId[] = ["FEDERAL_DECISION"];

export function stylesForRole(role?: string | null): DocumentStyleId[] {
  if (role === "FEDERAL_JUDGE") return [...FEDERAL_JUDGE_STYLES];
  return [...DOCUMENT_STYLE_IDS];
}

export function defaultStyleForRole(role?: string | null): DocumentStyleId {
  return role === "FEDERAL_JUDGE" ? "FEDERAL_DECISION" : "SUPREME";
}

export function canUseDocumentStyle(role: string | null | undefined, style?: string | null) {
  const normalized = normalizeDocumentStyle(style);
  return stylesForRole(role).includes(normalized);
}

// Права считаются по основе; ссылка на свой шаблон листа сохраняется.
export function assertDocumentStyleAllowed(role: string | null | undefined, style?: string | null) {
  const normalized = normalizeDocumentStyle(style);
  if (canUseDocumentStyle(role, normalized)) return normalizeStyleRef(style);
  throw new Error("Федеральный судья может использовать только оформления Федерального суда (Federal Decision и Federal Opinion).");
}
