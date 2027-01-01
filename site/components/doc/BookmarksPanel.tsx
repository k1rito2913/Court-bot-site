"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { useConfirm } from "@/components/ui/ConfirmDialog";
import { ErrorState, Loading } from "@/components/ui/States";
import { useToast } from "@/components/ui/Toast";
import { COURT_TIMEZONE } from "@/lib/timezone";
import { runAfterEffect } from "@/lib/ui/run-after-effect";

const ACTION =
  "inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md border border-rule bg-panel p-[5px] text-muted opacity-0 [transition:all_.15s] group-hover/sidebar-item:opacity-100";

type Item = { id: string; title: string; documentCode: string; templateId: string | null; updatedAt: string };

export function timeAgo(value: string | Date) {
  const seconds = Math.max(1, Math.round((Date.now() - new Date(value).getTime()) / 1000));
  const rtf = new Intl.RelativeTimeFormat("ru", { numeric: "always" });
  if (seconds < 60) return rtf.format(-seconds, "second");
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return rtf.format(-minutes, "minute");
  const hours = Math.round(minutes / 60);
  if (hours < 24) return rtf.format(-hours, "hour");
  const days = Math.round(hours / 24);
  if (days < 30) return rtf.format(-days, "day");
  return new Date(value).toLocaleDateString("ru-RU", { timeZone: COURT_TIMEZONE });
}

// Закладки.
export default function BookmarksPanel({ open, templateId, templateNumber, activeId, refreshKey, onClose }: { open: boolean; templateId?: string | null; templateNumber?: number; activeId?: string; refreshKey?: number; onClose: () => void }) {
  const router = useRouter();
  const ask = useConfirm();
  const toast = useToast();
  const [items, setItems] = useState<Item[] | null>(null);
  const [error, setError] = useState("");
  const [, tick] = useState(0);

  const load = useCallback(async () => {
    setError("");
    try {
      const r = await fetch(`/api/bookmarks${templateId ? `?templateId=${templateId}` : ""}`, { cache: "no-store" });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error((data as { error?: string }).error || "Не удалось загрузить закладки");
      setItems(Array.isArray(data) ? data : []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Не удалось загрузить закладки");
    }
  }, [templateId]);

  useEffect(() => {
    if (open) return runAfterEffect(load);
  }, [load, refreshKey, open]);

  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 15_000);
    return () => clearInterval(t);
  }, []);

  async function duplicate(item: Item) {
    const r = await fetch(`/api/bookmarks/${item.id}/duplicate`, { method: "POST" });
    if (r.ok) load();
  }

  async function remove(item: Item) {
    const ok = await ask({ title: `Точно удалить закладку?`, confirmLabel: "Удалить", tone: "danger" });
    if (!ok) return;
    const r = await fetch(`/api/bookmarks/${item.id}`, { method: "DELETE" });
    if (!r.ok) {
      const data = await r.json().catch(() => ({}));
      toast((data as { error?: string }).error || "Не удалось удалить закладку", "error");
      return;
    }
    if (item.id === activeId) router.push(item.templateId ? `/docflow/template/${item.templateId === templateId && templateNumber ? templateNumber : item.templateId}` : "/docflow");
    else load();
  }

  return (
    <div
      className={`bookmarks-sidebar print:hidden! ${open ? "is-open" : ""}`}
      aria-hidden={!open}
    >
      <div
        className={`fixed bottom-0 right-0 top-14 z-45 flex w-[340px] max-w-[92vw] flex-col overflow-hidden border-l border-l-rule bg-panel shadow-[-18px_0_40px_rgba(17,24,39,.12)] ${
          open
            ? "visible translate-x-0 [transition:translate_.28s_cubic-bezier(.2,.8,.2,1),visibility_0s]"
            : "invisible translate-x-[105%] [transition:translate_.28s_cubic-bezier(.2,.8,.2,1),visibility_0s_linear_.28s]"
        }`}
      >
        <div className="flex items-center justify-between border-b border-rule px-4 py-3">
          <div>
            <div className="text-base font-bold">Закладки</div>
          </div>

          <button
            type="button"
            className={`btn btn-secondary px-2.5! py-1.5!`}
            onClick={onClose}
            aria-label="Закрыть"
          >
            ✕
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto">
          {error && <ErrorState message={error} onRetry={load} />}

          {!error && items === null && (
            <Loading label="Загружаем закладки…" />
          )}

          {!error && items?.length === 0 && (
            <div className="p-4 text-sm text-muted">
              Пока пусто. Заполните документ и нажмите «Добавить закладку».
            </div>
          )}

          {items?.map((item) => (
            <Link
              key={item.id}
              href={`/docflow/bookmark/${item.id}`}
              className={`group/sidebar-item mx-3 my-2 box-border block w-[calc(100%-1.5rem)] rounded-lg border px-4 py-3.5 text-inherit no-underline [transition:border-color_.15s,background-color_.15s,box-shadow_.15s] ${
                item.id === activeId ? "border-focus bg-elevated shadow-[0_0_0_1px_var(--color-focus)]" : "border-rule bg-panel"
              }`}
            >
              <div className="block min-w-0">
                <div className={`doc-text text-sm font-semibold`}>
                  {item.documentCode || "\u00A0"}
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 min-w-0">
                <div className="text-xs text-muted">
                  {timeAgo(item.updatedAt)}
                </div>

                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    title="Дублировать"
                    className={`${ACTION} hover:text-inherit`}
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      duplicate(item);
                    }}
                  >
                    <svg
                      width="15"
                      height="15"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                    >
                      <rect
                        x="9"
                        y="9"
                        width="12"
                        height="12"
                        rx="2"
                      />
                      <path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1" />
                    </svg>
                  </button>

                  <button
                    type="button"
                    title="Удалить"
                    className={`${ACTION} hover:text-[#ef4444]`}
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      remove(item);
                    }}
                  >
                    <svg
                      width="15"
                      height="15"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                    >
                      <path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6" />
                    </svg>
                  </button>
                </div>
              </div>
            </Link>
          ))}
        </div>
      </div>
    </div>
  );

}
