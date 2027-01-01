import { useState } from "react";
import { api, useDirectory, useInvalidate, useParserConfigs } from "../api/hooks";
import type { DirectoryChannel, DirectoryRole, ParserConfigItem } from "../api/types";
import { EMPTY_TARGET, TargetFields, targetReady, type Target } from "../components/DiscordTarget";
import { IntegrationIcon, IntegrationSection } from "../components/IntegrationSection";
import { useToast } from "../components/Toast";
import { Button, Checkbox, ConfirmDialog, ErrorState, Field, LoadingState, Modal, Panel, Tag } from "../components/ui";

const SYNC_ICON = "M21 12a9 9 0 0 1-15.5 6.2L3 16M3 12a9 9 0 0 1 15.5-6.2L21 8M21 3v5h-5M3 21v-5h5";
const FEED_ICON = "M4 11a9 9 0 0 1 9 9M4 4a16 16 0 0 1 16 16M5 20a1 1 0 1 0 0-2 1 1 0 0 0 0 2";

type Draft = {
  instance: string;
  sectionUrl: string;
  addToCases: boolean;
  notify: Target;
  forum: Target;
  isEnabled: boolean;
};

const EMPTY_DRAFT: Draft = {
  instance: "",
  sectionUrl: "",
  addToCases: true,
  notify: { ...EMPTY_TARGET, enabled: true },
  forum: EMPTY_TARGET,
  isEnabled: true,
};

const fromConfig = (config: ParserConfigItem): Draft => ({
  instance: config.instance ?? "",
  sectionUrl: config.sectionUrl,
  addToCases: config.addToCases,
  notify: {
    enabled: config.notifyEnabled,
    mode: config.notifyWebhookUrl ? "webhook" : "bot",
    channelId: config.notifyChannelId,
    webhookUrl: config.notifyWebhookUrl ?? "",
    mentions: config.notifyMentions ?? [],
    text: config.notifyText ?? "",
  },
  forum: {
    enabled: Boolean(config.forumChannelId || config.forumWebhookUrl),
    mode: config.forumWebhookUrl ? "webhook" : "bot",
    channelId: config.forumChannelId,
    webhookUrl: config.forumWebhookUrl ?? "",
    mentions: config.forumMentions ?? [],
    text: config.forumText ?? "",
  },
  isEnabled: config.isEnabled,
});

const isUrl = (value: string): boolean => {
  try {
    return /^https?:$/.test(new URL(value).protocol);
  } catch {
    return false;
  }
};

const toPayload = (draft: Draft) => {
  const bot = (t: Target) => t.enabled && t.mode === "bot";
  const hook = (t: Target) => t.enabled && t.mode === "webhook";
  return {
    instance: draft.instance.trim() || null,
    sectionUrl: draft.sectionUrl.trim(),
    addToCases: draft.addToCases,
    notifyEnabled: draft.notify.enabled,
    notifyChannelId: bot(draft.notify) ? draft.notify.channelId : null,
    notifyWebhookUrl: hook(draft.notify) ? draft.notify.webhookUrl.trim() : null,
    notifyMentions: bot(draft.notify) ? draft.notify.mentions : [],
    notifyText: draft.notify.enabled ? draft.notify.text.trim() || null : null,
    forumChannelId: bot(draft.forum) ? draft.forum.channelId : null,
    forumWebhookUrl: hook(draft.forum) ? draft.forum.webhookUrl.trim() : null,
    forumMentions: bot(draft.forum) ? draft.forum.mentions : [],
    forumText: draft.forum.enabled ? draft.forum.text.trim() || null : null,
    isEnabled: draft.isEnabled,
  };
};

