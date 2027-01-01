import { usePageTitle } from "../api/url-state";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { UserRow } from "@court/ui/user-chip";
import { api } from "../api/client";
import { useDirectory, useInvalidate, useMe, useRoleBindings } from "../api/hooks";
import {
  ROLE_BINDINGS,
  THREAD_BOUND_EVENTS,
  notificationEventLabel,
  type AccessRole,
  type ChannelKind,
  type DeputyPermission,
  type DirectoryChannel,
  type DirectoryRole,
} from "../api/types";
import { DEPUTY_PERMISSIONS, DEPUTY_PERMISSION_LABELS } from "@court/core/deputy-permissions";
import { ChannelPicker, MemberLookup, RolePicker } from "../components/DiscordPicker";
import { IntegrationIcon, IntegrationSection } from "../components/IntegrationSection";
import { useToast } from "../components/Toast";
import Statuses from "./Statuses";
import {
  Button,
  Checkbox,
  ErrorState,
  Field,
  LoadingState,
  Modal,
  Panel,
  SegmentedControl,
  Switch,
} from "../components/ui";

interface NotificationSetting {
  eventType: string;
  channelId: string | null;
  channelKind: ChannelKind;
  isEnabled: boolean;
  mentions: string[];
  webhookUrl?: string | null;
  text?: string | null;
}

interface ServerSettings {
  id: string;
  name: string;
  defaultDeadlineHours: number;
  deadlineWarningHours: number;
  deadlineEscalationHours: number;
  staleReminderHours: number;
  staleRepeatHours: number;
  allowAssignOutsideStaff: boolean;
  channelMoveLock: boolean;
  lockedCategoryIds: string[];
}

export interface PermissionRow {
  userId: string;
  discordUserId: string;
  username: string;
  globalName?: string | null;
  avatarUrl?: string | null;
  role: AccessRole;
  scopes: string[];
  permissions: DeputyPermission[];
  manageable: boolean;
}

const BINDINGS = [
  {
    key: "staff_board",
    label: "Состав суда",
  },
  {
    key: "workload_board",
    label: "Занятость",
  },
  {
    key: "approvals",
    label: "Подтверждение решений",
  },
  {
    key: "decisions",
    label: "Принятые решения",
  },
];

const TECHNICAL_EVENTS = new Set(["PARSER_ERROR", "PARSER_RECOVERED", "BOT_PERMISSION_ERROR"]);

const TIMINGS = [
  ["defaultDeadlineHours", "Срок ответа судьи" ],
  ["deadlineWarningHours", "Предупредить за" ],
  ["deadlineEscalationHours", "Повторно напомнить через"],
  ["staleReminderHours", "Простой обращения" ],
  ["staleRepeatHours", "Повторять каждые" ],
] as const;

// Общие права и сохранение для разделов настроек.
function useSettingsAccess(serverId: string) {
  const invalidate = useInvalidate(serverId);
  const { notify } = useToast();
  const me = useMe();
  const myServer = me.data?.servers.find((s) => s.id === serverId);
  const isDeveloper = Boolean(me.data?.user.isDeveloper);
  const has = (scope: string) => isDeveloper || Boolean(myServer?.scopes.includes(scope));
  const grantable: DeputyPermission[] = myServer?.grantablePermissions ?? (isDeveloper ? [...DEPUTY_PERMISSIONS] : []);

  const run = async (action: () => Promise<unknown>, success: string): Promise<boolean> => {
    try {
      await action();
      invalidate("notification-settings", "server-settings", "permissions", "channel-bindings", "role-bindings");
      notify(success);
      return true;
    } catch (err) {
      notify(err instanceof Error ? err.message : "Не удалось сохранить", "error");
      return false;
    }
  };

  return { me, isDeveloper, has, grantable, run };
}

const useServerSettings = (serverId: string, enabled: boolean) =>
  useQuery({
    queryKey: ["server-settings", serverId],
    queryFn: () => api.get<ServerSettings>(`/api/servers/${serverId}`),
    enabled,
  });

