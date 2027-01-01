"use client";

import Link from "next/link";
import { use, useCallback, useEffect, useState } from "react";
import { useConfirm } from "@/components/ui/ConfirmDialog";
import { ErrorState, Loading } from "@/components/ui/States";
import { useToast } from "@/components/ui/Toast";
import { useViewer } from "@/components/ViewerProvider";
import { SIDE_LABEL, formatInZone } from "@/lib/ui/format";
import { runAfterEffect } from "@/lib/ui/run-after-effect";

/* eslint-disable @typescript-eslint/no-explicit-any */
export default function PacketPage(props: { params: Promise<{ id: string }> }) {
  const params = use(props.params);
  const [item, setItem] = useState<any>(null);
  const [error, setError] = useState("");
  const [removing, setRemoving] = useState("");
  const ask = useConfirm();
  const toast = useToast();
  const canDelete = Boolean(useViewer().viewer?.access.canManageCases);
  const load = useCallback(() => {
    setError("");
    fetch(`/api/cases/${params.id}`, { cache: "no-store" })
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d.error || "Не удалось загрузить материалы");
        return d;
      })
      .then(setItem)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : "Не удалось загрузить материалы"));
  }, [params.id]);
  useEffect(() => runAfterEffect(load), [load]);
  async function removeAct(d: { id: string; title: string; documentNumber: string | null }) {
    const ok = await ask({ title: `Удалить акт «${d.documentNumber || d.title}»?`, confirmLabel: "Удалить", tone: "danger" });
    if (!ok) return;
    setRemoving(d.id);
    try {
      const r = await fetch(`/api/documents/${d.id}`, { method: "DELETE" });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) {
        toast(data.error || "Не удалось удалить акт", "error");
        return;
      }
      toast("Акт удалён", "ok");
      load();
    } finally {
      setRemoving("");
    }
  }
  if (error) return <ErrorState message={error} onRetry={load} />;
  if (!item) return <Loading label="Готовим материалы обращения…" />;
  return (
    <main className="mx-auto max-w-[860px] bg-white p-10 text-[#142033]">
      <div className="print:hidden! mb-6 flex justify-between">
        <Link href={`/cases/${item.id}`} className="btn btn-secondary">← Назад</Link>
        <button className="btn btn-primary" onClick={() => window.print()}>Печать</button>
      </div>
      <div className="text-center text-[10px] font-bold uppercase tracking-[.28em] text-[#7a1f2b]">Материалы обращения</div>
      <h1 className={`doc-text mt-2 text-center font-sans text-2xl font-bold`}>{item.title}</h1>
      <p className="mt-2 text-center text-sm">
        Статус: {item.status?.name || "—"}
        {item.hearingAt ? ` · Заседание ${formatInZone(item.hearingAt, item.timezone)}, ${item.hearingPlaceLabel || ""}` : ""}
      </p>
      <h2 className="mt-8 border-b pb-1 font-sans text-lg font-bold">Состав и стороны</h2>
      {item.assignments.map((a: any) => <p key={a.memberId + a.role} className="doc-text">{a.name} — {a.role}</p>)}
      {item.participants.map((p: any) => <p key={p.id} className="doc-text">{p.externalName} — {SIDE_LABEL[p.side] || p.side}</p>)}
      <h2 className="mt-8 border-b pb-1 font-sans text-lg font-bold">Документы</h2>
      {item.documents.map((d: any) => (
        <p key={d.id} className="doc-text">
          {d.documentNumber || "б/н"} · {d.title}{d.voidedAt ? "аннулирован" : ""}
          {canDelete && !d.voidedAt && (
            <button className={`print:hidden! btn btn-danger ml-3 py-1!`} onClick={() => void removeAct(d)} disabled={removing === d.id}>
              {removing === d.id ? "Удаляем…" : "Удалить"}
            </button>
          )}
        </p>
      ))}
      <h2 className="mt-8 border-b pb-1 font-sans text-lg font-bold">Доказательства</h2>
      {item.evidence.map((e: any) => <p key={e.id} className="doc-text">{e.exhibit} · {e.title}{e.note ? ` — ${e.note}` : ""}</p>)}
      <h2 className="mt-8 border-b pb-1 font-sans text-lg font-bold">Ходатайства</h2>
      {item.motions.map((m: any) => <p key={m.id} className="doc-text">{m.title}: {m.resolution || m.status}</p>)}
    </main>
  );
}