// Интеграции с форумом: какие разделы отслеживаем и куда отправляем новые темы.
export default function ForumIntegrations({ serverId }: { serverId: string }) {
  const configs = useParserConfigs(serverId);
  const directory = useDirectory(serverId);
  const invalidate = useInvalidate(serverId);
  const { notify } = useToast();

  const [editing, setEditing] = useState<{ id: string | null; draft: Draft } | null>(null);
  const [deleting, setDeleting] = useState<ParserConfigItem | null>(null);
  const [saving, setSaving] = useState(false);

  const list = configs.data ?? [];

  const save = async (): Promise<void> => {
    if (!editing) return;
    const { id, draft } = editing;
    const payload = toPayload(draft);
    setSaving(true);
    try {
      if (id) await api.patch(`/api/servers/${serverId}/parser-configs/${id}`, payload);
      else await api.post(`/api/servers/${serverId}/parser-configs`, { ...payload, adapter: "xenforo-html", intervalSeconds: 300 });
      invalidate("parser", "cases");
      notify(id ? "Интеграция сохранена" : "Интеграция создана");
      setEditing(null);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Не удалось сохранить интеграцию", "error");
    } finally {
      setSaving(false);
    }
  };

  const remove = async (config: ParserConfigItem): Promise<void> => {
    try {
      await api.del(`/api/servers/${serverId}/parser-configs/${config.id}`);
      invalidate("parser", "cases");
      notify("Интеграция удалена");
      setEditing(null);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Не удалось удалить интеграцию", "error");
    }
  };

  return (
    <Panel title="Интеграции с форумом" description="Поддерживаются форумы на XenForo, данные обновляются раз в 5 минут." flush>
      <IntegrationSection
        icon={<IntegrationIcon d={SYNC_ICON} />}
        title="Синхронизация обращений"
        description="Отслеживаем публикации в нужном разделе, отправляем уведомления или добавляем их в рабочее пространство."
      >
        {configs.isLoading ? (
          <LoadingState />
        ) : configs.isError ? (
          <ErrorState error={configs.error} onRetry={() => void configs.refetch()} />
        ) : (
          <div className="flex flex-col gap-2">
            {list.map((config) => (
              <button
                key={config.id}
                type="button"
                className="block w-full max-w-[34rem] cursor-pointer rounded-[10px] border border-rule bg-inset px-4 py-3 text-left transition-colors hover:border-rule-strong"
                onClick={() => setEditing({ id: config.id, draft: fromConfig(config) })}
              >
                <span className="flex items-center gap-2">
                  <span className="caption min-w-0 flex-1 truncate">
                    {config.instance ? `${config.instance} · ${config.name}` : config.name}
                  </span>
                  {!config.isEnabled ? <Tag>выключена</Tag> : config.consecutiveFailures > 0 ? <Tag tone="warn">не отвечает</Tag> : null}
                </span>
                <span className="mt-0.5 block break-all text-[.875rem] text-ink">{config.sectionUrl}</span>
              </button>
            ))}

            <div className={list.length ? "mt-2" : ""}>
              <Button onClick={() => setEditing({ id: null, draft: EMPTY_DRAFT })}>
                <IntegrationIconSmall d={FEED_ICON} />
                Добавить интеграцию
              </Button>
            </div>
          </div>
        )}
      </IntegrationSection>

      {editing && (
        <IntegrationDialog
          editing={editing}
          instances={[...new Set(list.map((c) => c.instance?.trim()).filter((v): v is string => Boolean(v)))]}
          channels={directory.data?.channels ?? []}
          roles={directory.data?.roles ?? []}
          saving={saving}
          onChange={(draft) => setEditing({ ...editing, draft })}
          onClose={() => setEditing(null)}
          onSave={() => void save()}
          onDelete={editing.id ? () => setDeleting(list.find((c) => c.id === editing.id) ?? null) : undefined}
        />
      )}

      <ConfirmDialog
        open={deleting !== null}
        title="Удалить интеграцию?"
        description="Раздел перестанет отслеживаться. Уже добавленные обращения останутся."
        onCancel={() => setDeleting(null)}
        onConfirm={() => {
          const target = deleting;
          setDeleting(null);
          if (target) void remove(target);
        }}
      />
    </Panel>
  );
}

function IntegrationIconSmall({ d }: { d: string }) {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={d} />
    </svg>
  );
}

const NEW_INSTANCE = "__new__";