// Настройки: руководство, статусы, сроки, запрет перемещения.
export default function Settings({ serverId }: { serverId: string }) {
  usePageTitle("Настройки");
  const { me, has, run } = useSettingsAccess(serverId);
  const canSettings = has("settings.manage");
  const canStatuses = has("statuses.manage");

  const directory = useDirectory(serverId, canSettings);
  const roleBindings = useRoleBindings(serverId, canSettings);
  const server = useServerSettings(serverId, canSettings);

  if (me.isLoading || (canSettings && server.isLoading)) return <LoadingState />;
  if (canSettings && server.isError) return <ErrorState error={server.error} onRetry={() => void server.refetch()} />;

  const roles = directory.data?.roles ?? [];
  const rolesFor = (key: string): string[] => (roleBindings.data ?? []).find((b) => b.key === key)?.roleIds ?? [];
  const supervisorsSet = ROLE_BINDINGS.some((b) => rolesFor(b.key).length > 0);

  return (
    <>
      <div className="flex flex-col gap-5">
        <Panel title="Управление проектом" description="Что настроить в первую очередь, чтобы панель заработала." flush>
          <div className="flex flex-col p-5">
            <span className="text-sm font-semibold">Первые шаги</span>
            <ul className="mt-2.5 flex list-inside list-disc flex-col gap-1 text-sm text-muted">
              <li>Добавьте руководство суда</li>
              <li>Добавьте свою команду в разделе «Состав»</li>
              <li>Настройте автоматическое занесение новых обращений</li>
              <li>Добавьте обновляемое сообщения с составом в Discord</li>
            </ul>
          </div>
        </Panel>
        {canSettings && directory.isError && (
          <p className="alert alert-warn">
            Каналы и роли получить не удалось. Проверьте, что бот на сервере — до тех пор ID можно вписывать вручную.
          </p>
        )}

        {canSettings && roleBindings.data && !supervisorsSet && <p className="alert alert-warn">Роли ПВС и ЗПВС не заданы!</p>}

        {canSettings && (
          <Panel title="Руководство суда">
            <div className="grid gap-y-5 gap-x-8 grid-cols-[repeat(auto-fit,minmax(min(100%,22rem),1fr))]">
              {ROLE_BINDINGS.map((binding) => (
                <Field key={binding.key} label={binding.label}>
                  <div className="mt-1.5">
                    <RolePicker
                      roles={roles}
                      value={rolesFor(binding.key)}
                      emptyHint="Роль не выбрана"
                      onChange={(roleIds) =>
                        void run(
                          () => api.put(`/api/servers/${serverId}/role-bindings/${binding.key}`, { roleIds }),
                          `${binding.label}: роли сохранены`,
                        )
                      }
                    />
                  </div>
                </Field>
              ))}
            </div>
          </Panel>
        )}

        {canStatuses && <Statuses serverId={serverId} embedded />}

        {canSettings && server.data && (
          <Panel title="Сроки и напоминания">
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {TIMINGS.map(([field, label]) => (
                <Field key={field} label={label}>
                  <input
                    type="number"
                    min={1}
                    defaultValue={server.data[field]}
                    onBlur={(e) => {
                      const value = Number(e.target.value);
                      if (value >= 1 && value !== server.data[field]) {
                        void run(() => api.patch(`/api/servers/${serverId}`, { [field]: value }), "Сохранено");
                      }
                    }}
                  />
                </Field>
              ))}
            </div>

            <div className="mt-4 space-y-3 border-t border-rule pt-4">
              <Checkbox
                checked={server.data.allowAssignOutsideStaff}
                label="Назначать на обращения тех, кто не состоит в составе"
                onChange={(allowAssignOutsideStaff) =>
                  void run(() => api.patch(`/api/servers/${serverId}`, { allowAssignOutsideStaff }), "Сохранено")
                }
              />
            </div>
          </Panel>
        )}

        {canSettings && server.data && (
          <ChannelLockPanel
            enabled={server.data.channelMoveLock}
            locked={server.data.lockedCategoryIds}
            categories={directory.data?.categories ?? []}
            loading={directory.isLoading}
            onToggle={(channelMoveLock) =>
              void run(
                () => api.patch(`/api/servers/${serverId}`, { channelMoveLock }),
                channelMoveLock ? "Запрет перемещения включён" : "Запрет перемещения выключен",
              )
            }
            onChange={(lockedCategoryIds, message) =>
              void run(() => api.patch(`/api/servers/${serverId}`, { lockedCategoryIds }), message)
            }
          />
        )}
      </div>
    </>
  );
}

// Пояснения к строкам «Интеграций с Discord».
const BINDING_DETAILS: Record<string, { description: string; icon: string }> = {
  staff_board: { description: "Доска с составом суда. Обновляется сама — через бота или вебхук.", icon: "M16 20v-1a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v1M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M22 20v-1a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" },
  workload_board: { description: "Сколько обращений ведёт каждый судья.", icon: "M4 20V10M10 20V4M16 20v-7M22 20H2" },
  approvals: { description: "Запросы идут в ветку обращения, этот канал — запасной, когда ветки нет.", icon: "M9 12l2 2 4-4M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z" },
  decisions: { description: "После подтверждения бот пришлёт ссылку для смены статуса темы на форуме.", icon: "M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8zM14 3v5h5M9 15l2 2 4-4" },
};

