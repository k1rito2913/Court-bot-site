"use client";

import type { ReactNode } from "react";
import JudgeSignature from "@/components/JudgeSignature";
import OfficialSeal from "@/components/OfficialSeal";
import { officeLabel } from "@/lib/immunity";
import { WARRANT_STATUSES, formatWarrantDateTime, warrantBodyLabel, warrantKind, warrantSealImage } from "@/lib/warrants";

type WarrantSheetProps = {
  warrant: {
    number: string;
    type: string;
    subject: string;
    status: string;
    reason?: string | null;
    scope?: string | null;
    executors?: string | null;
    issuerBody?: string | null;
    issuerPosition?: string | null;
    issuedBy?: string | null;
    subjectOffice?: string | null;
    expiresAt?: string | Date | null;
    executedAt?: string | Date | null;
    createdAt?: string | Date | null;
    case?: { number?: string | null; title?: string | null } | null;
    issuerSignature?: string | null;
  };
};

const formatDate = formatWarrantDateTime;

function Row({ label, children }: { label: string; children: ReactNode }) {
  const text = typeof children === "string" || typeof children === "number" ? String(children).trim() : children;
  const empty = text === "" || text == null;
  return (
    <>
      <dt className="text-[10px] font-bold uppercase tracking-[.14em] text-[#7a1f2b]">{label}</dt>
      <dd className="whitespace-pre-wrap font-sans text-[15px] text-[#142033]">{empty ? "—" : children}</dd>
    </>
  );
}

export default function WarrantSheet({ warrant }: WarrantSheetProps) {
  const kind = warrantKind(warrant.type);
  const voided = warrant.status === "REVOKED" || warrant.status === "EXPIRED";
  const filed = warrant.status === "ACTIVE" || warrant.status === "EXECUTED";

  return (
    <div
      id="warrant-preview"
      className={`document-page relative mx-auto flex min-h-[1123px] w-[794px] flex-col overflow-hidden p-8 px-8 py-3`}
    >
      {voided && <div className="pointer-events-none absolute font-extrabold tracking-[.2em] uppercase top-[38%] left-[18%] text-[rgba(160,20,30,.28)] text-[92px] rotate-[-18deg] border-10 border-[rgba(160,20,30,.28)] py-[.2rem] px-[1.2rem]">{warrant.status === "EXPIRED" ? "EXPIRED" : "VOID"}</div>}
      {filed && !voided && (
        <div className="pointer-events-none absolute font-extrabold tracking-[.2em] uppercase top-[2.4rem] right-[2.2rem] text-[#7a1f2b] border-2 border-[#7a1f2b] py-[.35rem] px-[.6rem] text-[11px] bg-[rgba(255,248,234,.9)]">
          AUTHORIZED
          <div>{warrant.number}</div>
        </div>
      )}

      <header className="mb-4 text-center">
        <div className="mx-auto mb-5 flex h-20 w-20 items-center justify-center">
          <img src="/assets/court-emblem.png" className="h-20 w-20 object-contain" alt="" />
        </div>
        <div className="text-[10px] font-bold uppercase tracking-[.28em] text-[#7a1f2b]">STATE OF SAN-ANDREAS</div>
        <div className="mt-2 font-sans text-lg font-bold uppercase tracking-[.11em] text-[#12243a]">{warrantBodyLabel(warrant.issuerBody)}</div>
        <div className="mt-3 text-[11px] font-bold uppercase tracking-[.22em] text-[#7a1f2b]">Warrant · {kind.article}</div>
        <h1 className="mt-3 font-sans text-3xl font-bold uppercase tracking-[.04em] text-[#142033]">{kind.name}</h1>
        <div className="mt-2 font-sans text-xl font-semibold text-[#142033]">{warrant.number}</div>
      </header>

      <p className="text-center font-sans text-[15px] leading-7 text-[#24364c]">{kind.mandate}</p>

      <dl className="mt-10 grid grid-cols-[180px_1fr] gap-x-6 gap-y-4 border-y border-[#eadfcf] py-6 text-[14px] text-[#142033]">
        <Row label="Код / вид">{kind.code} — {kind.name}</Row>
        <Row label="Статус">{WARRANT_STATUSES[warrant.status] || warrant.status}</Row>
        <Row label="Субъект">{warrant.subject}</Row>
        <Row label="Должность">{officeLabel(warrant.subjectOffice)}</Row>
        <Row label="Перечень действий / лиц">{warrant.scope}</Row>
        <Row label="Основание">{warrant.reason}</Row>
        <Row label="Обращение">{warrant.case?.title || ""}</Row>
        <Row label="Исполнители">{warrant.executors || kind.executors}</Row>
        <Row label="Авторизован">{[warrant.issuedBy || "Суд", warrant.issuerPosition].filter(Boolean).join(", ")}</Row>
        <Row label="Выдан">{formatDate(warrant.createdAt)}</Row>
        <Row label="Срок">
          {warrant.expiresAt ? `До ${formatDate(warrant.expiresAt)}` : "До исполнения, отмены или отзыва"}
          {warrant.executedAt ? ` · исполнен ${formatDate(warrant.executedAt)}` : ""}
        </Row>
      </dl>

      {kind.note && <p className="mt-5 text-xs leading-5 text-[#8a5a12]">{kind.note}</p>}

      <p className="mt-6 font-sans text-[13px] leading-6 text-[#5b4a3a]">
        Ордер обязателен для исполнения всеми ответственными лицами вплоть до момента отмены, отзыва и/или исполнения, либо истечения срока (ст. 3–4 Закона «О системе ордеров штата Сан-Андреас»). Ордер, выданный Верховным судом, обжалованию не подлежит.
      </p>

      <footer className="mt-auto grid grid-cols-2 items-end gap-8 pt-10 pb-4">
        <div>
            <div className="font-sans text-base font-bold text-[#142033]">{warrant.issuedBy || "Авторизующее лицо"}</div>
            <div className="mt-1 text-sm text-[#5b4a3a]">{warrant.issuerPosition || "Суд штата Сан-Андреас"}</div>
          {warrant.issuerSignature ? (
            <img src={warrant.issuerSignature} className="mt-1 max-h-14 max-w-56 object-contain object-left" alt={`Подпись: ${warrant.issuedBy || "судья"}`} />
          ) : (
            <JudgeSignature name={warrant.issuedBy} className="mt-1 text-[30px]" />
          )}
        </div>
        <div className="flex justify-end">
          <OfficialSeal image={warrantSealImage(warrant.issuerBody)} title={warrantBodyLabel(warrant.issuerBody)} gold={false} />
        </div>
      </footer>
    </div>
  );
}
