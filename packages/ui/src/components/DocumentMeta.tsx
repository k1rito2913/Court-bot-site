import type { CSSProperties } from "react";

export type DocumentMetaProps = {
  caseNumber?: string | null;
  documentCode?: string | null;
  date?: string | null;
};

const rootStyle: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 2,
  width: "100%",
  boxSizing: "border-box",
  whiteSpace: "normal",
  textTransform: "none",
  overflowWrap: "anywhere",
  wordBreak: "break-word",
};

function cleanNumber(value?: string | null) {
  return (value ?? "").trim().replace(/№\s+/gu, "№").replace(/[,\s]+$/u, "");
}

export function documentMetaLines({ caseNumber, documentCode, date }: DocumentMetaProps) {
  const reference = cleanNumber(caseNumber);
  const caseValue = reference.replace(/^обращение(?:\s*:\s*|\s+|(?=№)|$)/iu, "");
  const code = cleanNumber(documentCode).replace(/^№+/u, "");
  const details = [
    caseValue.replace(/^№/u, "") === code ? "" : caseValue,
    code && `№${code}`,
    date?.trim(),
  ].filter(Boolean).join(", ");
  return { label: reference ? "Обращение" : "", details };
}

export function DocumentMeta(props: DocumentMetaProps) {
  const { label, details } = documentMetaLines(props);
  if (!label && !details) return null;

  return (
    <div style={rootStyle}>
      {label && <div style={{ textAlign: "right" }}>{label}</div>}
      {details && (
        <div
          style={{
            display: "flex",
            alignItems: "flex-end",
            justifyContent: "space-between",
            columnGap: 12,
            width: "100%",
          }}
        >
          <span style={{ flex: "1 1 200px", minWidth: 0, textAlign: "left" }}>г. Лос-Сантос, именем Соединенных Штатов Америки</span>
          <span style={{ maxWidth: "55%", minWidth: 0, textAlign: "right" }}>
            {details}
          </span>
        </div>
      )}
    </div>
  );
}
