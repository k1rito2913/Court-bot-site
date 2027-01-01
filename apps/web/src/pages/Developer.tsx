import { usePageTitle, useUrlParam } from "../api/url-state";
import { DatePicker } from "@court/ui";
import { UserChip } from "@court/ui/user-chip";
import { todayIso } from "../components/doc/sheet";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { APP_SETTINGS_KEY, announceAppSettingsChanged, useAppSettings } from "../components/Watermark";
import { useToast } from "../components/Toast";
import { useMemo, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import NotFound from "./NotFound";
import { DocumentFeedSettings } from "./DocumentFeedSettings";
import { SystemLoad } from "./SystemLoad";
import { api } from "../api/client";
import { useMe } from "../api/hooks";
import {
  Button,
  Cell,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  FilterBar,
  LoadingState,
  Metric,
  PageHeader,
  Panel,
  Row,
  SegmentedControl,
  Table,
  Tag,
  feed,
  formatDate,
} from "../components/ui";
import {
  CATEGORY_VIEW,
  FILTER_CATEGORIES,
  Detail,
  EventCard,
  EventDetails,
  actionLabel,
  auditDate,
  periodRange,
  type AuditItem,
  type Category,
  type Period,
} from "./Audit";

interface SystemLogItem {
  id: string;
  level: string;
  source: string;
  message: string;
  context: Record<string, unknown>;
  serverId: string | null;
  createdAt: string;
}

type ComponentStatus = "HEALTHY" | "DEGRADED" | "ERROR" | "DOWN" | "DISABLED" | "UNKNOWN";

interface ComponentHealth {
  name: string;
  status: ComponentStatus;
  message: string;
  latencyMs: number | null;
  details: Record<string, unknown>;
}

interface SystemHealth {
  status: ComponentStatus;
  checkedAt: string;
  uptimeSeconds: number;
  components: ComponentHealth[];
}

interface ServerRow {
  id: string;
  discordGuildId: string;
  name: string;
  label: string;
  customLabel: string | null;
  joinedAt: string;
  counts: { cases: number; members: number; parserConfigs: number };
}

interface SessionItem {
  id: string;
  userAgent: string | null;
  ipAddress: string | null;
  createdAt: string;
  expiresAt: string;
  current: boolean;
  mine?: boolean;
  username?: string;
  globalName?: string | null;
  avatarUrl?: string | null;
  discordUserId?: string;
  isLocalOnly?: boolean;
}

function SessionOwner({ session }: { session: SessionItem }) {

  return (
    <div className="min-w-[14rem]">
      <div className="flex items-center gap-1.5">
        <UserChip user={session} fallback="—" />
        {session.mine && <span className="text-xs text-faint">(вы)</span>}
      </div>
    </div>
  );
}

const COMPONENT_LABELS: Record<string, string> = {
  api: "API",
  web: "Веб-панель",
  site: "Общий сайт",
  bot: "Discord-бот",
  worker: "Фоновый воркер",
  parser: "Парсер форума",
  database: "База данных",
  queue: "Очередь уведомлений",
};

const COMPONENT_ORDER = ["api", "web", "site", "bot", "worker", "parser", "database", "queue"];

const COMPONENT_ICON: Record<string, string> = {
  api: "M4 6h16v5H4zM4 13h16v5H4zM8 8.5h.01M8 15.5h.01",
  web: "M3 5h18v14H3zM3 9h18M9 9v10",
  site: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c2.5 2.7 3.8 5.7 3.8 9s-1.3 6.3-3.8 9c-2.5-2.7-3.8-5.7-3.8-9S9.5 5.7 12 3z",
  bot: "M8 8h8a3 3 0 0 1 3 3v5a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3v-5a3 3 0 0 1 3-3zM12 4v4M9.5 13h.01M14.5 13h.01",
  worker: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-2.8 1.2V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-2.8-1.2l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0-1.2-2.8H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.2-2.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 2.8-1.2V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 2.8 1.2l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0 1.2 2.8H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1.1z",
  parser: "M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.3-4.3M8 11h6M11 8v6",
  database: "M12 3c4.4 0 8 1.3 8 3s-3.6 3-8 3-8-1.3-8-3 3.6-3 8-3zM4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3",
  queue: "M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01",
};

const STATUS_VIEW: Record<ComponentStatus, { label: string; tone: "ok" | "warn" | "danger" | "muted" }> = {
  HEALTHY: { label: "Работает", tone: "ok" },
  DEGRADED: { label: "Нестабильно", tone: "warn" },
  ERROR: { label: "Ошибка", tone: "danger" },
  DOWN: { label: "Не работает", tone: "danger" },
  DISABLED: { label: "Выключен", tone: "muted" },
  UNKNOWN: { label: "Нет данных", tone: "muted" },
};
const HEALTH_ACCENT = {
  ok: "[--health-accent:var(--color-ok)]",
  warn: "[--health-accent:var(--color-warn)]",
  danger: "[--health-accent:var(--color-danger)]",
  muted: "[--health-accent:var(--color-faint)]",
};

const DETAIL_LABELS: Record<string, string> = {
  pending: "В очереди",
  processing: "В обработке",
  failedLastHour: "Отказов за час",
  stuck: "Зависло",
  sentLast15Min: "Отправлено за 15 мин",
  overdueInQueue: "Просрочено в очереди",
  errorsLastHour: "Ошибок за час",
  lastSeenAt: "Последний сигнал",
  startedAt: "Запущен",
  instance: "Процесс",
  lastLogAt: "Последняя запись в журнале",
  enabled: "Разделов включено",
  failing: "Разделов с ошибками",
  stale: "Давно не опрашивались",
  lastSuccessAt: "Последний успешный опрос",
  ready: "Подключён к Discord",
  pingMs: "Задержка шлюза",
  guilds: "Серверов Discord",
  user: "Аккаунт бота",
  rssMb: "Память",
  cpuPercent: "Процессор",
  heapMb: "Память JS",
  loopLagMs: "Задержка отклика",
  uptimeSeconds: "Работает без перезапуска",
  node: "Node.js",
  port: "Порт",
  workers: "Обработчиков заданий",
  parserWaiting: "Парсер: в очереди",
  parserActive: "Парсер: выполняется",
  errors15m: "Ошибок за 15 мин",
  lastError: "Последняя ошибка",
  url: "Адрес проверки",
  httpStatus: "Ответ сайта",
  httpError: "Ошибка соединения",
  builtAt: "Сборка от",
};

function formatUptime(seconds: number): string {
  if (seconds < 60) return `${seconds} с`;
  if (seconds < 3_600) return `${Math.floor(seconds / 60)} мин`;
  if (seconds < 86_400) return `${Math.floor(seconds / 3_600)} ч ${Math.floor((seconds % 3_600) / 60)} мин`;
  return `${Math.floor(seconds / 86_400)} д ${Math.floor((seconds % 86_400) / 3_600)} ч`;
}

function ago(iso: string): string {
  const seconds = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (seconds < 90) return `${seconds} с назад`;
  if (seconds < 5_400) return `${Math.round(seconds / 60)} мин назад`;
  return formatDate(iso);
}

function detailValue(key: string, value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (key === "lastError" && typeof value === "object") {
    const e = value as { message?: string; path?: string; at?: string };
    return [e.path, e.message].filter(Boolean).join(" — ") + (e.at ? ` (${ago(e.at)})` : "");
  }
  if (key === "lastSeenAt" && typeof value === "string") return ago(value);
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}T/.test(value)) return formatDate(value);
  if (key === "uptimeSeconds" && typeof value === "number") return formatUptime(value);
  if ((key === "rssMb" || key === "heapMb") && typeof value === "number") return `${value} МБ`;
  if (key === "cpuPercent" && typeof value === "number") return `${value}%`;
  if (key === "loopLagMs" && typeof value === "number") return `${value} мс`;
  if (key === "render") return null;
  if (key === "pingMs" && typeof value === "number") return `${value} мс`;
  if (typeof value === "boolean") return value ? "да" : "нет";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}


