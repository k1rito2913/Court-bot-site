import { usePageTitle } from "../api/url-state";
import { useState } from "react";
import { useNavigate, useParams, Link } from "react-router-dom";
import { api, useCase, useInvalidate, useMe, useMembers } from "../api/hooks";
import { HEARING_PLACES, ROLE_LABELS, roleLabel, type AssignmentRole, type CaseAssignee } from "../api/types";
import { MemberChip } from "../components/MemberChip";
import { useToast } from "../components/Toast";
import {
  Button,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  Field,
  LoadingState,
  Modal,
  PageHeader,
  Panel,
  StatusDot,
  Tag,
  formatDate,
  formatDuration,
  formatRemaining,
} from "../components/ui";

type Dialog =
  | { kind: "add" }
  | { kind: "replace"; assignee: CaseAssignee }
  | { kind: "edit" }
  | { kind: "pause" }
  | { kind: "delete" }
  | null;

const PRESET_PAUSES = [
  { minutes: 24 * 60, label: "24 часа" },
  { minutes: 72 * 60, label: "72 часа" },
  { minutes: 7 * 24 * 60, label: "неделя" },
];

const CUSTOM_UNITS = [
  { value: 60, label: "часов" },
  { value: 1440, label: "дней" },
  { value: 10080, label: "недель" },
];

