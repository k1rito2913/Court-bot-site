import { usePageTitle, useUrlParam } from "../api/url-state";
import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api, useNotifications, type NotificationItem } from "../api/hooks";
import { notificationEventLabel } from "../api/types";
import { useToast } from "../components/Toast";
import { EmptyState, ErrorState, LoadingState, PageHeader, SegmentedControl, StatCard, feed } from "../components/ui";
import { dayTitle } from "./Audit";
import { MOSCOW_TZ } from "../moscow";

type Status = NotificationItem["status"];

const STATUS_LABELS: Record<Status, string> = {
  PENDING: "Ожидает",
  PROCESSING: "В работе",
  SENT: "Отправлено",
  FAILED: "Ошибка",
  SKIPPED: "Пропущено",
  AWAITING_CHANNEL: "Ждёт канал",
};

const STATUS_KIND: Record<Status, string> = {
  PENDING: "restore",
  PROCESSING: "update",
  SENT: "create",
  FAILED: "delete",
  SKIPPED: "warn",
  AWAITING_CHANNEL: "warn",
};

const FILTERS: { value: "" | Status; label: string }[] = [
  { value: "", label: "Все" },
  { value: "PENDING", label: "Ожидают" },
  { value: "AWAITING_CHANNEL", label: "Ждут канал" },
  { value: "SENT", label: "Отправлены" },
  { value: "FAILED", label: "С ошибкой" },
  { value: "SKIPPED", label: "Пропущены" },
];

export default function Notifications({ serverId }: { serverId: string }) {
  const notifications = useNotifications(serverId);
  const client = useQueryClient();
  const { notify } = useToast();
  const [filter, setFilter] = useUrlParam<"" | Status>("status", ["", "PENDING", "AWAITING_CHANNEL", "SENT", "FAILED", "SKIPPED"], "");
  usePageTitle("Уведомления");

  const [retrying, setRetrying] = useState<string | null>(null);

  const retry = async (id: string) => {
    setRetrying(id);
    try {
      await api.post(`/api/servers/${serverId}/notifications/${id}/retry`);
      await client.invalidateQueries({ queryKey: ["notifications", serverId] });
      notify("Уведомление возвращено в очередь");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Не удалось повторить отправку", "error");
    } finally {
      setRetrying(null);
    }
  };

  const items = useMemo(() => notifications.data?.items ?? [], [notifications.data]);
  const counts = useMemo(() => {
    const out: Record<Status, number> = { PENDING: 0, PROCESSING: 0, SENT: 0, FAILED: 0, SKIPPED: 0, AWAITING_CHANNEL: 0 };
    for (const item of items) out[item.status] += 1;
    return out;
  }, [items]);
  const shown = filter ? items.filter((item) => item.status === filter || (filter === "PENDING" && item.status === "PROCESSING")) : items;
  const groups = useMemo(() => {
    const out: { day: string; items: NotificationItem[] }[] = [];
    for (const item of shown) {
      const day = dayTitle(item.createdAt);
      const last = out[out.length - 1];
      if (last && last.day === day) last.items.push(item);
      else out.push({ day, items: [item] });
    }
    return out;
  }, [shown]);

  if (notifications.isLoading) return <LoadingState />;
  if (notifications.isError) return <ErrorState error={notifications.error} />;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Центр уведомлений"
      />

      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,11rem),1fr))] gap-3">
        <StatCard label="Ожидают" value={counts.PENDING + counts.PROCESSING} />
        <StatCard label="Ждут канал" value={counts.AWAITING_CHANNEL} />
        <StatCard label="Отправлены" value={counts.SENT} />
        <StatCard label="С ошибкой" value={counts.FAILED} />
        <StatCard label="Пропущены" value={counts.SKIPPED} />
      </div>

      <div>
        <SegmentedControl value={filter} options={FILTERS} onChange={setFilter} />
      </div>

      {shown.length === 0 && (
        <EmptyState title={"Уведомлений нет"} />
      )}

      {groups.map((group) => (
        <section key={group.day} className={feed.day} aria-label={group.day}>
          <h2 className={feed.dayTitle}>{group.day}</h2>
          <ol className={feed.list}>
            {group.items.map((item) => {
              const when = item.sentAt ?? item.failedAt ?? item.createdAt;
              return (
                <li key={item.id}>
                  <article className={`${feed.row} ${feed.accent[STATUS_KIND[item.status]]}`}>
                    <div className={feed.top}>
                      <span className="font-medium text-ink">{notificationEventLabel(item.eventType)}</span>
                      <span className={feed.sub}>
                        <span>{STATUS_LABELS[item.status]}</span>
                        {item.attempts > 0 && <span>попыток: {item.attempts}</span>}
                      </span>
                    </div>
                    <time className={feed.time} dateTime={item.createdAt} title={new Date(item.createdAt).toLocaleString("ru-RU", { timeZone: MOSCOW_TZ })}>
                      {new Date(item.createdAt).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit", timeZone: MOSCOW_TZ })}
                    </time>
                    <p className={feed.summary}>
                      {item.status === "SENT"
                        ? `Отправлено${item.sentAt ? ` в ${new Date(when).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit", timeZone: MOSCOW_TZ })}` : ""}`
                        : item.status === "PENDING" || item.status === "PROCESSING"
                          ? `В очереди до ${new Date(item.scheduledFor).toLocaleString("ru-RU", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", timeZone: MOSCOW_TZ })}`
                          :
                            (item.lastError ?? STATUS_LABELS[item.status])}
                    </p>
                    <div className={feed.side}>
                      {(item.status === "FAILED" || item.status === "SKIPPED") && (
                        <button type="button" className="btn btn-compact btn-secondary disabled:cursor-default disabled:opacity-60" disabled={retrying === item.id} onClick={() => void retry(item.id)}>
                          {retrying === item.id ? "Отправляем…" : "Повторить"}
                        </button>
                      )}
                    </div>
                  </article>
                </li>
              );
            })}
          </ol>
        </section>
      ))}
    </div>
  );
}
