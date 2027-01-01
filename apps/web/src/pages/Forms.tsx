import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api, useDirectory, useInvalidate } from "../api/hooks";
import { usePageTitle } from "../api/url-state";
import type { DirectoryChannel } from "../api/types";
import { EMPTY_TARGET, targetReady } from "../components/DiscordTarget";
import { useToast } from "../components/Toast";
import { Button, ConfirmDialog, EmptyState, ErrorState, Field, LoadingState, Modal, PageHeader, Panel } from "../components/ui";
import { CopyLink, FormIcon, ICONS, Icon, SlugField } from "./forms/parts";
import { FormTargets } from "./forms/FormTargets";
import { EMPTY_SETTINGS, SLUG, settingsPayload, slugify, useForms, type FormItem, type FormSummary, type SettingsDraft } from "./forms/model";

// Формы: список и создание.
export default function Forms({ serverId }: { serverId: string }) {
  usePageTitle("Формы");
  const forms = useForms(serverId);
  const directory = useDirectory(serverId);
  const [creating, setCreating] = useState(false);

  const list = forms.data ?? [];
  const channels = directory.data?.channels ?? [];

  return (
    <>
      <PageHeader
        title="Формы"
        description="Собирайте отчёты от состава и заявки с отправкой в Discord."
        actions={
          <Button variant="primary" onClick={() => setCreating(true)}>
            Создать форму
          </Button>
        }
      />

      {forms.isLoading ? (
        <LoadingState />
      ) : forms.isError ? (
        <ErrorState error={forms.error} onRetry={() => void forms.refetch()} />
      ) : list.length === 0 ? (
        <Panel>
          <EmptyState
            title="Форм пока нет"
            hint="Создайте первую форму: соберите вопросы, отправьте ссылку и получайте ответы в панели и в Discord."
            action={
              <Button variant="primary" onClick={() => setCreating(true)}>
                Создать форму
              </Button>
            }
          />
        </Panel>
      ) : (
        <div className="flex flex-col gap-4">
          {list.map((form) => (
            <FormCard key={form.id} serverId={serverId} form={form} channels={channels} />
          ))}
        </div>
      )}

      {creating && <CreateFormDialog serverId={serverId} onClose={() => setCreating(false)} />}
    </>
  );
}

function FormCard({ serverId, form, channels }: { serverId: string; form: FormSummary; channels: DirectoryChannel[] }) {
  const queryClient = useQueryClient();
  const invalidate = useInvalidate(serverId);
  const { notify } = useToast();
  const [deleting, setDeleting] = useState(false);

  const remove = async (): Promise<void> => {
    setDeleting(false);
    try {
      await api.del(`/api/servers/${serverId}/forms/${form.id}`);
      queryClient.removeQueries({ queryKey: ["forms", serverId, form.id] });
      invalidate("forms");
      notify("Форма удалена");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Не удалось удалить форму", "error");
    }
  };

  const channelName = (id: string | null) => {
    const channel = channels.find((c) => c.id === id);
    return channel ? (channel.isForum ? channel.name : `#${channel.name}`) : null;
  };
  const way = (mode: "bot" | "webhook" | null, id: string | null) => (mode === "webhook" ? "через вебхук" : (channelName(id) ?? "через бота"));
  const destinations = [
    form.notify ? `Сообщение в канал: ${way(form.notify, form.notifyChannelId)}` : null,
    form.forum ? `Публикация в форуме: ${way(form.forum, form.forumChannelId)}` : null,
  ].filter(Boolean);

  return (
    <section className="card p-5 max-[640px]:p-4">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <span className="flex min-w-0 items-center gap-2.5 text-[1.0625rem] font-semibold text-ink">
          <span className="shrink-0 text-faint">
            <FormIcon />
          </span>
          <span className="min-w-0 [overflow-wrap:anywhere]">{form.title}</span>
        </span>
        <button type="button" className="btn-icon hover:text-danger!" title="Удалить форму" aria-label={`Удалить форму «${form.title}»`} onClick={() => setDeleting(true)}>
          <Icon d={ICONS.trash} />
        </button>
      </div>

      <div className="mt-3">
        <CopyLink slug={form.slug} />
      </div>

      <dl className="mt-4 grid gap-x-8 gap-y-3 sm:grid-cols-3">
        <div>
          <dt className="caption">Отправка в Discord</dt>
          <dd className="text-ink">
            {destinations.length ? destinations.map((line) => <span key={line} className="block [overflow-wrap:anywhere]">{line}</span>) : <span className="text-muted">Не настроена — ответы только в панели</span>}
          </dd>
        </div>
      </dl>

      <div className="mt-5 flex flex-wrap gap-2">
        <Link to={`/forms/${form.id}`} className="btn btn-secondary">
          Редактировать форму
        </Link>
      </div>

      <ConfirmDialog
        open={deleting}
        title={`Удалить форму «${form.title}»?`}
        description={
          form.responseCount > 0
            ? "Вместе с формой будут удалены все ответы. Вернуть их не получится. Сообщения в Discord останутся."
            : "Ссылка на форму перестанет открываться. Вернуть форму не получится."
        }
        onCancel={() => setDeleting(false)}
        onConfirm={() => void remove()}
      />
    </section>
  );
}

