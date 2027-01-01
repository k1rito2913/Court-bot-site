import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "../api/client";
import { useDirectory } from "../api/hooks";
import { ChannelPicker } from "../components/DiscordPicker";
import { useToast } from "../components/Toast";
import { Button, Field, Panel, Switch } from "../components/ui";
import { MOSCOW_TZ } from "../moscow";

type FeedState = {
  enabled: boolean;
  channelId: string | null;
  serverId: string | null;
  queue: { pending: number; sent24h: number; failed24h: number; lastError: string | null; lastSentAt: string | null };
};

// Отправка документов в Discord.
export function DocumentFeedSettings() {
  const client = useQueryClient();
  const { notify } = useToast();
  const feed = useQuery({
    queryKey: ["dev-document-feed"],
    queryFn: () => api.get<FeedState>("/api/dev/document-feed"),
    refetchInterval: 10_000,
  });
  const servers = useQuery({ queryKey: ["dev-servers"], queryFn: () => api.get<{ id: string; name: string; label: string }[]>("/api/servers") });
  const [serverId, setServerId] = useState("");
  const savedServer = feed.data?.serverId ?? "";
  const exists = (id: string) => Boolean(id) && (servers.data ?? []).some((server) => server.id === id);
  const pickedServer = exists(serverId) ? serverId : exists(savedServer) ? savedServer : (servers.data?.[0]?.id ?? "");
  const directory = useDirectory(pickedServer);

  const save = async (next: { enabled: boolean; channelId: string | null; serverId: string | null }, message: string) => {
    try {
      await api.put("/api/dev/document-feed", next);
      await client.invalidateQueries({ queryKey: ["dev-document-feed"] });
      notify(message);
    } catch (error) {
      notify(error instanceof Error ? error.message : "Не удалось сохранить", "error");
    }
  };

  if (!feed.data) return <Panel title="Отправка документов в Discord">Загружаем…</Panel>;
  const { enabled, channelId, queue } = feed.data;
  const onSavedServer = !channelId || !savedServer || savedServer === pickedServer;
  const savedServerName = (servers.data ?? []).find((server) => server.id === savedServer)?.name;

  return (
    <div className="flex flex-col gap-4">
      <Panel
        title="Отправка документов в Discord"
        action={
          <Switch
            checked={enabled}
            label="Отправлять документы в Discord"
            onChange={(next) =>
              void save({ enabled: next, channelId, serverId: savedServer || null }, next ? "Отправка документов в Discord включена" : "Отправка документов в Discord выключена")
            }
          />
        }
      >
        <div className="grid gap-4 md:grid-cols-2">
          <Field label="Сервер Discord">
            <select className="mt-1.5 w-full" value={pickedServer} onChange={(e) => setServerId(e.target.value)}>
              {(servers.data ?? []).map((server) => (
                <option key={server.id} value={server.id}>
                  {server.label} — {server.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Канал документов">
            <div className="mt-1.5">
              <ChannelPicker
                channels={directory.data?.channels ?? []}
                value={onSavedServer ? (channelId ?? "") : ""}
                onChange={(next) =>
                  void save(
                    { enabled: enabled && Boolean(next), channelId: next || null, serverId: next ? pickedServer || null : null },
                    next ? "Канал документов сохранён" : "Канал документов убран — отправка выключена",
                  )
                }
              />
            </div>
            {!onSavedServer && (
              <p className="mt-1 caption">
                Сейчас документы уходят в канал на сервере «{savedServerName ?? savedServer}». Выберите канал здесь, чтобы отправлять на этот сервер.
              </p>
            )}
          </Field>
        </div>
        {!channelId && <p className="mt-3 caption">Канал не выбран — пока его нет, отправку включить нельзя.</p>}
      </Panel>

      <Panel title="Очередь отправки">
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="relative py-[.7rem] px-[.9rem] border border-rule rounded-[10px] bg-inset">
            <div className="caption">Ждут отправки</div>
            <div className="mt-[.15rem] text-[1.4rem] font-semibold text-ink tabular-nums">{queue.pending}</div>
          </div>
          <div className="relative py-[.7rem] px-[.9rem] border border-rule rounded-[10px] bg-inset">
            <div className="caption">Отправлено за сутки</div>
            <div className="mt-[.15rem] text-[1.4rem] font-semibold text-ink tabular-nums">{queue.sent24h}</div>
          </div>
          <div className="relative py-[.7rem] px-[.9rem] border border-rule rounded-[10px] bg-inset">
            <div className="caption">Не отправлено за сутки</div>
            <div className={`mt-[.15rem] text-[1.4rem] font-semibold tabular-nums ${queue.failed24h ? "text-danger" : "text-ink"}`}>{queue.failed24h}</div>
          </div>
        </div>
        <p className="mt-3 caption">
          Последняя отправка: {queue.lastSentAt ? new Date(queue.lastSentAt).toLocaleString("ru-RU", { timeZone: MOSCOW_TZ }) : "ещё не было"}
        </p>
        {queue.lastError && <p className="mt-1 text-[0.8125rem] text-danger">Последняя ошибка: {queue.lastError}</p>}
        <div className="mt-3">
          <Button size="sm" variant="ghost" onClick={() => void feed.refetch()}>
            Обновить
          </Button>
        </div>
      </Panel>
    </div>
  );
}