const EVENT_DESCRIPTIONS: Record<string, string> = {
  CASE_CREATED: "Новая тема в отслеживаемом разделе. Свой канал раздела задаётся в «Интеграциях с форумом».",
  CASE_MESSAGE: "Новое сообщение в теме обращения. Уходит в ветку обращения.",
  JUDGE_ASSIGNED: "Карточка назначения судьи на обращение, с неё начинается ветка обращения.",
  SECRETARY_ASSIGNED: "Сообщение секретарю о привлечении к обращению.",
  COLLEGIAL_JUDGE_ASSIGNED: "Сообщение судье, добавленному в коллегию.",
  HEARING_SCHEDULED: "Оповещение о дате, месте и составе заседания.",
  CASE_STALE: "Напоминание руководству, если статус обращения не менялся и назначенные судьи не писали в теме на форуме.",
  DEADLINE_SOON: "Одно предупреждение судье до истечения срока. Время задаётся в настройке «Предупредить за» в часах.",
  DEADLINE_OVERDUE: "Напоминание о просроченном сроке ответа.",
};

const BELL_ICON = "M18 8a6 6 0 1 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0";
const DISCORD_ICON =
  "M20.3 4.4A19.8 19.8 0 0 0 15.4 3l-.6 1.3a18.4 18.4 0 0 0-5.6 0L8.6 3a19.7 19.7 0 0 0-4.9 1.4C.6 9.1-.3 13.6.1 18.1a19.9 19.9 0 0 0 6 3l1.3-2a13 13 0 0 1-2-1l.5-.4a14.2 14.2 0 0 0 12.2 0l.5.4c-.6.4-1.3.7-2 1l1.3 2a19.9 19.9 0 0 0 6-3c.5-5.2-.9-9.7-3.6-13.7zM8 15.4c-1.2 0-2.2-1.1-2.2-2.4S6.8 10.6 8 10.6s2.2 1.1 2.2 2.4-1 2.4-2.2 2.4zm8 0c-1.2 0-2.2-1.1-2.2-2.4s1-2.4 2.2-2.4 2.2 1.1 2.2 2.4-1 2.4-2.2 2.4z";

function SetupButton({ onClick }: { onClick: () => void }) {
  return (
    <Button onClick={onClick}>
      <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
        <path d={DISCORD_ICON} />
      </svg>
      Настроить
    </Button>
  );
}

type Editing = { kind: "binding"; key: string } | { kind: "event"; eventType: string } | null;

const WEBHOOK_URL = /^https:\/\/(?:(?:canary|ptb)\.)?discord(?:app)?\.com\/api\/webhooks\/\d{17,20}\/[\w-]{20,}$/;

// Можно слать через вебхук — должно совпадать с WEBHOOK_EVENTS на сервере.
const WEBHOOK_EVENTS = new Set([
  "CASE_CREATED",
  "JUDGE_ASSIGNED",
  "HEARING_SCHEDULED",
  "CASE_MESSAGE",
  "CASE_STALE",
  "DEADLINE_SOON",
  "DEADLINE_OVERDUE",
  "SECRETARY_ASSIGNED",
  "COLLEGIAL_JUDGE_ASSIGNED",
]);
const WEBHOOK_BINDINGS = new Set(["staff_board", "workload_board", "approvals", "decisions"]);

// Что меняется, если выбрать вебхук.
const WEBHOOK_NOTES: Record<string, string> = {
  approvals: "Через вебхук запрос приходит без кнопок — подтверждают в панели, раздел «Обращения». Если у обращения есть ветка бота, запрос с кнопками уйдёт туда.",
  JUDGE_ASSIGNED: "Вебхук в форум-канале открывает публикацию на каждое обращение — это и есть ветка обращения. «Переназначение» в ветку пишет бот, если он есть на сервере.",
  HEARING_SCHEDULED: "Ветку обсуждения к оповещению открывает бот, если он есть на сервере.",
};

type DeliveryDraft = {
  mode: "bot" | "webhook";
  channelId: string | null;
  channelKind: ChannelKind;
  webhookUrl: string;
  mentions: string[];
  text: string;
  isEnabled: boolean;
};

