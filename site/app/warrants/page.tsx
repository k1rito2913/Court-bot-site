"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import WarrantCreateForm from "@/components/WarrantCreateForm";
import { useViewer } from "@/components/ViewerProvider";
import { AsyncState } from "@/components/ui/States";
import { COURT_TIMEZONE } from "@/lib/timezone";
import { formatInZone } from "@/lib/ui/format";
import { WARRANT_STATUSES, WARRANT_TYPES, warrantTypeLabel } from "@/lib/warrants";

type Warrant = { id: string; number: string; subject: string; status: string; type: string; createdAt: string; expiresAt: string | null };
const PAGE_SIZE = 25;

// Ордера.
export default function WarrantsPage() {
  const router = useRouter();
  const [items, setItems] = useState<Warrant[]>([]);
  const [total, setTotal] = useState(0);
  const [pageSize, setPageSize] = useState(PAGE_SIZE);
  const [q, setQ] = useState("");
  const [type, setType] = useState("");
  const [sel, setSel] = useState<Warrant | null>(null);
  const [creating, setCreating] = useState(false);
  const { viewer } = useViewer();
  const me = viewer
    ? {
        displayName: viewer.user.signerName || viewer.user.name,
        position: viewer.user.signerPosition || viewer.user.position || viewer.user.positions[0] || "",
        signatureImage: viewer.user.signatureImage,
      }
    : null;
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    try {
      const p = new URLSearchParams({ page: "1", pageSize: String(pageSize) });
      if (q.trim()) p.set("q", q.trim());
      if (type) p.set("type", type);
      const r = await fetch("/api/warrants?" + p.toString(), { cache: "no-store", signal });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(data.error || "Не удалось загрузить ордера");
      const list: Warrant[] = Array.isArray(data.items) ? data.items : [];
      setItems(list);
      setTotal(data.total || 0);
      setError("");
      setSel((current) => (current && list.some((w) => w.id === current.id) ? current : list[0] ?? null));
    } catch (e) {
      if ((e as Error)?.name === "AbortError") return;
      setError(e instanceof Error ? e.message : "Не удалось загрузить ордера");
    } finally {
      setLoading(false);
    }
  }, [q, type, pageSize]);

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => void load(controller.signal), 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [load]);


  if (creating) {
    return (
      <main className="page-shell flex flex-col xl:h-[calc(100dvh-56px)] xl:pb-[1.35rem]">
        <div className="page-head">
          <div>
            <div className="text-muted text-[.78rem] font-semibold">Ордера</div>
            <h1 className="page-title">Авторизация ордера</h1>
          </div>
          <button type="button" className="btn btn-secondary" onClick={() => setCreating(false)}>
            К реестру
          </button>
        </div>
        <div className="card p-5 xl:min-h-0 xl:flex-1">
          <WarrantCreateForm
            me={me}
            onCreated={(id) => {
              setCreating(false);
              router.push(`/warrants/${id}`);
            }}
          />
        </div>
      </main>
    );
  }

  return (
    <main className={`split lg:grid-cols-[minmax(260px,38%)_1fr]`}>
      <section className="split-list">
        <div className="flex justify-end border-b border-rule px-3 py-3">
          <button type="button" className={`btn btn-primary py-1.5!`} onClick={() => setCreating(true)}>
            Авторизовать ордер
          </button>
        </div>
        <div className="grid grid-cols-[1fr_90px] gap-1 border-b border-rule p-2">
          <input
            className={`field py-1.5!`}
            type="search"
            aria-label="Поиск по ордерам"
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setPageSize(PAGE_SIZE);
            }}
            placeholder="Номер / лицо"
          />
          <select
            className={`field py-1.5!`}
            aria-label="Вид ордера"
            value={type}
            onChange={(e) => {
              setType(e.target.value);
              setPageSize(PAGE_SIZE);
            }}
          >
            <option value="">Все</option>
            {WARRANT_TYPES.map((x) => (
              <option key={x.id} value={x.id}>{x.code}</option>
            ))}
          </select>
        </div>
        <AsyncState
          loading={loading && !items.length}
          error={error}
          empty={!items.length}
          emptyTitle={"Пока пусто"}
          onRetry={() => void load()}
          loadingLabel="Загружаем ордера…"
        >
          {items.map((w) => (
            <button key={w.id} onClick={() => setSel(w)} className={`list-row w-full text-left ${sel?.id === w.id ? "bg-accent-soft" : ""}`}>
              <div className="tabular-nums lining-nums text-xs text-accent">{w.number}</div>
              <div className="truncate">{w.subject}</div>
              <div className="mt-1 text-[11px] text-muted">{WARRANT_STATUSES[w.status] || w.status} · {w.type}</div>
            </button>
          ))}
          {items.length < total && (
            <div className="p-3">
              <button className={`btn btn-secondary w-full`} onClick={() => setPageSize((size) => size + PAGE_SIZE)} disabled={loading}>
                Показать ещё ({total - items.length})
              </button>
            </div>
          )}
        </AsyncState>
      </section>
      <aside className={`split-inspect p-5`}>
        {sel ? (
          <div>
            <div className="tabular-nums lining-nums text-accent">{sel.number}</div>
            <div className="mt-1 text-xl font-semibold">{sel.subject}</div>
            <p className="mt-1 text-sm text-muted">{warrantTypeLabel(sel.type)}</p>
            <dl className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <dt className="meta-label">Статус</dt>
                <dd className="meta-value">{WARRANT_STATUSES[sel.status] || sel.status}</dd>
              </div>
              <div>
                <dt className="meta-label">Выдан</dt>
                <dd className="meta-value">{formatInZone(sel.createdAt, COURT_TIMEZONE)}</dd>
              </div>
              <div>
                <dt className="meta-label">Срок</dt>
                <dd className="meta-value">До {sel.expiresAt ? formatInZone(sel.expiresAt, COURT_TIMEZONE) : "Не указан"}</dd>
              </div>
            </dl>
            <div className="mt-4 flex gap-2">
              <Link href={`/warrants/${sel.id}`} className="btn btn-primary">Бланк</Link>
              <Link href="/registry" className="btn btn-secondary">В реестре</Link>
            </div>
          </div>
        ) : (
          <p className="text-sm text-muted">Выберите ордер или авторизуйте новый.</p>
        )}
      </aside>
    </main>
  );
}
