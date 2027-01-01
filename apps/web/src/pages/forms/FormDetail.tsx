import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { ApiError, api, useDirectory } from "../../api/hooks";
import { usePageTitle, useUrlParam } from "../../api/url-state";
import { targetReady } from "../../components/DiscordTarget";
import { useToast } from "../../components/Toast";
import { Button, ConfirmDialog, EmptyState, ErrorState, LoadingState } from "../../components/ui";
import { FormEditor } from "./FormEditor";
import { FormResponses } from "./FormResponses";
import { FormSettings } from "./FormSettings";
import { CopyLink, ICONS, Icon } from "./parts";
import { useAutosave } from "./useAutosave";
import {
  EMPTY_SETTINGS,
  SLUG,
  plural,
  sameFields,
  sameSettings,
  savableFields,
  settingsFrom,
  settingsPayload,
  useForm,
  type FormField,
  type FormItem,
  type SettingsDraft,
} from "./model";

const TABS = ["editor", "responses", "settings"] as const;
type Tab = (typeof TABS)[number];

const TAB_LABELS: Record<Tab, string> = { editor: "Редактор", responses: "Ответы", settings: "Настройки" };
const BROWSER_TITLES: Record<Tab, string> = { editor: "Форма", responses: "Ответы", settings: "Настройки" };

// Страница формы: редактор, ответы и настройки.
// Вопросы сохраняются сами, настройки — кнопкой, чтобы случайная правка не ушла в работу.
// Черновики живут здесь, поэтому переключение вкладок их не сбрасывает.
export default function FormDetail({ serverId }: { serverId: string }) {
  const { formId } = useParams<{ formId: string }>();
  const form = useForm(serverId, formId);
  const directory = useDirectory(serverId);
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { notify } = useToast();
  const [tab, setTab] = useUrlParam<Tab>("tab", TABS, "editor", (next) => (next === "responses" ? [] : ["response"]));

  const [base, setBase] = useState<FormItem | null>(null);
  const [fields, setFields] = useState<FormField[]>([]);
  const [settings, setSettings] = useState<SettingsDraft>(EMPTY_SETTINGS);
  const [savingSettings, setSavingSettings] = useState(false);
  const [slugError, setSlugError] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);

  // Сервер прислал новую версию: берём её туда, где нет несохранённых правок.
  const fresh = form.data;
  if (fresh && (base?.id !== fresh.id || base.updatedAt !== fresh.updatedAt)) {
    const previous = base?.id === fresh.id ? base : null;
    setBase(fresh);
    if (!previous || sameFields(fields, previous.fields)) setFields(fresh.fields);
    if (!previous || JSON.stringify(settings) === JSON.stringify(settingsFrom(previous))) setSettings(settingsFrom(fresh));
  }

  usePageTitle(BROWSER_TITLES[tab]);

  const apiBase = `/api/servers/${serverId}/forms/${formId}`;
  const accept = (updated: FormItem) => {
    queryClient.setQueryData(["forms", serverId, updated.id], updated);
    void queryClient.invalidateQueries({ queryKey: ["forms", serverId], exact: true });
  };

  const savable = base ? savableFields(fields, base.fields) : [];
  const fieldsKey = base && !sameFields(savable, base.fields) ? JSON.stringify(savable) : null;
  const fieldsSave = useAutosave(
    fieldsKey,
    async (key) => accept(await api.put<FormItem>(`${apiBase}/fields`, { fields: JSON.parse(key) as FormField[] })),
    () => notify("Последние изменения вопросов не сохранились", "error"),
  );

  const settingsReady = settings.title.trim() !== "" && SLUG.test(settings.slug) && targetReady(settings.notify, "TEXT", true) && targetReady(settings.forum, "FORUM");
  const settingsDirty = base !== null && !sameSettings(settings, settingsFrom(base));

  const saveSettings = async (): Promise<void> => {
    setSavingSettings(true);
    setSlugError(null);
    try {
      const updated = await api.patch<FormItem>(apiBase, settingsPayload(settings));
      accept(updated);
      setSettings(settingsFrom(updated));
      notify("Настройки сохранены");
    } catch (err) {
      const message = err instanceof Error ? err.message : "Не удалось сохранить настройки";
      if (err instanceof ApiError && err.code === "FORM_SLUG_TAKEN") setSlugError(message);
      notify(message, "error");
    } finally {
      setSavingSettings(false);
    }
  };

  const unsaved = Boolean(fieldsKey) || settingsDirty;
  useEffect(() => {
    if (!unsaved) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsaved]);

  if (form.isLoading) return <LoadingState />;
  if (form.isError || !base) {
    if (form.error instanceof ApiError && form.error.status === 404) {
      return (
        <EmptyState
          title="Форма не найдена"
          hint="Возможно, её удалили или она относится к другому окружению."
          action={<Button onClick={() => navigate("/forms")}>К списку форм</Button>}
        />
      );
    }
    return <ErrorState error={form.error} onRetry={() => void form.refetch()} />;
  }

  // Счётчик берём из свежего ответа сервера: он меняется и без правок самой формы.
  const responseCount = fresh?.id === base.id ? fresh.responseCount : base.responseCount;

  return (
    <>
      <button type="button" className="btn btn-ghost btn-back" onClick={() => (settingsDirty ? setLeaving(true) : navigate("/forms"))}>
        <Icon d={ICONS.back} size={14} />
        Формы
      </button>

      <header className="page-head">
        <div className="min-w-0">
          <h1 className="page-title [overflow-wrap:anywhere]">{base.title}</h1>
          <div className="mt-2">
            <CopyLink slug={base.slug} />
          </div>
        </div>
      </header>

      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div className="segmented" role="tablist" aria-label="Разделы формы">
          {TABS.map((value) => (
            <button key={value} type="button" role="tab" aria-selected={tab === value} aria-pressed={tab === value} className="segmented-option" onClick={() => setTab(value)}>
              {TAB_LABELS[value]}
            </button>
          ))}
        </div>
        {tab === "editor" && fieldsSave.error && (
          <span className="flex min-w-0 flex-wrap items-center gap-x-2 text-[.8125rem] text-danger" role="alert">
            Не сохранено: {fieldsSave.error}
            <button type="button" className="link-muted underline" onClick={fieldsSave.retry}>
              Повторить
            </button>
          </span>
        )}
        {tab === "responses" && responseCount > 0 && (
          <span className="caption">
            Всего {responseCount} {plural(responseCount, "ответ", "ответа", "ответов")}
          </span>
        )}
      </div>

      {tab === "editor" && <FormEditor fields={fields} onChange={setFields} />}
      {tab === "responses" && <FormResponses serverId={serverId} form={base} />}
      {tab === "settings" && (
        <FormSettings
          serverId={serverId}
          draft={settings}
          channels={directory.data?.channels ?? []}
          roles={directory.data?.roles ?? []}
          directoryFailed={directory.isError}
          slugError={slugError}
          canSave={settingsDirty && settingsReady}
          saving={savingSettings}
          onSave={() => void saveSettings()}
          onChange={(patch) => {
            if (patch.slug !== undefined) setSlugError(null);
            setSettings((current) => ({ ...current, ...patch }));
          }}
        />
      )}

      <ConfirmDialog
        open={leaving}
        title="Уйти без сохранения?"
        description="Изменения в настройках формы не сохранены и будут потеряны."
        confirmLabel="Уйти"
        onCancel={() => setLeaving(false)}
        onConfirm={() => navigate("/forms")}
      />
    </>
  );
}