// Каналы и уведомления в Discord.
export function DiscordIntegrations({ serverId }: { serverId: string }) {
  const { has, run } = useSettingsAccess(serverId);
  const canSettings = has("settings.manage");
  const directory = useDirectory(serverId, canSettings);
  const [editing, setEditing] = useState<Editing>(null);

  const settings = useQuery({
    queryKey: ["notification-settings", serverId],
    queryFn: () => api.get<NotificationSetting[]>(`/api/servers/${serverId}/notification-settings`),
    enabled: canSettings,
  });

  const bindings = useQuery({
    queryKey: ["channel-bindings", serverId],
    queryFn: () =>
      api.get<{ key: string; channelId: string | null; channelKind: ChannelKind; webhookUrl: string | null }[]>(
        `/api/servers/${serverId}/channel-bindings`,
      ),
    enabled: canSettings,
  });

  if (!canSettings) return null;

  const list = (settings.data ?? []).filter((s) => !TECHNICAL_EVENTS.has(s.eventType));
  const channels = directory.data?.channels ?? [];
  const roles = directory.data?.roles ?? [];
  const channelName = (id: string | null | undefined) => {
    if (!id) return null;
    const channel = channels.find((c) => c.id === id);
    return channel ? (channel.isForum ? `${channel.name} (форум)` : `#${channel.name}`) : id;
  };

  const status = (text: string | null, warn = false) => (
    <span className={`caption ${warn ? "text-warn" : ""}`}>{text ?? "Канал не выбран"}</span>
  );

  const editingBinding = editing?.kind === "binding" ? BINDINGS.find((b) => b.key === editing.key) : undefined;
  const editingBindingValue = editingBinding ? (bindings.data ?? []).find((b) => b.key === editingBinding.key) : undefined;
  const editingSetting = editing?.kind === "event" ? list.find((s) => s.eventType === editing.eventType) : undefined;

  const saveBinding = async (key: string, draft: DeliveryDraft): Promise<void> => {
    const ok = await run(
      () =>
        api.put(
          `/api/servers/${serverId}/channel-bindings/${key}`,
          draft.mode === "webhook"
            ? { channelId: null, channelKind: "TEXT", webhookUrl: draft.webhookUrl.trim() }
            : { channelId: draft.channelId || null, channelKind: draft.channelKind },
        ),
      "Сохранено",
    );
    if (ok) setEditing(null);
  };

  const saveSetting = async (setting: NotificationSetting, draft: DeliveryDraft): Promise<void> => {
    const hook = draft.mode === "webhook";
    const ok = await run(
      () =>
        api.put(`/api/servers/${serverId}/notification-settings/${setting.eventType}`, {
          channelId: hook ? null : draft.channelId || null,
          channelKind: draft.channelKind,
          isEnabled: draft.isEnabled,
          mentions: hook ? [] : draft.mentions,
          ...(WEBHOOK_EVENTS.has(setting.eventType) ? { webhookUrl: hook ? draft.webhookUrl.trim() : null, text: draft.text.trim() || null } : {}),
        }),
      "Сохранено",
    );
    if (ok) setEditing(null);
  };

  return (
    <Panel title="Интеграции с Discord" description="Куда бот присылает доски, решения и уведомления." flush>
      {directory.isError && (
        <p className="alert alert-warn m-0 rounded-none border-x-0 border-t-0">
          Каналы и роли получить не удалось. Проверьте, что бот на сервере — до тех пор ID можно вписывать вручную.
        </p>
      )}

      {BINDINGS.map((binding) => {
        const current = (bindings.data ?? []).find((b) => b.key === binding.key);
        const details = BINDING_DETAILS[binding.key];
        return (
          <IntegrationSection
            key={binding.key}
            icon={<IntegrationIcon d={details?.icon ?? BELL_ICON} />}
            title={binding.label}
            description={details?.description}
          >
            <div className="flex flex-wrap items-center gap-3">
              <SetupButton onClick={() => setEditing({ kind: "binding", key: binding.key })} />
              {status(current?.webhookUrl ? "Через вебхук" : channelName(current?.channelId))}
            </div>
          </IntegrationSection>
        );
      })}

      {settings.isLoading ? (
        <div className="p-5">
          <LoadingState />
        </div>
      ) : settings.isError ? (
        <div className="p-5">
          <ErrorState error={settings.error} onRetry={() => void settings.refetch()} />
        </div>
      ) : (
        list.map((setting) => {
          const threadBound = THREAD_BOUND_EVENTS.has(setting.eventType);
          const where = !setting.isEnabled
            ? "Выключено"
            : setting.webhookUrl
              ? "Через вебхук"
              : threadBound
                ? setting.channelId
                  ? `В ветку обращения, запасной ${channelName(setting.channelId)}`
                  : "В ветку обращения"
                : channelName(setting.channelId);
          return (
            <IntegrationSection
              key={setting.eventType}
              icon={<IntegrationIcon d={BELL_ICON} />}
              title={notificationEventLabel(setting.eventType)}
              description={EVENT_DESCRIPTIONS[setting.eventType]}
            >
              <div className="flex flex-wrap items-center gap-3">
                <SetupButton onClick={() => setEditing({ kind: "event", eventType: setting.eventType })} />
                {status(where, setting.isEnabled && !setting.webhookUrl && !threadBound && !setting.channelId)}
              </div>
            </IntegrationSection>
          );
        })
      )}

      {editingBinding && (
        <DeliveryDialog
          key={`binding-${editingBinding.key}`}
          title={editingBinding.label}
          description={BINDING_DETAILS[editingBinding.key]?.description}
          supportsWebhook={WEBHOOK_BINDINGS.has(editingBinding.key)}
          webhookNote={WEBHOOK_NOTES[editingBinding.key]}
          channelLabel="Канал"
          only={editingBinding.key === "staff_board" || editingBinding.key === "workload_board" ? "TEXT" : undefined}
          channels={channels}
          roles={roles}
          initial={{
            mode: editingBindingValue?.webhookUrl ? "webhook" : "bot",
            channelId: editingBindingValue?.channelId ?? null,
            channelKind: editingBindingValue?.channelKind ?? "TEXT",
            webhookUrl: editingBindingValue?.webhookUrl ?? "",
            mentions: [],
            text: "",
            isEnabled: true,
          }}
          onClose={() => setEditing(null)}
          onSave={(draft) => void saveBinding(editingBinding.key, draft)}
        />
      )}

      {editingSetting && (
        <DeliveryDialog
          key={`event-${editingSetting.eventType}`}
          title={notificationEventLabel(editingSetting.eventType)}
          description={EVENT_DESCRIPTIONS[editingSetting.eventType]}
          supportsWebhook={WEBHOOK_EVENTS.has(editingSetting.eventType)}
          webhookNote={WEBHOOK_NOTES[editingSetting.eventType]}
          channelLabel={THREAD_BOUND_EVENTS.has(editingSetting.eventType) ? "Запасной канал" : "Канал"}
          withEnabled
          withRoles={editingSetting.eventType !== "CASE_CREATED"}
          withText={WEBHOOK_EVENTS.has(editingSetting.eventType)}
          channels={channels}
          roles={roles}
          initial={{
            mode: editingSetting.webhookUrl ? "webhook" : "bot",
            channelId: editingSetting.channelId,
            channelKind: editingSetting.channelKind ?? "TEXT",
            webhookUrl: editingSetting.webhookUrl ?? "",
            mentions: editingSetting.mentions,
            text: editingSetting.text ?? "",
            isEnabled: editingSetting.isEnabled,
          }}
          onClose={() => setEditing(null)}
          onSave={(draft) => void saveSetting(editingSetting, draft)}
        />
      )}
    </Panel>
  );
}

