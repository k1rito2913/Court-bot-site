import { useCallback, useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { api, useCases } from "../api/hooks";
import { useToast } from "../components/Toast";
import {
  Button,
  Cell,
  EmptyState,
  ErrorState,
  LoadingState,
  Panel,
  Row,
  Table,
  Tag,
  formatDate,
} from "../components/ui";

type RecoveryState = "ACTIVE" | "MISSING" | "CHANNEL_MISSING" | "NO_ACCESS" | "UNKNOWN" | "NOT_PUBLISHED";

interface RecoveryItem {
  target: string;
  kind: string;
  label: string;
  caseId: string | null;
  channelId: string | null;
  messageId: string | null;
  createdAt: string | null;
  state: RecoveryState;
  note: string | null;
  superseded?: boolean;
  restored?: boolean;
}

const KIND_LABELS: Record<string, string> = {
  STAFF_BOARD: "Доска состава",
  WORKLOAD_BOARD: "Доска занятости",
  CASE_CARD: "Карточка обращения",
  CASE_THREAD: "Ветка обращения",
  ASSIGNMENT_MESSAGE: "Сообщение о назначении",
  HEARING_CARD: "Карточка заседания",
  HEARING_NOTICE: "Оповещение о заседании",
  APPROVAL_REQUEST: "Подтверждение решения",
  DECISION_ANNOUNCEMENT: "Отпись в канал решений",
  STATUS_PING: "Пинг ролей статуса",
  NOTIFICATION: "Уведомление",
  REHABILITATION_POST: "Юридическая реабилитация",
  PAROLE_POST: "УДО",
};

const STATE_VIEW: Record<RecoveryState, { label: string; tone: "ok" | "warn" | "danger" | "neutral" }> = {
  ACTIVE: { label: "На месте", tone: "ok" },
  MISSING: { label: "Удалено", tone: "danger" },
  CHANNEL_MISSING: { label: "Канал удалён", tone: "danger" },
  NO_ACCESS: { label: "Нет доступа", tone: "warn" },
  UNKNOWN: { label: "Не проверено", tone: "neutral" },
  NOT_PUBLISHED: { label: "Не опубликовано", tone: "warn" },
};

const base = (serverId: string) => `/api/servers/${serverId}/recovery`;

function useProbe(serverId: string, items: RecoveryItem[]) {
  const [states, setStates] = useState<Record<string, RecoveryState>>({});
  const [checking, setChecking] = useState(false);

  const probe = useCallback(async () => {
    const checkable = items.filter((item) => item.channelId && item.messageId);
    if (checkable.length === 0) return;

    setChecking(true);
    try {
      for (let i = 0; i < checkable.length; i += 50) {
        const batch = checkable.slice(i, i + 50);
        const { states: result } = await api.post<{ states: RecoveryState[] }>(`${base(serverId)}/probe`, {
          entries: batch.map((item) => ({
            channelId: item.channelId,
            messageId: item.messageId,
            artifactId: item.target.startsWith("artifact:") ? item.target.slice(9) : null,
          })),
        });
        setStates((prev) => {
          const next = { ...prev };
          batch.forEach((item, index) => {
            if (result[index]) next[item.target] = result[index]!;
          });
          return next;
        });
      }
    } catch {
      // Не критично.
    } finally {
      setChecking(false);
    }
  }, [items, serverId]);

  useEffect(() => {
    const timer = window.setTimeout(() => void probe(), 0);
    return () => window.clearTimeout(timer);
  }, [probe]);

  return { states, checking, probe };
}

function ObjectsTable({
  serverId,
  items,
  empty,
  onRestored,
}: {
  serverId: string;
  items: RecoveryItem[];
  empty: string;
  onRestored: () => void;
}) {
  const { notify } = useToast();
  const { states, checking, probe } = useProbe(serverId, items);
  const [busy, setBusy] = useState<string | null>(null);

  const restore = async (item: RecoveryItem) => {
    setBusy(item.target);
    try {
      const result = await api.post<{ message: string }>(`${base(serverId)}/restore`, { target: item.target });
      notify(result.message);
      onRestored();
      await probe();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Восстановить не удалось", "error");
    } finally {
      setBusy(null);
    }
  };

  if (items.length === 0) return <EmptyState title={empty} />;

  return (
    <Table head={["Объект", "Что", "Состояние", "Когда", ""]}>
      {items.map((item) => {
        const state = states[item.target] ?? (item.messageId ? (checking ? "UNKNOWN" : item.state) : item.state);
        const view = STATE_VIEW[state];

        return (
          <Row key={item.target}>
            <Cell nowrap>{KIND_LABELS[item.kind] ?? item.kind}</Cell>
            <Cell>
              {item.label}
              {item.note && <span className="block caption">{item.note}</span>}
            </Cell>
            <Cell nowrap>
              <Tag tone={view.tone}>{checking && !states[item.target] && item.messageId ? "Проверяем…" : view.label}</Tag>
            </Cell>
            <Cell muted nowrap>{item.createdAt ? formatDate(item.createdAt) : "—"}</Cell>
            <Cell align="right">
              <Button
                size="sm"
                variant={state === "ACTIVE" ? "ghost" : "default"}
                disabled={busy === item.target || item.superseded}
                title={item.superseded ? "Есть более новая публикация" : undefined}
                onClick={() => void restore(item)}
              >
                {busy === item.target
                  ? "Восстанавливаем…"
                  : state === "ACTIVE"
                    ? item.target.startsWith("decision:") || item.target.startsWith("status-ping:")
                      ? "Отправить ещё раз"
                      : "Обновить"
                    : item.target.startsWith("decision:") || item.target.startsWith("status-ping:")
                      ? "Отправить ещё раз"
                      : "Восстановить"}
              </Button>
            </Cell>
          </Row>
        );
      })}
    </Table>
  );
}

function CaseObjects({ serverId }: { serverId: string }) {
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = useState("");
  const selected = params.get("case");
  const client = useQueryClient();

  const cases = useCases(serverId, { search, perPage: 10, page: 1, sort: "lastActivityAt", direction: "desc" });
  const objects = useQuery({
    queryKey: ["recovery-case", serverId, selected],
    queryFn: () => api.get<{ items: RecoveryItem[] }>(`${base(serverId)}/cases/${selected}`),
    enabled: Boolean(selected),
  });

  return (
    <Panel
      title="Обращение"
    >
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <input
          type="search"
          placeholder="Название темы или автор"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="w-full sm:w-auto sm:min-w-[16rem]"
        />
        <select
          value={selected ?? ""}
          aria-label="Обращение"
          onChange={(e) =>
            setParams((prev) => {
              const next = new URLSearchParams(prev);
              if (e.target.value) next.set("case", e.target.value);
              else next.delete("case");
              return next;
            })
          }
        >
          <option value="">Выберите обращение</option>
          {(cases.data?.items ?? []).map((item) => (
            <option key={item.id} value={item.id}>
              {item.title}
            </option>
          ))}
        </select>
      </div>

      {!selected ? (
        <EmptyState title="Обращение не выбрано" />
      ) : objects.isLoading ? (
        <LoadingState />
      ) : objects.isError ? (
        <ErrorState error={objects.error} />
      ) : (
        <ObjectsTable
          serverId={serverId}
          items={objects.data?.items ?? []}
          empty="Бот ничего не публиковал по этому обращению"
          onRestored={() => void client.invalidateQueries({ queryKey: ["recovery-case", serverId, selected] })}
        />
      )}
    </Panel>
  );
}

function Journal({ serverId }: { serverId: string }) {
  const [page, setPage] = useState(1);
  const [onlyMissing, setOnlyMissing] = useState(false);
  const client = useQueryClient();
  const perPage = 25;

  const journal = useQuery({
    queryKey: ["recovery-artifacts", serverId, page, onlyMissing],
    queryFn: () =>
      api.get<{ total: number; items: RecoveryItem[] }>(
        `${base(serverId)}/artifacts?page=${page}&perPage=${perPage}${onlyMissing ? "&state=MISSING" : ""}`,
      ),
  });

  const pages = Math.max(1, Math.ceil((journal.data?.total ?? 0) / perPage));

  return (
    <Panel
      title="Журнал сообщений бота"
      action={
        <div className="flex items-center gap-2">
          <Button size="sm" variant="ghost" onClick={() => { setOnlyMissing((v) => !v); setPage(1); }}>
            {onlyMissing ? "Показать все" : "Только удалённые"}
          </Button>
          <Button size="sm" variant="ghost" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
            Назад
          </Button>
          <span className="caption">
            {page} / {pages}
          </span>
          <Button size="sm" variant="ghost" disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>
            Дальше
          </Button>
        </div>
      }
    >
      {journal.isLoading ? (
        <LoadingState />
      ) : journal.isError ? (
        <ErrorState error={journal.error} />
      ) : (
        <ObjectsTable
          serverId={serverId}
          items={journal.data?.items ?? []}
          empty="Пока пусто"
          onRestored={() => void client.invalidateQueries({ queryKey: ["recovery-artifacts", serverId] })}
        />
      )}
    </Panel>
  );
}

export function DiscordObjects({ serverId }: { serverId: string }) {
  const client = useQueryClient();
  const { notify } = useToast();
  const overview = useQuery({
    queryKey: ["recovery", serverId],
    queryFn: () =>
      api.get<{ boards: RecoveryItem[]; approvals: RecoveryItem[]; submissions: RecoveryItem[] }>(base(serverId)),
  });

  const refresh = useCallback(() => void client.invalidateQueries({ queryKey: ["recovery", serverId] }), [client, serverId]);

  const resync = async () => {
    try {
      const result = await api.post<{ ok: boolean }>(`${base(serverId)}/commands`);
      notify(result.ok ? "Бот перерегистрирует команды в течение нескольких секунд" : "Сигнал боту не доставлен", result.ok ? undefined : "error");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Не удалось отправить сигнал", "error");
    }
  };

  const data = useMemo(() => overview.data, [overview.data]);

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p></p>
        <Button onClick={() => void resync()}>Перерегистрировать команды</Button>
      </div>

      {overview.isLoading ? (
        <LoadingState />
      ) : overview.isError ? (
        <ErrorState error={overview.error} onRetry={() => void overview.refetch()} />
      ) : (
        <>
          <Panel title="Постоянные сообщения">
            <ObjectsTable serverId={serverId} items={data?.boards ?? []} empty="Доски не настроены" onRestored={refresh} />
          </Panel>

          <CaseObjects serverId={serverId} />

          <Panel title="Подтверждения решений">
            <ObjectsTable serverId={serverId} items={data?.approvals ?? []} empty="Пока пусто" onRestored={refresh} />
          </Panel>

          <Panel title="Заявки /юр и /удо">
            <ObjectsTable serverId={serverId} items={data?.submissions ?? []} empty="Пока пусто" onRestored={refresh} />
          </Panel>
        </>
      )}

      <Journal serverId={serverId} />
    </div>
  );
}