// Карточка обращения.
export default function CaseDetail({ serverId }: { serverId: string }) {
  const { caseId } = useParams<{ caseId: string }>();
  const navigate = useNavigate();

  const query = useCase(serverId, caseId);
  usePageTitle("Обращения");
  const members = useMembers(serverId);
  const invalidate = useInvalidate(serverId);
  const { notify } = useToast();

  const me = useMe();
  const [dialog, setDialog] = useState<Dialog>(null);

  if (query.isLoading) return <LoadingState />;
  if (query.isError) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  if (!query.data) return null;

  const data = query.data;

  const run = async (action: () => Promise<unknown>, success: string): Promise<boolean> => {
    try {
      await action();
      invalidate("case", "cases", "approvals", "stats");
      notify(success);
      return true;
    } catch (err) {
      notify(err instanceof Error ? err.message : "Не удалось выполнить действие", "error");
      return false;
    }
  };

  const canDecide = Boolean(
    me.data?.servers.find((s) => s.id === serverId)?.scopes.includes("approvals.decide"),
  );

  const mutedUntil = data.remindersMutedUntil ? new Date(data.remindersMutedUntil) : null;
  const isPaused = mutedUntil !== null && mutedUntil > new Date();

  const path = `/api/servers/${serverId}/cases/${data.id}`;

  const closeDialog = (): void => setDialog(null);

  const submitAssignment = async (pick: AssignmentPick): Promise<void> => {
    if (!dialog || (dialog.kind !== "add" && dialog.kind !== "replace")) return;

    const selected = data.assignees.find((a) => a.memberId === pick.memberId);
    const ok = await run(
      () =>
        dialog.kind === "replace"
          ? api.put(`${path}/assignments`, {
              memberId: pick.memberId,
              role: dialog.assignee.role,
              replacesMemberId: dialog.assignee.memberId,
              expectedMemberRole: selected?.role ?? null,
            })
          : api.post(`${path}/assignments`, pick),
      dialog.kind === "add" ? "Сотрудник назначен" : selected ? "Участники обменялись ролями" : "Сотрудник заменён",
    );

    if (ok) closeDialog();
  };

  const pause = async (minutes: number): Promise<void> => {
    const ok = await run(
      () => api.post(`${path}/mute-reminders`, { minutes }),
      `Напоминания отложены на ${formatDuration(minutes)}`,
    );
    if (ok) setDialog(null);
  };

  const available = (members.data ?? []).filter(
    (m) => !data.assignees.some((a) => a.memberId === m.memberId),
  );

  return (
    <>
      <PageHeader
        title={data.title}
        description={data.section ? `${data.section}` : undefined}
        actions={
          <>
            <a
              href={data.url}
              target="_blank"
              rel="noreferrer"
              className="btn btn-secondary"
            >
              Открыть тему
            </a>
            <Button onClick={() => setDialog({ kind: "edit" })}>Изменить</Button>
            <Link
              to={`/audit?view=objects&case=${data.id}`}
              className="btn btn-ghost"
            >
              Восстановление в Discord
            </Link>
            <Button variant="danger" onClick={() => setDialog({ kind: "delete" })}>
              Удалить
            </Button>
          </>
        }
      />

      <div className="space-y-5">
        {data.isOverdue && (
          <p className="alert alert-danger">
            Срок ответа по обращению просрочен.
          </p>
        )}

        <div className="grid gap-5 lg:grid-cols-2">
          <Panel title="Статус">
            <p>
              {data.status ? (
                <StatusDot name={data.status.name} stage={data.status.stage} />
              ) : (
                <span className="text-muted">Не задан</span>
              )}
            </p>
            <p className="mt-1 text-sm text-muted">Статус меняется в списке обращений.</p>

            <dl className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 border-t border-rule pt-4">
              <Detail label="Статус изменён" value={formatDate(data.statusChangedAt)} />
              <Detail label="Последняя активность" value={formatDate(data.lastActivityAt)} />
            </dl>
          </Panel>

          <Panel title="Заседание">
            <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Detail label="Назначено на" value={formatDate(data.hearingAt)} />
              <Detail
                label="Место"
                value={HEARING_PLACES.find((place) => place.value === data.hearingPlace)?.label ?? "—"}
              />
              <Detail label="Режим" value={data.hearingAt ? (data.hearingIsOpen ? "Открытое" : "Закрытое") : "—"} />
            </dl>
          </Panel>

          <Panel title="Обращение">
            <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Detail label="Автор темы" value={data.authorExternalName ?? "—"} />
              <Detail label="Поступило" value={formatDate(data.discoveredAt)} />
            </dl>

            <div className="mt-4 border-t border-rule pt-4">
              {isPaused ? (
                <>
                  <div className="flex flex-wrap items-center gap-2">
                    <Tag tone="warn">напоминания отложены</Tag>
                    <span className="text-muted">осталось {formatRemaining(data.remindersMutedUntil!)}</span>
                  </div>
                  <p className="mt-2 text-muted">
                    До {formatDate(data.remindersMutedUntil)}
                    {data.remindersMuteMinutes
                      ? `, отложено на ${formatDuration(data.remindersMuteMinutes)}`
                      : ""}
                    {data.remindersMutedBy ? `. Отложил ${data.remindersMutedBy}` : ""}
                    {data.remindersMutedAt ? ` ${formatDate(data.remindersMutedAt)}` : ""}.
                  </p>
                  {canDecide && (
                    <div className="mt-3">
                      <Button
                        onClick={() =>
                          void run(
                            () => api.del(`${path}/mute-reminders`),
                            "Напоминания возобновлены",
                          )
                        }
                      >
                        Возобновить напоминания
                      </Button>
                    </div>
                  )}
                </>
              ) : (
                <>
                  <p className="text-muted">
                    Отложить напоминание на:
                  </p>
                  {canDecide && (
                    <div className="mt-3 flex flex-wrap gap-2">
                      {PRESET_PAUSES.map((preset) => (
                        <Button key={preset.minutes} onClick={() => void pause(preset.minutes)}>
                          {preset.label}
                        </Button>
                      ))}
                      <Button variant="ghost" onClick={() => setDialog({ kind: "pause" })}>
                        Другой срок
                      </Button>
                    </div>
                  )}
                </>
              )}
            </div>
          </Panel>
        </div>

        <Panel
          title="Состав"
          action={
            <Button
              variant="primary"
              size="sm"
              onClick={() => setDialog({ kind: "add" })}
            >
              Назначить
            </Button>
          }
        >
          {data.assignees.length === 0 ? (
            <EmptyState title="На обращение никто не назначен" />
          ) : (
            <ul>
              {data.assignees.map((assignee) => (
                <li key={assignee.memberId} className="person-line-actions">
                  <span className="min-w-0">
                    <MemberChip serverId={serverId} memberId={assignee.memberId} name={assignee.displayName ?? assignee.discordUserId} />
                    <span className="person-line-role block">{roleLabel(assignee.role)}</span>
                  </span>
                  <span className="flex flex-none items-center gap-2">
                    <Button
                      size="sm"
                      onClick={() => setDialog({ kind: "replace", assignee })}
                    >
                      Заменить
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() =>
                        void run(
                          () => api.del(`${path}/assignments/${assignee.memberId}`),
                          "Сотрудник снят",
                        )
                      }
                    >
                      Снять
                    </Button>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      <AssignDialog
        key={dialog?.kind === "replace" ? `replace-${dialog.assignee.memberId}` : dialog?.kind ?? "closed"}
        open={dialog?.kind === "add" || dialog?.kind === "replace"}
        replacing={dialog?.kind === "replace" ? dialog.assignee : null}
        members={available}
        assignees={data.assignees}
        loading={members.isLoading}
        defaultRole={data.assignees.some((a) => a.role === "PRESIDING") ? "PANEL_JUDGE" : "PRESIDING"}
        onClose={closeDialog}
        onSubmit={submitAssignment}
      />

      <PauseRemindersDialog open={dialog?.kind === "pause"} onClose={() => setDialog(null)} onSubmit={pause} />

      <EditDialog
        open={dialog?.kind === "edit"}
        initial={data}
        onClose={closeDialog}
        onSave={async (patch) => {
          const ok = await run(() => api.patch(path, patch), "Обращение изменено");
          if (ok) closeDialog();
        }}
      />

      <ConfirmDialog
        open={dialog?.kind === "delete"}
        title="Удалить обращение?"
        onCancel={closeDialog}
        onConfirm={async () => {
          const ok = await run(() => api.del(path), "Обращение удалено");
          if (ok) navigate("/cases", { replace: true });
        }}
      />
    </>
  );
}

export function EditDialog({
  open,
  initial,
  onClose,
  onSave,
}: {
  open: boolean;
  initial: { title: string; url: string };
  onClose: () => void;
  onSave: (patch: { title: string; url: string }) => Promise<void>;
}) {
  const [form, setForm] = useState({ title: initial.title, url: initial.url });

  return (
    <Modal
      open={open}
      title="Изменить обращение"
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Отмена</Button>
          <Button
            variant="primary"
            disabled={!form.title.trim() || !form.url.trim()}
            onClick={() => void onSave({ title: form.title.trim(), url: form.url.trim() })}
          >
            Сохранить
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Название темы">
          <input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
        </Field>
        <Field label="Ссылка на тему">
          <input value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })} />
        </Field>
      </div>
    </Modal>
  );
}

export const Detail = ({ label, value }: { label: string; value: string }) => (
  <div className="min-w-0">
    <dt className="meta-label">{label}</dt>
    <dd className="meta-value">{value}</dd>
  </div>
);

export type AssignmentPick = { memberId: string; role: AssignmentRole };

// Назначение на обращение.
export function AssignDialog({
  open,
  replacing,
  assignees,
  members,
  loading = false,
  defaultRole,
  onClose,
  onSubmit,
}: {
  open: boolean;
  replacing: CaseAssignee | null;
  assignees: CaseAssignee[];
  members: { memberId: string; displayName: string | null; username: string; forumUsername: string | null }[];
  loading?: boolean;
  defaultRole: AssignmentRole;
  onClose: () => void;
  onSubmit: (pick: AssignmentPick) => void | Promise<void>;
}) {
  const [pick, setPick] = useState<AssignmentPick>({ memberId: "", role: replacing?.role ?? defaultRole });
  const assignedMembers = replacing ? assignees.filter((a) => a.memberId !== replacing.memberId) : [];
  const selected = assignedMembers.find((a) => a.memberId === pick.memberId);
  const selectedHasSameRole = Boolean(selected && selected.role === replacing?.role);
  const validPick = selected ? !selectedHasSameRole : members.some((m) => m.memberId === pick.memberId);

  return (
    <Modal
      open={open}
      title={replacing ? `Заменить ${replacing.displayName ?? replacing.discordUserId}` : "Назначить на обращение"}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Отмена</Button>
          <Button variant="primary" disabled={!validPick} onClick={() => void onSubmit(pick)}>
            {selected ? "Обменять роли" : replacing ? "Заменить" : "Назначить"}
          </Button>
        </>
      }
    >
      {loading ? (
        <LoadingState />
      ) : members.length === 0 && !assignedMembers.length ? (
        <p className="text-muted">
          {replacing ? "В составе нет других сотрудников для замены." : "Все сотрудники состава уже назначены. Добавьте новых в разделе «Состав»."}
        </p>
      ) : (
        <div className="space-y-4">
          <Field label="Сотрудник">
            <select
              value={pick.memberId}
              onChange={(e) => setPick({ ...pick, memberId: e.target.value })}
            >
              <option value="">Не выбран</option>
              {members.map((m) => (
                <option key={m.memberId} value={m.memberId}>
                  {m.displayName ?? m.username}
                  {m.forumUsername ? "" : " — без ника на форуме"}
                </option>
              ))}
              {assignedMembers.length > 0 && (
                <optgroup label="Уже назначены на обращение">
                  {assignedMembers.map((m) => (
                    <option key={m.memberId} value={m.memberId}>
                      {m.displayName ?? m.discordUserId} — {roleLabel(m.role)}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
          </Field>

          {replacing && selected && (
            <p className="text-sm text-muted">
              {selectedHasSameRole
                ? "У обоих участников одна и та же роль."
                : `Участники обменяются ролями: ${roleLabel(replacing.role)} и ${roleLabel(selected.role)}.`}
            </p>
          )}

          {!replacing && (
            <Field label="Роль в обращении">
              <select
                value={pick.role}
                onChange={(e) => setPick({ ...pick, role: e.target.value as AssignmentRole })}
              >
                {Object.entries(ROLE_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </Field>
          )}
        </div>
      )}
    </Modal>
  );
}

// Пауза напоминаний.
export function PauseRemindersDialog({
  open,
  onClose,
  onSubmit,
}: {
  open: boolean;
  onClose: () => void;
  onSubmit: (minutes: number) => void | Promise<void>;
}) {
  const [custom, setCustom] = useState({ amount: 12, unit: 60 });

  return (
    <Modal
      open={open}
      title="Отложить напоминания"
      description="Бот перестанет напоминать ПВС и ЗПВС об этом обращении на указанный срок."
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Отмена</Button>
          <Button
            variant="primary"
            disabled={custom.amount < 1}
            onClick={() => void onSubmit(custom.amount * custom.unit)}
          >
            Отложить
          </Button>
        </>
      }
    >
      <Field
        label="На сколько"
        hint={custom.amount >= 1 ? `Напоминания вернутся через ${formatDuration(custom.amount * custom.unit)}` : undefined}
      >
        <div className="flex gap-2">
          <input
            type="number"
            min={1}
            className="w-28"
            value={custom.amount}
            aria-label="Количество"
            onChange={(e) => setCustom({ ...custom, amount: Number(e.target.value) })}
          />
          <select
            className="w-40"
            value={custom.unit}
            aria-label="Единица времени"
            onChange={(e) => setCustom({ ...custom, unit: Number(e.target.value) })}
          >
            {CUSTOM_UNITS.map((unit) => (
              <option key={unit.value} value={unit.value}>
                {unit.label}
              </option>
            ))}
          </select>
        </div>
      </Field>
    </Modal>
  );
}
