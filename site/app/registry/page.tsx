"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useConfirm } from "@/components/ui/ConfirmDialog";
import { AsyncState } from "@/components/ui/States";
import { useToast } from "@/components/ui/Toast";
import { useViewer } from "@/components/ViewerProvider";
import { formatInZone } from "@/lib/ui/format";
import { COURT_TIMEZONE } from "@/lib/timezone";
import { WARRANT_STATUSES } from "@/lib/warrants";

type Kind = "all" | "acts" | "warrants";
type Row = {
  kind: "act" | "warrant";
  id: string;
  code: string | null;
  title: string;
  number: string | null;
  meta: string;
  status: string | null;
  href: string;
  createdAt: string;
};

const PAGE_SIZE = 25;
const TABS: { id: Kind; label: string }[] = [
  { id: "all", label: "Все" },
  { id: "acts", label: "Документооборот" },
  { id: "warrants", label: "Ордера" },
];

// Реестр.
export default function RegistryPage() {
  const [items, setItems] = useState<Row[]>([]);
  const [counts, setCounts] = useState({ total: 0, acts: 0, warrants: 0 });
  const [page, setPage] = useState(1);
  const [kind, setKind] = useState<Kind>("all");
  const [q, setQ] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [removing, setRemoving] = useState("");
  const ask = useConfirm();
  const toast = useToast();
  const canDelete = Boolean(useViewer().viewer?.access.canManageCases);

  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ kind, page: String(page), pageSize: String(PAGE_SIZE) });
      if (q.trim()) params.set("q", q.trim());
      const r = await fetch(`/api/registry?${params}`, { cache: "no-store", signal });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(data.error || "Не удалось загрузить реестр");
      setItems(data.items || []);
      setCounts({ total: data.total || 0, acts: data.acts || 0, warrants: data.warrants || 0 });
      setError("");
    } catch (e) {
      if ((e as Error)?.name === "AbortError") return;
      setError(e instanceof Error ? e.message : "Не удалось загрузить реестр");
    } finally {
      setLoading(false);
    }
  }, [page, q, kind]);

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => void load(controller.signal), 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [load]);

  async function removeAct(row: Row) {
    const ok = await ask({ title: `Удалить акт «${row.code || row.title}»?`, confirmLabel: "Удалить", tone: "danger" });
    if (!ok) return;
    setRemoving(row.id);
    try {
      const r = await fetch(`/api/documents/${row.id}`, { method: "DELETE" });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) {
        toast(d.error || "Не удалось удалить акт", "error");
        return;
      }
      toast("Акт удалён", "ok");
      await load();
    } finally {
      setRemoving("");
    }
  }

  const pages = Math.max(1, Math.ceil(counts.total / PAGE_SIZE));

  return (
    <main className="page-shell">
      
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="flex gap-1" role="tablist" aria-label="Что показывать">
          {TABS.map((tab) => (
            <button
              key={tab.id}
              role="tab"
              aria-selected={kind === tab.id}
              className={kind === tab.id ? `btn btn-primary py-1.5!` : `btn btn-secondary py-1.5!`}
              onClick={() => {
                setKind(tab.id);
                setPage(1);
              }}
            >
              {tab.label}
            </button>
          ))}
        </div>
        <input
          className={`field w-80!`}
          type="search"
          aria-label="Поиск по реестру"
          placeholder="Код или название документа"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setPage(1);
          }}
        />
      </div>
      <div className={`card overflow-hidden`}>
        <AsyncState
          loading={loading && !items.length}
          error={error}
          empty={!items.length}
          emptyTitle={ "Пока пусто" }
          onRetry={() => void load()}
          loadingLabel="Загружаем реестр…"
        >
          {items.map((row) => (
            <div key={`${row.kind}-${row.id}`} className="list-row">
              <Link href={row.href} className="min-w-0">
                <div className={`doc-text font-medium`}>
                  {row.code || <span className="text-muted">Код не указан</span>}
                </div>
                <div className={`doc-text text-sm`}>{row.title}</div>
                <div className={`doc-text text-xs text-muted`}>{row.meta} · {formatInZone(row.createdAt, COURT_TIMEZONE)}</div>
              </Link>
              <div className="flex flex-none items-center gap-3">
                <span className={row.kind === "warrant" ? "badge tone-accent" : "badge tone-neutral"}>{row.kind === "warrant" ? "Ордер" : "Акт"}</span>
                {row.kind === "warrant" && row.status && (
                  <span className={row.status === "ACTIVE" ? "badge tone-ok" : row.status === "REVOKED" ? "badge tone-danger" : "badge tone-accent"}>
                    {WARRANT_STATUSES[row.status] || row.status}
                  </span>
                )}
                {row.kind === "act" && row.status === "VOIDED" && <span className="badge tone-danger">Аннулирован</span>}
                {canDelete && row.kind === "act" && row.status !== "VOIDED" && (
                  <button className={`btn btn-danger py-1.5!`} onClick={() => void removeAct(row)} disabled={removing === row.id}>
                    {removing === row.id ? "Удаляем…" : "Удалить"}
                  </button>
                )}
              </div>
            </div>
          ))}
        </AsyncState>
      </div>
      {pages > 1 && (
        <div className="pager">
          <button className="btn btn-secondary" onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page <= 1 || loading}>
            ← Назад
          </button>
          <span className="pager-info">Страница {page} из {pages}</span>
          <button className="btn btn-secondary" onClick={() => setPage((p) => Math.min(pages, p + 1))} disabled={page >= pages || loading}>
            Вперёд →
          </button>
        </div>
      )}
    </main>
  );
}