// Окно «Настроить»: бот на сервере (канал, роли, текст) или вебхук (ссылка, текст).
function DeliveryDialog({
  title,
  description,
  supportsWebhook,
  webhookNote,
  channelLabel,
  only,
  withEnabled = false,
  withRoles = false,
  withText = false,
  channels,
  roles,
  initial,
  onClose,
  onSave,
}: {
  title: string;
  description?: string;
  supportsWebhook: boolean;
  webhookNote?: string;
  channelLabel: string;
  only?: ChannelKind;
  withEnabled?: boolean;
  withRoles?: boolean;
  withText?: boolean;
  channels: DirectoryChannel[];
  roles: DirectoryRole[];
  initial: DeliveryDraft;
  onClose: () => void;
  onSave: (draft: DeliveryDraft) => void;
}) {
  const [draft, setDraft] = useState<DeliveryDraft>(initial);
  const set = (patch: Partial<DeliveryDraft>) => setDraft((prev) => ({ ...prev, ...patch }));
  const hook = supportsWebhook && draft.mode === "webhook";
  const hookValid = WEBHOOK_URL.test(draft.webhookUrl.trim());

  return (
    <Modal
      open
      title={title}
      description={description}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Отмена</Button>
          <Button variant="primary" disabled={hook && !hookValid} onClick={() => onSave(hook ? draft : { ...draft, mode: "bot" })}>
            Сохранить
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {withEnabled && <Checkbox checked={draft.isEnabled} label="Отправлять уведомление" onChange={(isEnabled) => set({ isEnabled })} />}

        {supportsWebhook && (
          <SegmentedControl
            value={draft.mode}
            options={[
              { value: "bot", label: "Бот на сервере" },
              { value: "webhook", label: "Вебхук" },
            ]}
            onChange={(mode) => set({ mode })}
          />
        )}
        {hook && webhookNote && <p className="caption">{webhookNote}</p>}

        {hook ? (
          <Field
            label="URL вебхука"
            hint={
              draft.webhookUrl.trim() && !hookValid
                ? "Нужна ссылка вида https://discord.com/api/webhooks/…"
                : "Создайте вебхук в настройках нужного канала в разделе «Интеграции»"
            }
          >
            <input placeholder="https://discord.com/api/webhooks/…" value={draft.webhookUrl} onChange={(e) => set({ webhookUrl: e.target.value })} />
          </Field>
        ) : (
          <>
            <Field label={channelLabel}>
              <ChannelPicker
                channels={channels}
                value={draft.channelId ?? ""}
                kind={draft.channelKind}
                only={only}
                onChange={(channelId, channelKind) => set({ channelId: channelId || null, channelKind })}
              />
            </Field>
            {withRoles && (
              <Field label="Упоминать роли">
                <RolePicker
                  roles={roles}
                  value={draft.mentions.filter((m) => m.startsWith("role:")).map((m) => m.slice(5))}
                  onChange={(roleIds) => set({ mentions: roleIds.map((id) => `role:${id}`) })}
                />
              </Field>
            )}
          </>
        )}

        {withText && (
          <Field
            label="Текст"
            hint={
              hook
                ? "Будем отправлять вместе с уведомлением. Можно вставлять упоминания ролей в формате <@&ID>"
                : "Будем отправлять вместе с уведомлением после упоминаний. Без текста — стандартная строка"
            }
          >
            <textarea
              rows={3}
              maxLength={1000}
              placeholder={hook ? "<@&ID> <@&ID> — поступило новое обращение" : "Поступило новое обращение"}
              value={draft.text}
              onChange={(e) => set({ text: e.target.value })}
            />
          </Field>
        )}
      </div>
    </Modal>
  );
}