const LEVEL_KIND: Record<string, string> = { error: "delete", warn: "warn", info: "restore", debug: "restore" };
const LEVEL_LABEL: Record<string, string> = { error: "Ошибка", warn: "Предупреждение", info: "Информация", debug: "Отладка" };
const SOURCE_LABEL: Record<string, string> = { api: "API", bot: "Бот", worker: "Воркер", site: "Общий сайт", parser: "Парсер" };

const Glyph = ({ d, size = 18 }: { d: string; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d={d} />
  </svg>
);

// Среда разработчика.
export default function Developer() {
  const me = useMe();
  const navigate = useNavigate();
  const location = useLocation();
  const [backTo] = useState(() => (location.state as { from?: string } | null)?.from ?? "/");
  const [tab, setTab] = useUrlParam("tab", ["health", "load", "audit", "servers", "sessions", "documents"] as const, "health", (next) =>
    next === "audit" ? [] : ["view"],
  );
  const [auditView, setAuditView] = useUrlParam("view", ["actions", "system"] as const, "actions");
  usePageTitle("Среда разработчика");

  const isDeveloper = Boolean(me.data?.user.isDeveloper);

  const servers = useQuery({
    queryKey: ["all-servers"],
    queryFn: () => api.get<ServerRow[]>("/api/servers"),
    enabled: isDeveloper && tab === "servers",
  });

  const sessions = useQuery({
    queryKey: ["sessions"],
    queryFn: () => api.get<SessionItem[]>("/api/auth/sessions"),
    enabled: isDeveloper && tab === "sessions",
  });

  const revokeSession = async (id: string): Promise<void> => {
    await api.del(`/api/auth/sessions/${id}`);
    await sessions.refetch();
  };

  const revokeOtherSessions = async (): Promise<void> => {
    await api.del("/api/auth/sessions");
    await sessions.refetch();
  };

  if (me.isLoading) return <LoadingState />;

  if (!isDeveloper) return <NotFound />;

  return (
    <div className="mx-auto w-full max-w-[1800px] p-4 md:px-8 md:py-7">
      <button type="button" className="btn btn-ghost btn-back font-normal" onClick={() => navigate(backTo)}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M15 18l-6-6 6-6" />
        </svg>
        Назад
      </button>
      <PageHeader
        title="Среда разработчика"
        actions={
          <div className="flex max-w-full flex-wrap items-center gap-2">
          <WatermarkToggle />
          <SegmentedControl
            value={tab}
            options={[
              { value: "health" as const, label: "Состояние" },
              { value: "load" as const, label: "Нагрузка" },
              { value: "audit" as const, label: "Аудит" },
              { value: "servers" as const, label: "Окружения" },
              { value: "sessions" as const, label: "Сессии" },
              { value: "documents" as const, label: "Документы" },
            ]}
            onChange={setTab}
          />
          </div>
        }
      />

      {tab === "health" && <HealthView />}
      {tab === "load" && <SystemLoad />}

      {tab === "documents" && <DocumentFeedSettings />}

      {tab === "audit" && (
        <div className="flex flex-col gap-4">
          <div>
            <SegmentedControl
              value={auditView}
              options={[
                { value: "actions" as const, label: "Действия" },
                { value: "system" as const, label: "Журнал системы" },
              ]}
              onChange={setAuditView}
            />
          </div>
          {auditView === "actions" ? <FullAuditJournal /> : <SystemJournal />}
        </div>
      )}

      {tab === "sessions" && (
        <>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="font-semibold text-ink">Активные сессии</div>
              <div className="mt-0.5 text-sm text-muted">Здесь можно завершить неизвестные или устаревшие входы.</div>
            </div>
            <Button size="sm" onClick={() => void revokeOtherSessions()} disabled={!sessions.data?.some((item) => !item.current)}>
              Завершить все остальные
            </Button>
          </div>
          {sessions.isLoading && <LoadingState />}
          {sessions.isError && <ErrorState error={sessions.error} onRetry={() => void sessions.refetch()} />}
          {sessions.data && sessions.data.length === 0 && <EmptyState title="Активных сессий нет" />}
          {sessions.data && sessions.data.length > 0 && (
            <Panel flush>
              <Table head={["Пользователь", "Состояние", "Устройство", "IP", "Создана", "Истекает", null]}>
                {sessions.data.map((session) => (
                  <Row key={session.id}>
                    <Cell><SessionOwner session={session} /></Cell>
                    <Cell>{session.current ? <Tag>Текущая</Tag> : <Tag>Активная</Tag>}</Cell>
                    <Cell muted>{session.userAgent ?? "Неизвестное устройство"}</Cell>
                    <Cell muted nowrap>{session.ipAddress ?? "—"}</Cell>
                    <Cell muted nowrap>{formatDate(session.createdAt)}</Cell>
                    <Cell muted nowrap>{formatDate(session.expiresAt)}</Cell>
                    <Cell align="right" nowrap>
                      {!session.current && <Button size="sm" variant="ghost" onClick={() => void revokeSession(session.id)}>Завершить</Button>}
                    </Cell>
                  </Row>
                ))}
              </Table>
            </Panel>
          )}
        </>
      )}

      {tab === "servers" && (
        <>
          {servers.isLoading && <LoadingState />}
          {servers.isError && (
            <ErrorState error={servers.error} onRetry={() => void servers.refetch()} />
          )}
          
          <div className="space-y-3">
            {(servers.data ?? []).map((server) => (
              <Panel key={server.id}>
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="min-w-0">
                    <a
                      href={`/s/${server.id}`}
                      className={`font-medium text-ink underline-offset-2 hover:underline`}
                    >
                      {server.label}
                    </a>
                    <p className="mt-1 text-muted">
                      Discord: {server.name} · Guild ID {server.discordGuildId}, подключён {formatDate(server.joinedAt)}
                    </p>
                  </div>
                  <div className="shrink-0 text-right text-muted">
                    <div className="tabular-nums text-ink">{server.counts.cases} обращений</div>
                    <div>{server.counts.members} в окружении</div>
                  </div>
                </div>
                <EnvironmentNameForm server={server} />
              </Panel>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function EnvironmentNameForm({ server }: { server: ServerRow }) {
  const queryClient = useQueryClient();
  const { notify } = useToast();
  const [value, setValue] = useState(server.customLabel ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const changed = value.trim().replace(/\s+/g, " ") !== (server.customLabel ?? "");

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const result = await api.put<{ label: string; customLabel: string | null }>(`/api/dev/servers/${server.id}/label`, { label: value });
      setValue(result.customLabel ?? "");
      await Promise.all(["all-servers", "dev-servers", "me"].map((key) => queryClient.invalidateQueries({ queryKey: [key] })));
      notify(result.customLabel ? `Окружение названо «${result.customLabel}»` : `Название снято — «${result.label}»`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось сохранить название");
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      className="mt-4 border-t border-rule pt-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (changed && !saving) void save();
      }}
    >
      <label className="block caption" htmlFor={`env-label-${server.id}`}>
        Название окружения
      </label>
      <div className="mt-1.5 flex max-w-xl flex-wrap gap-2">
        <input
          id={`env-label-${server.id}`}
          type="text"
          className="min-w-0 flex-1 basis-56"
          value={value}
          maxLength={40}
          placeholder={server.customLabel ? "" : server.label}
          onChange={(event) => setValue(event.target.value)}
        />
        <Button type="submit" variant="primary" disabled={!changed || saving}>
          {saving ? "Сохраняем…" : "Сохранить"}
        </Button>
        {server.customLabel && (
          <Button disabled={saving} onClick={() => setValue("")}>
            Убрать название
          </Button>
        )}
      </div>
      {error && <p className="mt-1.5 text-[0.8125rem] text-danger">{error}</p>}
    </form>
  );
}

// Состояние компонентов.
function HealthView() {
  const health = useQuery({
    queryKey: ["system-health"],
    queryFn: () => api.get<SystemHealth>("/api/system/health"),
    refetchInterval: 15_000,
    refetchIntervalInBackground: false,
  });

  const components = useMemo(
    () =>
      [...(health.data?.components ?? [])].sort(
        (a, b) => (COMPONENT_ORDER.indexOf(a.name) + 100) % 100 - (COMPONENT_ORDER.indexOf(b.name) + 100) % 100,
      ),
    [health.data],
  );

  if (health.isLoading) return <LoadingState label="Проверяем состояние" />;
  if (health.isError) return <ErrorState error={health.error} onRetry={() => void health.refetch()} />;
  if (!health.data) return null;

  const working = components.filter((c) => c.status === "HEALTHY").length;
  const problems = components.filter((c) => c.status === "DOWN" || c.status === "ERROR" || c.status === "DEGRADED");
  const unknown = components.filter((c) => c.status === "UNKNOWN");
  const overall = STATUS_VIEW[health.data.status];
  const label = (c: ComponentHealth) => COMPONENT_LABELS[c.name] ?? c.name;

  return (
    <div className="flex flex-col gap-4">
      <section
        className={`flex flex-wrap items-center justify-between gap-3 py-[.9rem] px-4 border border-rule rounded-[10px] bg-panel ${
          HEALTH_ACCENT[problems.some((p) => p.status !== "DEGRADED") ? "danger" : problems.length || unknown.length ? "warn" : "ok"]
        }`}
      >
        <div className="min-w-0">
          <div className="flex items-center gap-[.55rem] font-semibold text-ink">
            <span className="w-2 h-2 rounded-[999px] flex-none bg-[var(--health-accent)]" aria-hidden />
            {problems.length === 0 && unknown.length === 0
              ? "Всё работает"
              : [
                  problems.length ? `Есть проблемы: ${problems.map(label).join(", ")}` : "",
                  unknown.length ? `Нет данных: ${unknown.map(label).join(", ")}` : "",
                ]
                  .filter(Boolean)
                  .join(" · ")}
          </div>
          <div className="mt-1 caption">
            Работает {working} из {components.length} · общий статус: {overall.label.toLowerCase()} · проверено {formatDate(health.data.checkedAt)}, обновляется каждые 15 секунд
          </div>
        </div>
        <Button size="sm" disabled={health.isFetching} onClick={() => void health.refetch()}>
          {health.isFetching ? "Проверяем…" : "Проверить сейчас"}
        </Button>
      </section>

      <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,19rem),1fr))] gap-3">
        {components.map((component) => {
          const view = STATUS_VIEW[component.status];
          const details = Object.entries(component.details)
            .map(([key, value]) => [key, detailValue(key, value)] as const)
            .filter((entry): entry is readonly [string, string] => entry[1] !== null);
          return (
            <article key={component.name} className={`flex flex-col gap-[.6rem] min-w-0 py-[.9rem] px-4 border border-rule rounded-[10px] bg-panel ${HEALTH_ACCENT[view.tone]}`}>
              <header className="flex items-center gap-[.6rem]">
                <span className="grid place-items-center w-8 h-8 flex-none rounded-md text-ink bg-inset">
                  <Glyph d={COMPONENT_ICON[component.name] ?? COMPONENT_ICON.api!} />
                </span>
                <span className="min-w-0 flex-1 font-semibold text-ink">{COMPONENT_LABELS[component.name] ?? component.name}</span>
                <span className={`inline-flex items-center gap-[.4rem] flex-none text-[.8125rem] ${view.tone === "muted" ? "text-muted" : "text-ink"}`}>
                  <span className="w-2 h-2 rounded-[999px] flex-none bg-[var(--health-accent)]" aria-hidden />
                  {view.label}
                </span>
              </header>
              <p className="text-ink [overflow-wrap:anywhere]">{component.message}</p>
              {details.length > 0 && (
                <dl className="grid gap-1 m-0 pt-[.55rem] border-t border-t-rule text-[.8125rem] [&>div]:flex [&>div]:justify-between [&>div]:gap-3 [&>div]:min-w-0 [&_dt]:text-muted [&_dt]:flex-none [&_dd]:m-0 [&_dd]:min-w-0 [&_dd]:text-ink [&_dd]:text-right [&_dd]:overflow-hidden [&_dd]:text-ellipsis [&_dd]:whitespace-nowrap">
                  {details.map(([key, value]) => (
                    <div key={key}>
                      <dt>{DETAIL_LABELS[key] ?? key}</dt>
                      <dd title={value}>{value}</dd>
                    </div>
                  ))}
                </dl>
              )}
              {component.latencyMs !== null && <footer className="mt-auto text-[.75rem] text-faint">Проверка заняла {component.latencyMs} мс</footer>}
            </article>
          );
        })}
      </div>
    </div>
  );
}

function WatermarkToggle() {
  const settings = useAppSettings();
  const client = useQueryClient();
  const { notify } = useToast();
  const [busy, setBusy] = useState(false);
  const enabled = Boolean(settings.data?.watermark67);

  const toggle = async (): Promise<void> => {
    setBusy(true);
    try {
      await api.put("/api/dev/app/settings", { watermark67: !enabled });
      await client.invalidateQueries({ queryKey: APP_SETTINGS_KEY });
      announceAppSettingsChanged(settings.data?.cookieDomain);
      notify(enabled ? "Фон «67» выключен у всех" : "Фон «67» включён у всех");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Не удалось переключить фон", "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Button
      size="sm"
      variant="ghost"
      disabled={busy || settings.isLoading}
      title="Еле заметные цифры «67» на фоне панели, календаря и сайта у всех пользователей"
      onClick={() => void toggle()}
    >
      {enabled ? "Фон «67»: вкл" : "Фон «67»: выкл"}
    </Button>
  );
}

interface FullAuditItem extends AuditItem {
  ipAddress: string | null;
  server: { id: string; name: string } | null;
}

const ORIGIN_LABELS: Record<string, string> = { panel: "Веб-панель", bot: "Бот" };

const DEV_TRACE_ACTIONS = new Set(["AUDIT_ENTRY_DELETED", "AUDIT_ENTRY_EDITED", "AUDIT_ENTRY_RESTORED"]);

// Полный журнал действий.
function FullAuditJournal() {
  const { notify } = useToast();
  const client = useQueryClient();
  const me = useMe();
  const siteUrl = me.data?.access.siteUrl ?? null;
  const [filters, setFilters] = useState({
    serverId: "",
    origin: "",
    category: "" as "" | Category,
    action: "",
    actor: "",
    search: "",
    period: "" as Period,
    from: "",
    to: "",
    page: 1,
  });
  const [openId, setOpenId] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [toDelete, setToDelete] = useState<AuditItem | null>(null);

  const query = useMemo(() => {
    const q = new URLSearchParams();
    const range = periodRange(filters.period, filters.from, filters.to);
    const entries: [string, string | undefined][] = [
      ["serverId", filters.serverId || undefined],
      ["origin", filters.origin || undefined],
      ["category", filters.category || undefined],
      ["action", filters.action || undefined],
      ["actor", filters.actor.trim() || undefined],
      ["search", filters.search.trim() || undefined],
      ["from", range.from],
      ["to", range.to],
      ["page", String(filters.page)],
    ];
    for (const [key, value] of entries) if (value) q.set(key, value);
    return q.toString();
  }, [filters]);

  const journal = useQuery({
    queryKey: ["dev-audit", query],
    queryFn: () => api.get<{ total: number; page: number; perPage: number; items: FullAuditItem[] }>(`/api/dev/audit?${query}`),
    refetchInterval: 20_000,
  });
  const actions = useQuery({ queryKey: ["dev-audit-actions"], queryFn: () => api.get<string[]>("/api/dev/audit/actions") });
  const servers = useQuery({ queryKey: ["dev-servers"], queryFn: () => api.get<{ id: string; name: string; label: string }[]>("/api/servers") });

  const set = (patch: Partial<typeof filters>) => setFilters((prev) => ({ ...prev, ...patch, page: patch.page ?? 1 }));
  const pages = Math.max(1, Math.ceil((journal.data?.total ?? 0) / (journal.data?.perPage ?? 50)));
  const openItem = journal.data?.items.find((i) => i.id === openId) ?? null;
  const canRestore = (item: AuditItem) => Boolean(item.restore?.scope && ((item as FullAuditItem).server || item.restore.scope === "developer"));

  const restore = async (item: AuditItem) => {
    const serverId = (item as FullAuditItem).server?.id;
    const url = serverId ? `/api/servers/${serverId}/audit/${item.id}/restore` : `/api/dev/audit/${item.id}/restore`;
    setBusy(item.id);
    try {
      const result = await api.post<{ ok: boolean; message: string; warning?: string }>(url);
      if (result.warning) notify(result.warning, "error");
      void client.invalidateQueries({ queryKey: ["dev-audit"] });
      void client.invalidateQueries({ queryKey: ["audit"] });
      void client.invalidateQueries({ queryKey: ["audit-event"] });
    } catch (err) {
      notify(err instanceof Error ? err.message : "Восстановить не удалось", "error");
    } finally {
      setBusy(null);
    }
  };

  const canDelete = (item: AuditItem) => !DEV_TRACE_ACTIONS.has(item.action);

  const remove = async (item: AuditItem) => {
    setToDelete(null);
    setBusy(item.id);
    try {
      const result = await api.del<{ ok: boolean; message: string }>(`/api/dev/audit/${item.id}`);
      notify(result.message);
      setOpenId(null);
      void client.invalidateQueries({ queryKey: ["dev-audit"] });
      void client.invalidateQueries({ queryKey: ["dev-audit-actions"] });
      void client.invalidateQueries({ queryKey: ["audit"] });
      void client.invalidateQueries({ queryKey: ["audit-event"] });
    } catch (err) {
      notify(err instanceof Error ? err.message : "Удалить не удалось", "error");
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <div className="audit-filters flex flex-col gap-1">
        <FilterBar>
          <input type="search" placeholder="Поиск по описанию…" aria-label="Поиск по описанию" value={filters.search} onChange={(e) => set({ search: e.target.value })} />
          <input type="search" placeholder="Кто (имя или ID)" aria-label="Кто" value={filters.actor} onChange={(e) => set({ actor: e.target.value })} />
          <select value={filters.serverId} onChange={(e) => set({ serverId: e.target.value })} aria-label="Окружение">
            <option value="">Все окружения</option>
            {(servers.data ?? []).map((server) => (
              <option key={server.id} value={server.id}>
                {server.label} — {server.name}
              </option>
            ))}
          </select>
          <select value={filters.origin} onChange={(e) => set({ origin: e.target.value })} aria-label="Откуда">
            <option value="">Панель и бот</option>
            <option value="panel">Веб-панель</option>
            <option value="bot">Бот</option>
          </select>
          <select value={filters.category} onChange={(e) => set({ category: e.target.value as Category | "" })} aria-label="Вид действия">
            <option value="">Все виды</option>
            {FILTER_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {CATEGORY_VIEW[c].label}
              </option>
            ))}
          </select>
          <select value={filters.action} onChange={(e) => set({ action: e.target.value })} aria-label="Действие">
            <option value="">Любое действие</option>
            {(actions.data ?? []).map((action) => (
              <option key={action} value={action}>
                {actionLabel(action) === action ? action : `${actionLabel(action)} (${action})`}
              </option>
            ))}
          </select>
          <select value={filters.period} onChange={(e) => set({ period: e.target.value as Period })} aria-label="Период">
            <option value="">За всё время</option>
            <option value="today">Сегодня</option>
            <option value="7d">Последние 7 дней</option>
            <option value="30d">Последние 30 дней</option>
            <option value="custom">Свой период…</option>
          </select>
        </FilterBar>
        <div className="flex flex-wrap items-center gap-y-2 gap-x-4 min-h-8 text-[.8125rem]">
          {filters.period === "custom" && (
            <span className="inline-flex flex-wrap items-center gap-2 text-muted [&>label]:inline-flex [&>label]:items-center [&>label]:gap-2">
              <label>
                с <DatePicker compact className="w-[9.5rem]" today={todayIso()} value={filters.from} max={filters.to || undefined} onChange={(from) => set({ from })} label="Начало периода" />
              </label>
              <label>
                по <DatePicker compact className="w-[9.5rem]" today={todayIso()} value={filters.to} min={filters.from || undefined} onChange={(to) => set({ to })} label="Конец периода" />
              </label>
            </span>
          )}
          {journal.data && <span className="ml-auto caption">Всего: {journal.data.total}</span>}
        </div>
      </div>

      {journal.isLoading && <LoadingState label="Загружаем журнал" />}
      {journal.isError && <ErrorState error={journal.error} onRetry={() => void journal.refetch()} />}
      {journal.data && journal.data.items.length === 0 && <EmptyState title="Пока пусто" />}

      {journal.data && journal.data.items.length > 0 && (
        <ol className={feed.list}>
          {journal.data.items.map((item) => (
            <li key={item.id}>
              <EventCard
                item={item}
                links={{ serverId: item.server?.id ?? null, siteUrl }}
                canRestore={canRestore(item)}
                busy={busy === item.id}
                onOpen={setOpenId}
                onRestore={() => void restore(item)}
                extraMeta={<span>{item.server?.name ?? "Без окружения"}</span>}
              />
            </li>
          ))}
        </ol>
      )}

      {journal.data && journal.data.total > journal.data.perPage && (
        <div className={feed.pager}>
          <Button disabled={filters.page <= 1} onClick={() => set({ page: filters.page - 1 })}>
            Назад
          </Button>
          <span className="pager-info">
            Страница {filters.page} из {pages}
          </span>
          <Button disabled={filters.page >= pages} onClick={() => set({ page: filters.page + 1 })}>
            Дальше
          </Button>
        </div>
      )}

      <EventDetails
        serverId={openItem?.server?.id ?? null}
        id={openId}
        preset={openItem}
        onOpen={setOpenId}
        onClose={() => setOpenId(null)}
        canRestore={canRestore}
        busy={busy}
        onRestore={(item) => void restore(item)}
        onDelete={setToDelete}
        canDelete={canDelete}
        extra={(item) => {
          const full = item as FullAuditItem;
          return (
            <>
              <Detail label="Окружение" value={full.server?.name ?? "—"} />
              <Detail label="IP" value={full.ipAddress ?? "—"} />
              <Detail label="Источник записи" value={ORIGIN_LABELS[item.origin] ?? item.origin} />
            </>
          );
        }}
      />

      <ConfirmDialog
        open={toDelete !== null}
        title="Удалить запись журнала?"
        description={
          toDelete
            ? `«${toDelete.summary ?? actionLabel(toDelete.action)}» пропадёт из «Аудита» окружения и из полного журнала. Само удаление запишется здесь с копией записи — её можно будет восстановить.`
            : undefined
        }
        onConfirm={() => toDelete && void remove(toDelete)}
        onCancel={() => setToDelete(null)}
      />
    </>
  );
}

// Журнал системы.
function SystemJournal() {
  const [filters, setFilters] = useState({ level: "", source: "", search: "", page: 1 });
  const [expanded, setExpanded] = useState<string | null>(null);

  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value !== "" && value !== undefined) query.set(key, String(value));
  }

  const logs = useQuery({
    queryKey: ["system-logs", query.toString()],
    queryFn: () => api.get<{ total: number; page: number; perPage: number; items: SystemLogItem[] }>(`/api/logs?${query.toString()}`),
    refetchInterval: 15_000,
  });
  const sources = useQuery({ queryKey: ["log-sources"], queryFn: () => api.get<string[]>("/api/logs/sources") });

  const set = (patch: Partial<typeof filters>) => setFilters((prev) => ({ ...prev, ...patch, page: patch.page ?? 1 }));
  const errors = (logs.data?.items ?? []).filter((i) => i.level === "error").length;

  return (
    <>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Metric label="Записей на странице" value={logs.data?.items.length ?? 0} />
        <Metric label="Ошибок на странице" value={errors} tone={errors > 0 ? "danger" : "default"} />
        <Metric label="Всего записей" value={logs.data?.total ?? 0} />
        <Metric label="Источников" value={sources.data?.length ?? 0} />
      </div>

      <div className="audit-filters flex flex-col gap-1">
        <FilterBar>
          <input type="search" placeholder="Поиск по сообщению…" aria-label="Поиск по сообщению" value={filters.search} onChange={(e) => set({ search: e.target.value })} />
          <select value={filters.level} onChange={(e) => set({ level: e.target.value })} aria-label="Уровень">
            <option value="">Любой уровень</option>
            <option value="error">Только ошибки</option>
            <option value="warn">Предупреждения</option>
            <option value="info">Информация</option>
          </select>
          <select value={filters.source} onChange={(e) => set({ source: e.target.value })} aria-label="Источник">
            <option value="">Любой источник</option>
            {(sources.data ?? []).map((source) => (
              <option key={source} value={source}>
                {SOURCE_LABEL[source] ? `${SOURCE_LABEL[source]} (${source})` : source}
              </option>
            ))}
          </select>
          <Button
            size="sm"
            onClick={async () => {
              await api.del("/api/logs?days=30");
              void logs.refetch();
            }}
          >
            Очистить старше 30 дней
          </Button>
        </FilterBar>
      </div>

      {logs.isLoading && <LoadingState />}
      {logs.isError && <ErrorState error={logs.error} onRetry={() => void logs.refetch()} />}
      {logs.data && logs.data.items.length === 0 && <EmptyState title="Пока пусто" />}

      {logs.data && logs.data.items.length > 0 && (
        <ol className={feed.list}>
          {logs.data.items.map((item) => {
            const open = expanded === item.id;
            const hasContext = Object.keys(item.context).length > 0;
            return (
              <li key={item.id}>
                <article className={`${feed.row} ${feed.audit} ${feed.accent[LEVEL_KIND[item.level] ?? "restore"]}`}>
                  <div className={feed.top}>
                    <span className="font-medium text-ink">{LEVEL_LABEL[item.level] ?? item.level}</span>
                    <span className={feed.sub}>
                      <span>{SOURCE_LABEL[item.source] ?? item.source}</span>
                      {typeof item.context?.username === "string" && <span>{item.context.username}</span>}
                      {typeof item.context?.action === "string" && <span>{item.context.action}</span>}
                    </span>
                  </div>
                  <time className={feed.time} dateTime={item.createdAt} title={formatDate(item.createdAt)}>
                    {auditDate(item.createdAt)}
                  </time>
                  <p className={feed.summary}>{item.message}</p>
                  <div className={feed.side}>
                    {hasContext && (
                      <button type="button" className="link-muted whitespace-nowrap text-[.8125rem] hover:underline" onClick={() => setExpanded(open ? null : item.id)}>
                        {open ? "Скрыть" : "Подробнее"}
                      </button>
                    )}
                  </div>
                  {open && hasContext && <pre className="mt-2 max-h-80 overflow-auto py-[.6rem] px-[.7rem] rounded-md text-[.75rem] leading-normal text-muted bg-inset whitespace-pre-wrap [overflow-wrap:anywhere] col-span-full">{JSON.stringify(item.context, null, 2)}</pre>}
                </article>
              </li>
            );
          })}
        </ol>
      )}

      {logs.data && logs.data.total > logs.data.perPage && (
        <div className={feed.pager}>
          <Button disabled={filters.page <= 1} onClick={() => setFilters((p) => ({ ...p, page: p.page - 1 }))}>
            Назад
          </Button>
          <span className="pager-info">{logs.data.total} записей</span>
          <Button disabled={logs.data.page * logs.data.perPage >= logs.data.total} onClick={() => setFilters((p) => ({ ...p, page: p.page + 1 }))}>
            Дальше
          </Button>
        </div>
      )}
    </>
  );
}
