"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { AsyncState } from "@/components/ui/States";
import { formatInZone } from "@/lib/ui/format";
import { runAfterEffect } from "@/lib/ui/run-after-effect";

type Person = { name: string; position: string; honorable: boolean };
type Row = {
  href: string | null;
  title: string;
  hearingAt: string;
  court: string;
  hearingPlaceLabel: string | null;
  judges: Person[];
  secretaries: Person[];
  status: { name: string } | null;
};
type DocketData = { upcoming: Row[]; past: Row[]; timezone: string; calendarUrl: string | null };

function personLabel(person: Person) {
  const title = person.position.charAt(0).toLocaleLowerCase("ru") + person.position.slice(1);
  return `${person.honorable ? "достопочтенный " : ""}${title} ${person.name}`;
}

function CourtPanel({ judges, secretaries }: Pick<Row, "judges" | "secretaries">) {
  const [chair, ...panel] = judges;
  return (
    <div className="doc-text mt-2 text-sm leading-5 text-muted">
      {!chair ? "Состав суда не назначен." : panel.length === 0 ? (
        <>Рассматривает {personLabel(chair)}.</>
      ) : (
        <>
          <div className="font-medium text-ink">Состав суда:</div>
          <span className="sm:block">
            Председательствующий: {personLabel(chair)}
            <span className="hidden sm:inline">,</span><span className="sm:hidden">; </span>
          </span>
          <span className="sm:block">Судьи коллегии: </span>
          {panel.map((judge, index) => (
            <span className="sm:block" key={`${judge.name}-${index}`}>{personLabel(judge)}{index === panel.length - 1 ? "." : ", "}</span>
          ))}
        </>
      )}
      {secretaries.length > 0 && (
        <div>{secretaries.length === 1 ? "Секретарь" : "Секретари"}: {secretaries.map((person) =>
          /^секретарь$/iu.test(person.position) && !person.honorable ? person.name : personLabel(person)
        ).join(", ")}.</div>
      )}
    </div>
  );
}

export default function DocketPage() {
  const [data, setData] = useState<DocketData | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch("/api/docket", { cache: "no-store" });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || "Не удалось загрузить расписание");
      setData(result);
      setError("");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Не удалось загрузить расписание");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => runAfterEffect(load), [load]);

  const row = (item: Row) => {
    const date = formatInZone(item.hearingAt, data!.timezone).replace(", ", " в ");
    const content = (
      <div className="min-w-0 space-y-1">
        <div className="doc-text text-sm font-medium text-muted tabular-nums lining-nums">
          {item.court} <span className="text-faint">|</span> <time dateTime={item.hearingAt} className="whitespace-nowrap">{date}</time>
        </div>
        <div className="doc-text font-semibold">{item.title}</div>
        <div className="doc-text text-sm text-muted">
          {item.hearingPlaceLabel || "Место не указано"}
          {item.status && (
            <> | <span className="font-semibold text-gold-ink">Статус</span>&nbsp;{item.status.name}</>
          )}
        </div>
        <CourtPanel judges={item.judges} secretaries={item.secretaries} />
      </div>
    );
    const className = "list-row items-start! last:border-b-0";
    const key = `${item.hearingAt}-${item.href ?? item.title}`;
    if (!item.href) return <div key={key} className={className}>{content}</div>;
    if (item.href.startsWith("/cases/")) return <Link key={key} href={item.href} className={className}>{content}</Link>;
    return <a key={key} href={item.href} target="_blank" rel="noopener noreferrer" className={className}>{content}</a>;
  };

  const table = (rows: Row[], emptyTitle: string) => (
    <div className="card overflow-hidden">
      <AsyncState loading={loading && !data} error={error} empty={!rows.length} emptyTitle={emptyTitle} onRetry={load} loadingLabel="Загружаем расписание…">
        {rows.map(row)}
      </AsyncState>
    </div>
  );

  return (
    <div className="page-shell">
      <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-2 max-[360px]:gap-x-2">
        <h2 className="text-lg font-bold">Предстоящие</h2>
        {data?.calendarUrl && (
          <a
            href={data.calendarUrl}
            className="inline-flex items-center gap-1.5 rounded-lg border border-rule-strong px-2.5 py-1.5 text-xs font-medium text-muted transition-colors hover:bg-inset hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 max-[360px]:px-1.5"
          >
            <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" className="size-4 max-[360px]:hidden" stroke="currentColor" strokeWidth="1.5">
              <rect x="3" y="4.5" width="14" height="12" rx="2" />
              <path d="M6.5 3v3M13.5 3v3M3 8h14" />
            </svg>
            Перейти к календарю
          </a>
        )}
      </div>
      {table(data?.upcoming ?? [], "Пока пусто")}
      <h2 className="mb-2 mt-6 text-lg font-bold">Прошедшие</h2>
      {table(data?.past ?? [], "Пока пусто")}
    </div>
  );
}
