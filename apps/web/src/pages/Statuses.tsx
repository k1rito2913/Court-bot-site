import { usePageTitle } from "../api/url-state";
import { useState, type KeyboardEvent } from "react";
import { api, useInvalidate, useStatuses } from "../api/hooks";
import { STATUS_STAGES, type StatusItem, type StatusStage } from "../api/types";
import { SortHandle, useSortable, type SortGroup } from "../components/Sortable";
import { useToast } from "../components/Toast";
import { ConfirmDialog, ErrorState, LoadingState, PageHeader, Panel } from "../components/ui";

type Placement = { id: string; stage: StatusStage };

// Статусы по этапам. Свойства статуса выставляются сами: верхний — для новых обращений,
// завершённые закрывают сроки и требуют подтверждения ПВС или ЗПВС.
export default function Statuses({ serverId, embedded = false }: { serverId: string; embedded?: boolean }) {
  usePageTitle(embedded ? "Настройки" : "Статусы");
  const statuses = useStatuses(serverId);
  const invalidate = useInvalidate(serverId);
  const { notify } = useToast();

  const [pending, setPending] = useState<Placement[] | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [creating, setCreating] = useState<StatusStage | null>(null);
  const [deleting, setDeleting] = useState<StatusItem | null>(null);

  const run = async (action: () => Promise<unknown>, success?: string): Promise<boolean> => {
    try {
      await action();
      invalidate("statuses", "cases", "case");
      if (success) notify(success);
      return true;
    } catch (err) {
      notify(err instanceof Error ? err.message : "Не удалось сохранить", "error");
      return false;
    }
  };

  const fetched = (statuses.data ?? []).filter((s) => s.name.trim().toLowerCase() !== "закрыто");
  const byId = new Map(fetched.map((s) => [s.id, s]));
  const placements: Placement[] = pending ?? fetched.map((s) => ({ id: s.id, stage: s.stage }));

  // Новый порядок сразу виден на экране, а на сервер уходит следом.
  const saveOrder = async (groups: SortGroup[]): Promise<void> => {
    const items: Placement[] = groups.flatMap((group) => group.items.map((id) => ({ id, stage: group.id as StatusStage })));
    setPending(items);
    const ok = await run(() => api.post(`/api/servers/${serverId}/statuses/reorder`, { items }));
    if (ok) await statuses.refetch();
    setPending(null);
  };

  const sort = useSortable({
    groups: STATUS_STAGES.map((stage) => ({ id: stage.value, items: placements.filter((p) => p.stage === stage.value).map((p) => p.id) })),
    onReorder: (groups) => void saveOrder(groups),
  });

  if (statuses.isLoading) return <LoadingState />;
  if (statuses.isError) return <ErrorState error={statuses.error} onRetry={() => void statuses.refetch()} />;

  const inStage = (stage: StatusStage) =>
    (sort.groups.find((group) => group.id === stage)?.items ?? []).map((id) => byId.get(id)).filter((s): s is StatusItem => Boolean(s));

  const rename = async (status: StatusItem, value: string): Promise<void> => {
    setRenaming(null);
    const name = value.trim();
    if (!name || name === status.name) return;
    await run(() => api.patch(`/api/servers/${serverId}/statuses/${status.id}`, { name }), "Статус переименован");
  };

  const create = async (stage: StatusStage, value: string): Promise<void> => {
    const name = value.trim();
    if (!name) return setCreating(null);
    const ok = await run(() => api.post(`/api/servers/${serverId}/statuses`, { name, stage }), "Статус добавлен");
    if (ok) setCreating(null);
  };

  const onEnter = (save: (value: string) => void, cancel: () => void) => (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") save(event.currentTarget.value);
    if (event.key === "Escape") cancel();
  };

  const content = (
    <div className="flex flex-col gap-5">
      {STATUS_STAGES.map((stage) => {
        const items = inStage(stage.value);
        return (
          <section key={stage.value} {...sort.groupProps(stage.value)} className="max-w-[34rem]">
            <h3 className="mb-2 text-[.8125rem] font-normal text-muted">{stage.label}</h3>

            <ul className="flex flex-col gap-1.5">
              {items.map((status) => {
                return (
                  <li key={status.id} {...sort.itemProps(status.id)} className="person-row max-w-none">
                    <SortHandle {...sort.handleProps(status.id)} />

                    {renaming === status.id ? (
                      <input
                        autoFocus
                        defaultValue={status.name}
                        maxLength={60}
                        aria-label="Название статуса"
                        className="min-w-0 flex-1"
                        onBlur={(e) => void rename(status, e.target.value)}
                        onKeyDown={onEnter((value) => void rename(status, value), () => setRenaming(null))}
                      />
                    ) : (
                      <span
                        className="min-w-0 flex-1 cursor-text truncate font-semibold text-ink"
                        title="Двойной клик — переименовать"
                        onDoubleClick={() => setRenaming(status.id)}
                      >
                        {status.name}
                      </span>
                    )}

                    <button
                      type="button"
                      className="btn-icon size-7 rounded-lg hover:bg-elevated"
                      title="Удалить статус"
                      aria-label={`Удалить статус «${status.name}»`}
                      onClick={() => setDeleting(status)}
                    >
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden>
                        <path d="M18 6 6 18M6 6l12 12" />
                      </svg>
                    </button>
                  </li>
                );
              })}

              {creating === stage.value && (
                <li className="person-row max-w-none">
                  <input
                    autoFocus
                    maxLength={60}
                    placeholder="Название статуса"
                    aria-label="Название нового статуса"
                    className="min-w-0 flex-1"
                    onBlur={(e) => void create(stage.value, e.target.value)}
                    onKeyDown={onEnter((value) => void create(stage.value, value), () => setCreating(null))}
                  />
                </li>
              )}
            </ul>

            <div className="mt-1.5 flex justify-end">
              <button type="button" className="link-muted inline-flex items-center gap-1.5 text-[.8125rem]" onClick={() => setCreating(stage.value)}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
                  <circle cx="12" cy="12" r="9" />
                  <path d="M12 8v8M8 12h8" />
                </svg>
                Добавить статус
              </button>
            </div>
          </section>
        );
      })}
    </div>
  );

  return (
    <>
      {!embedded && <PageHeader title="Статусы обращений" />}

      <Panel
        title="Статусы обращений"
      >
        {content}
      </Panel>

      <ConfirmDialog
        open={deleting !== null}
        title={`Удалить статус «${deleting?.name ?? ""}»?`}
        onCancel={() => setDeleting(null)}
        onConfirm={async () => {
          const target = deleting;
          setDeleting(null);
          if (target) await run(() => api.del(`/api/servers/${serverId}/statuses/${target.id}`), "Статус удалён");
        }}
      />
    </>
  );
}