// «В инстанцию»: вкладка «Обращений» — одна из существующих или новая.
function InstancePicker({ value, instances, onChange }: { value: string; instances: string[]; onChange: (value: string) => void }) {
  const [creating, setCreating] = useState(value !== "" && !instances.includes(value));

  return (
    <div className="ml-7 max-w-[20rem] space-y-2">
      <Field label="В инстанцию">
        <select
          value={creating ? NEW_INSTANCE : value}
          onChange={(e) => {
            if (e.target.value === NEW_INSTANCE) {
              setCreating(true);
              onChange("");
            } else {
              setCreating(false);
              onChange(e.target.value);
            }
          }}
        >
          <option value="">Не выбрана</option>
          {instances.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
          <option value={NEW_INSTANCE}>Новая вкладка…</option>
        </select>
      </Field>
      {creating && (
        <input autoFocus maxLength={100} placeholder="Например, Верховный суд" value={value} onChange={(e) => onChange(e.target.value)} />
      )}
    </div>
  );
}

function IntegrationDialog({
  editing,
  instances,
  channels,
  roles,
  saving,
  onChange,
  onClose,
  onSave,
  onDelete,
}: {
  editing: { id: string | null; draft: Draft };
  instances: string[];
  channels: DirectoryChannel[];
  roles: DirectoryRole[];
  saving: boolean;
  onChange: (draft: Draft) => void;
  onClose: () => void;
  onSave: () => void;
  onDelete?: () => void;
}) {
  const { draft } = editing;
  const set = (patch: Partial<Draft>) => onChange({ ...draft, ...patch });
  const ready = isUrl(draft.sectionUrl.trim()) && targetReady(draft.notify, "TEXT") && targetReady(draft.forum, "FORUM");

  return (
    <Modal
      open
      title={editing.id ? "Форумная интеграция" : "Создание форумной интеграции"}
      onClose={onClose}
      footer={
        <>
          {onDelete && (
            <span className="mr-auto">
              <Button variant="ghost" onClick={onDelete}>
                Удалить
              </Button>
            </span>
          )}
          <Button onClick={onClose}>Отмена</Button>
          <Button variant="primary" disabled={!ready || saving} onClick={onSave}>
            {editing.id ? "Сохранить" : "Создать интеграцию"}
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        <Field label="Ссылка на форум" hint="Форумный раздел для отслеживания">
          <input
            autoFocus={!editing.id}
            placeholder="https://forum.example.com/forums/razdel.123/"
            value={draft.sectionUrl}
            onChange={(e) => set({ sectionUrl: e.target.value })}
          />
        </Field>

        <div>
          <p className="caption mb-2">При появлении нового обращения</p>
          <div className="space-y-3">
            <Checkbox checked={draft.addToCases} label="Добавлять обращение в рабочее пространство" onChange={(addToCases) => set({ addToCases })} />
            {draft.addToCases && (
              <InstancePicker value={draft.instance} instances={instances} onChange={(instance) => set({ instance })} />
            )}

            <Checkbox
              checked={draft.notify.enabled}
              label="Отправлять сообщение в Discord-канал"
              onChange={(enabled) => set({ notify: { ...draft.notify, enabled } })}
            />
            {draft.notify.enabled && (
              <TargetFields kind="TEXT" target={draft.notify} channels={channels} roles={roles} onChange={(notify) => set({ notify })} />
            )}

            <Checkbox
              checked={draft.forum.enabled}
              label="Создавать публикацию в Discord-форуме"
              onChange={(enabled) => set({ forum: { ...draft.forum, enabled } })}
            />
            {draft.forum.enabled && (
              <TargetFields kind="FORUM" target={draft.forum} channels={channels} roles={roles} onChange={(forum) => set({ forum })} />
            )}
          </div>
        </div>

        {editing.id && (
          <div className="border-t border-rule pt-4">
            <Checkbox checked={draft.isEnabled} label="Отслеживать раздел" onChange={(isEnabled) => set({ isEnabled })} />
          </div>
        )}
      </div>
    </Modal>
  );
}