// Лидер и заместители.
export function AccessPanel({ serverId }: { serverId: string }) {
  const { isDeveloper, has, grantable, run } = useSettingsAccess(serverId);
  const canManageAccess = has("access.manage");

  const permissions = useQuery({
    queryKey: ["permissions", serverId],
    queryFn: () => api.get<PermissionRow[]>(`/api/servers/${serverId}/permissions`),
  });

  const [granting, setGranting] = useState<AccessRole | null>(null);
  const [revoking, setRevoking] = useState<{ userId: string; username: string; leader?: boolean } | null>(null);
  const [editing, setEditing] = useState<{ userId: string; username: string; permissions: DeputyPermission[] } | null>(null);

  const leader = (permissions.data ?? []).find((p) => p.role === "LEADER") ?? null;
  const deputies = (permissions.data ?? []).filter((p) => p.role === "DEPUTY_LEADER");

  const removeIcon = (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden>
      <path d="M18 6 6 18M6 6l12 12" />
    </svg>
  );

  return (
    <>
      <Panel title="Доступ к панели" description="Те, у кого доступ к управлению" flush>
        {permissions.isLoading ? (
          <div className="p-4">
            <LoadingState />
          </div>
        ) : permissions.isError ? (
          <div className="p-4">
            <ErrorState error={permissions.error} onRetry={() => void permissions.refetch()} />
          </div>
        ) : (
          <>
            <section className="p-4 [&+&]:border-t [&+&]:border-t-rule">
              <h3 className="heading-section mb-[.6rem]">Лидер</h3>
              {leader ? (
                <UserRow
                  user={leader}
                  action={
                    isDeveloper && (
                      <>
                        <Button size="sm" variant="ghost" onClick={() => setGranting("LEADER")}>
                          Сменить
                        </Button>
                        <button
                          type="button"
                          className="btn-icon size-7 rounded-lg hover:bg-elevated"
                          title="Забрать доступ"
                          aria-label={`Забрать доступ у ${leader.globalName ?? leader.username}`}
                          onClick={() => setRevoking({ userId: leader.userId, username: leader.globalName ?? leader.username, leader: true })}
                        >
                          {removeIcon}
                        </button>
                      </>
                    )
                  }
                />
              ) : (
                <div className="empty-slot max-w-[34rem]">
                  Лидер не назначен
                  {isDeveloper && (
                    <Button size="sm" variant="ghost" onClick={() => setGranting("LEADER")}>
                      Назначить
                    </Button>
                  )}
                </div>
              )}
            </section>

            <section className="p-4 [&+&]:border-t [&+&]:border-t-rule">
              <h3 className="heading-section mb-[.6rem]">Заместители</h3>
              {deputies.length === 0 ? (
                <div className="empty-slot max-w-[34rem]">Пока пусто</div>
              ) : (
                <ul className="flex flex-col gap-[.4rem] max-w-[34rem]">
                  {deputies.map((deputy) => (
                    <li key={deputy.userId}>
                      <UserRow
                        user={deputy}
                        action={
                          deputy.manageable && (
                            <>
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() =>
                                  setEditing({
                                    userId: deputy.userId,
                                    username: deputy.globalName ?? deputy.username,
                                    permissions: deputy.permissions,
                                  })
                                }
                              >
                                Права
                              </Button>
                              <button
                                type="button"
                                className="btn-icon size-7 rounded-lg hover:bg-elevated"
                                title="Забрать доступ"
                                aria-label={`Забрать доступ у ${deputy.globalName ?? deputy.username}`}
                                onClick={() => setRevoking({ userId: deputy.userId, username: deputy.globalName ?? deputy.username })}
                              >
                                {removeIcon}
                              </button>
                            </>
                          )
                        }
                      />
                    </li>
                  ))}
                </ul>
              )}
              {canManageAccess && (
                <button type="button" className="btn-add-row mt-2 max-w-[34rem]" onClick={() => setGranting("DEPUTY_LEADER")}>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
                    <path d="M12 5v14M5 12h14" />
                  </svg>
                  Добавить заместителя
                </button>
              )}
            </section>
          </>
        )}
      </Panel>

      <RevokeAccessDialog
        person={revoking}
        onClose={() => setRevoking(null)}
        onConfirm={async () => {
          if (!revoking) return;
          const ok = await run(() => api.del(`/api/servers/${serverId}/permissions/${revoking.userId}`), "Доступ забран");
          if (ok) setRevoking(null);
        }}
      />

      <GrantAccessDialog
        key={granting ?? "closed"}
        role={granting}
        serverId={serverId}
        leader={leader}
        people={permissions.data ?? []}
        grantable={grantable}
        onClose={() => setGranting(null)}
        onSubmit={async (form) => {
          const ok = await run(
            () =>
              api.put(`/api/servers/${serverId}/permissions`, {
                discordUserId: form.discordUserId,
                role: form.role,
                scopes: [],
                ...(form.role === "DEPUTY_LEADER" ? { permissions: form.permissions } : {}),
              }),
            form.role === "LEADER" ? "Лидер назначен" : "Заместитель добавлен",
          );
          if (ok) setGranting(null);
        }}
      />

      <DeputyRightsDialog
        key={editing?.userId ?? "closed"}
        person={editing}
        grantable={grantable}
        onClose={() => setEditing(null)}
        onSave={async (permissions) => {
          if (!editing) return;
          const ok = await run(
            () => api.patch(`/api/servers/${serverId}/permissions/${editing.userId}`, { permissions }),
            "Права заместителя сохранены",
          );
          if (ok) setEditing(null);
        }}
      />
    </>
  );
}

