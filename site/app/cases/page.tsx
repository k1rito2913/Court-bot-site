"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { AsyncState } from "@/components/ui/States";
import { formatInZone, statusBadgeStyle } from "@/lib/ui/format";

type CaseRow = {
  id: string;
  title: string;
  author: string | null;
  environment: { id: string; label: string } | null;
  status: { id: string; name: string; color: string } | null;
  hearingAt: string | null;
  hearingPlaceLabel: string | null;
  assignments: { name: string; role: string }[];
  assigned: boolean;
  isOverdue: boolean;
  pendingApproval: { statusName: string } | null;
};

const PAGE_SIZE = 25;

export default function CasesPage() {
  const [scope, setScope] = useState<"mine" | "all">("mine");
  const [q, setQ] = useState("");
  const [statusId, setStatusId] = useState("");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<{ cases: CaseRow[]; statuses: { id: string; name: string }[]; timezone: string; total: number } | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const p = new URLSearchParams({ scope, page: String(page), pageSize: String(PAGE_SIZE) });
      if (q.trim()) p.set("q", q.trim());
      if (statusId) p.set("statusId", statusId);
      const r = await fetch(`/api/cases?${p}`, { cache: "no-store" });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) {
        setError(d.error || "Не удалось загрузить обращения");
        return;
      }
      setError("");
      setData(d);
    } catch {
      setError("Сервер не отвечает. Проверьте соединение и повторите.");
    } finally {
      setLoading(false);
    }
  }, [scope, q, statusId, page]);

  useEffect(() => {
    const t = setTimeout(load, 200);
    return () => clearTimeout(t);
  }, [load]);

  const pages = Math.max(1, Math.ceil((data?.total || 0) / PAGE_SIZE));

  return (
    <div className="page-shell">

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <button className={scope === "mine" ? "btn btn-primary" : "btn btn-secondary"} onClick={() => { setScope("mine"); setPage(1); }}>Мои</button>
        <button className={scope === "all" ? "btn btn-primary" : "btn btn-secondary"} onClick={() => { setScope("all"); setPage(1); }}>Все</button>
        <input className={`field w-72!`} aria-label="Поиск по названию" placeholder="Поиск по названию" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
        <select className={`field w-56!`} aria-label="Статус обращения" value={statusId} onChange={(e) => { setStatusId(e.target.value); setPage(1); }}>
          <option value="">Все статусы</option>
          {data?.statuses.map((s) => (
            <option key={s.id} value={s.id}>{s.name}</option>
          ))}
        </select>
      </div>
      <div className={`card overflow-hidden`}>
        <AsyncState
          loading={loading && !data}
          error={error}
          empty={!data?.cases.length}
          emptyTitle={"Пока пусто"}
          onRetry={load}
          loadingLabel="Загружаем обращения…"
        >
          {(data?.cases || []).map((c) => (
            <Link key={c.id} href={`/cases/${c.id}`} className={`list-row items-start!`}>
              <div className="min-w-0 flex-1">
                <div className={`doc-text font-semibold`}>{c.title}</div>
                <div className={`doc-text mt-1 text-xs text-muted`}>
                  {c.author ? `Автор: ${c.author} · ` : ""}
                  {c.assignments.length ? `Состав: ${c.assignments.map((a) => a.name).join(", ")}` : "Судья не назначен"}
                  {c.hearingAt && data ? ` · Заседание ${formatInZone(c.hearingAt, data.timezone)}${c.hearingPlaceLabel ? `, ${c.hearingPlaceLabel}` : ""}` : ""}
                </div>
              </div>
              <div className="flex flex-none flex-wrap items-center justify-end gap-2">
                {c.isOverdue && <span className="badge tone-danger">просрочено</span>}
                {c.pendingApproval && <span className="badge tone-accent">ждёт ПВС: {c.pendingApproval.statusName}</span>}
                {c.assigned && <span className="badge tone-accent">моё</span>}
                {c.environment && <span className="badge tone-neutral" title="Окружение">{c.environment.label}</span>}
                {c.status && <span className="badge tone-neutral" style={statusBadgeStyle(c.status.color)}>{c.status.name}</span>}
              </div>
            </Link>
          ))}
        </AsyncState>
      </div>
      {pages > 1 && (
        <div className="pager">
          <button className="btn btn-secondary" onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page <= 1 || loading}>
            ← Назад
          </button>
          <span className="pager-info">Страница {page} из {pages} · всего {data?.total ?? 0}</span>
          <button className="btn btn-secondary" onClick={() => setPage((p) => Math.min(pages, p + 1))} disabled={page >= pages || loading}>
            Вперёд →
          </button>
        </div>
      )}
    </div>
  );
}