function CreateFormDialog({ serverId, onClose }: { serverId: string; onClose: () => void }) {
  const directory = useDirectory(serverId);
  const invalidate = useInvalidate(serverId);
  const navigate = useNavigate();
  const { notify } = useToast();

  const [draft, setDraft] = useState<SettingsDraft>({ ...EMPTY_SETTINGS, notify: EMPTY_TARGET, forum: EMPTY_TARGET });
  const [slugTouched, setSlugTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [slugError, setSlugError] = useState<string | null>(null);

  const set = (patch: Partial<SettingsDraft>) => setDraft((current) => ({ ...current, ...patch }));
  const slugValid = SLUG.test(draft.slug);
  const ready = draft.title.trim() !== "" && slugValid && targetReady(draft.notify, "TEXT", true) && targetReady(draft.forum, "FORUM");

  const create = async (): Promise<void> => {
    setSaving(true);
    setSlugError(null);
    try {
      const { blockedDiscordIds: _blocked, ...payload } = settingsPayload(draft);
      const created = await api.post<FormItem>(`/api/servers/${serverId}/forms`, payload);
      invalidate("forms");
      notify("Форма создана — добавьте вопросы");
      navigate(`/forms/${created.id}`);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Не удалось создать форму";
      if (/адрес/i.test(message)) setSlugError(message);
      else notify(message, "error");
      setSaving(false);
    }
  };

  return (
    <Modal
      open
      title="Создание формы"
      description="Заполните базовую информацию, а затем настройте вопросы формы."
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Отмена</Button>
          <Button variant="primary" disabled={!ready || saving} onClick={() => void create()}>
            {saving ? "Создаём…" : "Создать форму"}
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        <Field label="Название">
          <input
            autoFocus
            maxLength={120}
            placeholder="Заявка на вступление / Отчёт за неделю / …"
            value={draft.title}
            onChange={(e) => {
              const title = e.target.value;
              set(slugTouched ? { title } : { title, slug: slugify(title) });
            }}
          />
        </Field>

        <SlugField
          value={draft.slug}
          error={slugError ?? (draft.slug && !slugValid ? "От 3 до 50 символов: латинские буквы, цифры и дефис" : null)}
          onChange={(slug) => {
            setSlugTouched(true);
            setSlugError(null);
            set({ slug });
          }}
        />

        {directory.isError && <p className="alert alert-warn">Каналы и роли получить не удалось. Проверьте, что бот на сервере, или отправляйте через вебхук.</p>}
        <FormTargets notify={draft.notify} forum={draft.forum} channels={directory.data?.channels ?? []} roles={directory.data?.roles ?? []} onChange={set} />
      </div>
    </Modal>
  );
}