// Галочки заместителя.
export function DeputyPermissionPicker({
  value,
  grantable,
  onChange,
}: {
  value: DeputyPermission[];
  grantable: DeputyPermission[];
  onChange: (value: DeputyPermission[]) => void;
}) {
  return (
    <fieldset className="check-list">
      {DEPUTY_PERMISSIONS.map((permission) => {
        const checked = value.includes(permission);
        const locked = !grantable.includes(permission);
        return (
          <label key={permission} className={`check-list-item ${locked ? "check-list-item-locked" : ""}`}>
            <input
              type="checkbox"
              checked={checked}
              disabled={locked}
              onChange={(e) =>
                onChange(
                  DEPUTY_PERMISSIONS.filter((p) => (p === permission ? e.target.checked : value.includes(p))),
                )
              }
            />
            <span className="min-w-0">
              <span className="check-label">{DEPUTY_PERMISSION_LABELS[permission].label}</span>
              <span className="check-hint">
                {DEPUTY_PERMISSION_LABELS[permission].hint}
                {locked ? " — у вас самого этого права нет" : ""}
              </span>
            </span>
          </label>
        );
      })}
    </fieldset>
  );
}


// Запрет перемещения каналов.
export function ChannelLockPanel({
  enabled,
  locked,
  categories,
  loading,
  onToggle,
  onChange,
}: {
  enabled: boolean;
  locked: string[];
  categories: { id: string; name: string }[];
  loading: boolean;
  onToggle: (enabled: boolean) => void;
  onChange: (lockedCategoryIds: string[], message: string) => void;
}) {
  const lockedSet = new Set(locked);
  const closed = categories.filter((c) => lockedSet.has(c.id)).length;
  return (
    <Panel
      title="Запрет перемещения каналов"
      action={<Switch checked={enabled} label="Запрет перемещения каналов" onChange={onToggle} />}
      flush
    >
      {!enabled ? (
        <p className="panel-note">
          Выключен.
        </p>
      ) : categories.length === 0 ? (
        <p className="panel-note">{loading ? "Загружаем категории сервера…" : "Категорий на сервере нет или бот их не видит."}</p>
      ) : (
        <>
          <div className="lock-tiles-bar">
            <span>
              Закрыто <span className="text-ink">{closed}</span> из {categories.length}
            </span>
            <span className="flex gap-1">
              <Button
                size="sm"
                variant="ghost"
                disabled={closed === categories.length}
                onClick={() => onChange([...new Set([...locked, ...categories.map((c) => c.id)])], "Все категории закрыты для перемещений")}
              >
                Закрыть все
              </Button>
              <Button
                size="sm"
                variant="ghost"
                disabled={closed === 0}
                onClick={() => onChange(locked.filter((id) => !categories.some((c) => c.id === id)), "Все категории открыты")}
              >
                Открыть все
              </Button>
            </span>
          </div>
          <ul className="lock-tiles">
            {categories.map((category) => {
              const isLocked = lockedSet.has(category.id);
              return (
                <li key={category.id} className={`lock-tile ${isLocked ? "lock-tile-on" : ""}`}>
                  <span className="lock-tile-icon" aria-hidden>
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      {isLocked ? (
                        <path d="M6 11h12v10H6zM8 11V7a4 4 0 0 1 8 0v4" />
                      ) : (
                        <path d="M6 11h12v10H6zM8 11V7a4 4 0 0 1 7.5-2" />
                      )}
                    </svg>
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="lock-tile-name">{category.name}</div>
                    <div className="lock-tile-note">{isLocked ? "Каналы стоят на месте" : "Перемещать можно"}</div>
                  </div>
                  <Switch
                    checked={isLocked}
                    label={`Закрыть категорию «${category.name}» для перемещений`}
                    onChange={(next) =>
                      onChange(
                        next ? [...locked, category.id] : locked.filter((id) => id !== category.id),
                        next ? `Категория «${category.name}» закрыта для перемещений` : `Категория «${category.name}» открыта`,
                      )
                    }
                  />
                </li>
              );
            })}
          </ul>
        </>
      )}
    </Panel>
  );
}

