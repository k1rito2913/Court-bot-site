"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { type ComponentProps, use, useCallback, useEffect, useState } from "react";
import ServerPreview, { downloadPages, storedImages, type RenderedPage } from "@/components/doc/ServerPreview";
import WarrantSheet from "@/components/WarrantSheet";
import BbcodeCopy from "@/components/BbcodeCopy";
import { WARRANT_NUMBER_MAX, WARRANT_STATUSES, normalizeWarrantNumber, warrantKind, warrantNumberError } from "@/lib/warrants";
import { warrantBbcode } from "@/lib/bbcode";
import { useConfirm } from "@/components/ui/ConfirmDialog";
import { useToast } from "@/components/ui/Toast";
import { runAfterEffect } from "@/lib/ui/run-after-effect";

type Warrant = ComponentProps<typeof WarrantSheet>["warrant"] & { id: string; canManage?: boolean; canDelete?: boolean; issuedById?: string | null; case?: { id?: string; title?: string | null } | null };
type CaseOption = { id: string; title: string };

export default function WarrantCard(props: { params: Promise<{ id: string }> }) {
  const params = use(props.params);
  const router = useRouter();
  const toast = useToast();
  const ask = useConfirm();
  const [item, setItem] = useState<Warrant | null>(null);
  const [error, setError] = useState("");
  const [actionError, setActionError] = useState("");
  const [extendHours, setExtendHours] = useState("24");
  const [numberDraft, setNumberDraft] = useState("");
  const [cases, setCases] = useState<CaseOption[]>([]);
  const [render, setRender] = useState<{ version: number; images: RenderedPage[] } | null>(null);
  const [rendering, setRendering] = useState(0);
  const [renderLoadedFor, setRenderLoadedFor] = useState<string | null>(null);
  const renderPending = renderLoadedFor !== params.id;
  const renderFailed = !renderPending && !render;

  const load = useCallback(async () => {
    const r = await fetch(`/api/warrants/${params.id}`, { cache: "no-store" });
    const data = await r.json();
    if (!r.ok) { setError(data.error || "Ордер не найден"); return; }
    setItem(data);
    setNumberDraft(data.number);
  }, [params.id]);

  useEffect(() => runAfterEffect(load), [load]);
  useEffect(() => {
    let cancelled = false;
    fetch(`/api/warrants/${params.id}/render`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!cancelled && data?.render?.images?.length) setRender(data.render);
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setRenderLoadedFor(params.id);
      });
    return () => {
      cancelled = true;
    };
  }, [params.id]);
  useEffect(() => {
    if (!item?.canManage) return;
    fetch("/api/cases?scope=all&pageSize=100", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setCases(Array.isArray(d?.cases) ? d.cases.map((c: CaseOption) => ({ id: c.id, title: c.title })) : []))
      .catch(() => undefined);
  }, [item?.canManage]);

  async function patch(body: Record<string, unknown>) {
    setRendering((n) => n + 1);
    try {
      const r = await fetch("/api/warrants", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: params.id, ...body }) });
      const data = await r.json().catch(() => ({}));
      setActionError(r.ok ? "" : data.error || "Действие не выполнено");
      if (r.ok && data.render?.images?.length) setRender(data.render);
    } catch {
      setActionError("Действие не выполнено");
    } finally {
      setRendering((n) => n - 1);
    }
    load();
  }

  const [deleting, setDeleting] = useState(false);
  async function remove() {
    const ok = await ask({ title: "Удалить ордер?", confirmLabel: "Удалить", tone: "danger" });
    if (!ok) return;
    setDeleting(true);
    try {
      const r = await fetch(`/api/warrants/${params.id}`, { method: "DELETE" });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(data.error || "Не удалось удалить ордер");
      toast("Ордер удалён", "ok");
      router.push("/warrants");
    } catch (e) {
      toast(e instanceof Error ? e.message : "Не удалось удалить ордер", "error");
      setDeleting(false);
    }
  }

  if (error) return <main className="page-shell"><div className={`card p-6 text-danger`}>{error}</div></main>;
  if (!item) return <main className="page-shell"><div className={`card p-10 text-center text-muted`}>Загрузка ордера…</div></main>;

  const kind = warrantKind(item.type);

  return (
    <main className="page-shell">
      <div className="mx-auto grid max-w-[1200px] gap-6 xl:grid-cols-[320px_1fr]">
        <aside className={`card h-fit p-4`}>
          <div className="tabular-nums lining-nums text-sm text-accent">{item.number}</div>
          <h1 className={`page-title mt-1`}>{kind.name}</h1>
          <p className="page-description">{WARRANT_STATUSES[item.status] || item.status}</p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Link href="/warrants" className="btn btn-secondary">Реестр</Link>
            <button type="button" className="btn btn-secondary" disabled={!render} onClick={() => render && void downloadPages(storedImages(render.images))}>
              Скачать
            </button>
            <BbcodeCopy text={warrantBbcode(item)} />
          </div>
          {actionError && (
            <div className="mt-4 text-sm text-danger" role="alert">
              {actionError}
            </div>
          )}
          {item.canDelete && (
            <div className="mt-3">
              <button type="button" className={`btn btn-danger py-1.5!`} onClick={() => void remove()} disabled={deleting}>
                {deleting ? "Удаляем…" : "Удалить ордер"}
              </button>
            </div>
          )}
          {item.canManage && (
            <div className="mt-6 space-y-3">
              <div className="text-xs uppercase tracking-wider text-muted">Реквизиты</div>
              <div className="block text-sm">
                Номер ордера
                <div className="mt-1 flex gap-2">
                  <input className={`field tabular-nums lining-nums`} value={numberDraft} maxLength={WARRANT_NUMBER_MAX} onChange={(e) => setNumberDraft(e.target.value)} />
                  <button className="btn btn-secondary" disabled={Boolean(warrantNumberError(numberDraft)) || normalizeWarrantNumber(numberDraft) === item.number} onClick={() => patch({ number: numberDraft })}>
                    Сохранить
                  </button>
                </div>
                {warrantNumberError(numberDraft) && <span className="mt-1 block text-xs text-danger">{warrantNumberError(numberDraft)}</span>}
              </div>
              <div className="block text-sm">
                Обращение
                <select className={`field mt-1`} value={item.case?.id ?? ""} onChange={(e) => patch({ caseId: e.target.value || null })}>
                  <option value="">Без обращения</option>
                  {item.case?.id && !cases.some((c) => c.id === item.case?.id) && <option value={item.case.id}>{item.case.title}</option>}
                  {cases.map((c) => (
                    <option key={c.id} value={c.id}>{c.title}</option>
                  ))}
                </select>
              </div>
            </div>
          )}
          {item.status === "ACTIVE" && (
            <div className="mt-6 space-y-3">
              <div className="text-xs uppercase tracking-wider text-muted">Исполнение</div>
              <button className={`btn btn-primary w-full`} onClick={() => patch({ status: "EXECUTED" })}>Исполнен</button>
              <div className="flex gap-2">
                <input className="field" value={extendHours} onChange={(e) => setExtendHours(e.target.value)} />
                <button className="btn btn-secondary" onClick={() => patch({ extendHours })}>+часов</button>
              </div>
              <button className={`btn btn-secondary w-full`} onClick={() => patch({ status: "SUSPENDED" })}>Приостановить</button>
              <button className={`btn btn-danger w-full`} onClick={() => patch({ status: "REVOKED" })}>Отозвать</button>
            </div>
          )}
        </aside>
        <div className="overflow-auto">
          {!renderFailed && (
            <ServerPreview images={render ? storedImages(render.images) : []} download={false} loading={rendering > 0 || renderPending} />
          )}
        </div>
      </div>
    </main>
  );
}