export function RevokeAccessDialog({
  person,
  onClose,
  onConfirm,
}: {
  person: { username: string } | null;
  onClose: () => void;
  onConfirm: () => void | Promise<void>;
}) {
  return (
    <Modal
      open={person !== null}
      title={`Забрать доступ у ${person?.username ?? ""}?`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Отмена</Button>
          <Button variant="danger" onClick={() => void onConfirm()}>
            Забрать доступ
          </Button>
        </>
      }
    />
  );
}

export type GrantForm = { discordUserId: string; role: AccessRole; permissions: DeputyPermission[] };

// Выдача доступа.
export function GrantAccessDialog({
  role,
  serverId,
  leader,
  people,
  grantable,
  onClose,
  onSubmit,
}: {
  role: AccessRole | null;
  serverId: string;
  leader: PermissionRow | null;
  people: PermissionRow[];
  grantable: DeputyPermission[];
  onClose: () => void;
  onSubmit: (form: GrantForm) => void | Promise<void>;
}) {
  const [form, setForm] = useState<GrantForm>({
    discordUserId: "",
    role: role ?? "DEPUTY_LEADER",
    permissions: role === "DEPUTY_LEADER" ? [...grantable] : [],
  });
  const alreadyManaging = people.find(
    (p) => p.discordUserId === form.discordUserId && (p.role === "LEADER" || p.role === "DEPUTY_LEADER"),
  );

  return (
    <Modal
      open={role !== null}
      title={form.role === "LEADER" ? (leader ? "Сменить лидера" : "Назначить лидера") : "Добавить заместителя"}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Отмена</Button>
          <Button
            variant="primary"
            disabled={!/^\d{17,20}$/.test(form.discordUserId) || Boolean(alreadyManaging)}
            onClick={() => void onSubmit(form)}
          >
            {form.role === "LEADER" ? "Назначить" : "Добавить"}
          </Button>
        </>
      }
    >
      <Field label="Пользователь" hint="Найдите по имени или вставьте Discord ID — поиск принимает оба варианта">
        <MemberLookup
          serverId={serverId}
          value={form.discordUserId}
          allowExisting
          onPick={(user) => setForm({ ...form, discordUserId: user?.discordUserId ?? "" })}
        />
      </Field>
      {alreadyManaging && (
        <p className="alert alert-warn mt-3">
          У {alreadyManaging.globalName ?? alreadyManaging.username} уже есть доступ «
          {alreadyManaging.role === "LEADER" ? "Лидер" : "Заместитель лидера"}». Назначить его{" "}
          {form.role === "LEADER" ? "лидером" : "заместителем"} можно, только забрав текущий доступ.
        </p>
      )}
      {form.role === "DEPUTY_LEADER" && (
        <div className="mt-4">
          <DeputyPermissionPicker
            value={form.permissions}
            grantable={grantable}
            onChange={(permissions) => setForm({ ...form, permissions })}
          />
        </div>
      )}
    </Modal>
  );
}

export function DeputyRightsDialog({
  person,
  grantable,
  onClose,
  onSave,
}: {
  person: { username: string; permissions: DeputyPermission[] } | null;
  grantable: DeputyPermission[];
  onClose: () => void;
  onSave: (permissions: DeputyPermission[]) => void | Promise<void>;
}) {
  const [permissions, setPermissions] = useState<DeputyPermission[]>(person?.permissions ?? []);

  return (
    <Modal
      open={person !== null}
      title="Редактирование прав"
      description={`Управляйте доступами к разделам для ${person?.username ?? ""}.`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Отмена</Button>
          <Button variant="primary" onClick={() => void onSave(permissions)}>
            Сохранить
          </Button>
        </>
      }
    >
      <DeputyPermissionPicker value={permissions} grantable={grantable} onChange={setPermissions} />
    </Modal>
  );
}
