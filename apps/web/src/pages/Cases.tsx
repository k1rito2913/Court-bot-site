import { usePageTitle } from "../api/url-state";
import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api, useCaseSections, useCases, useInvalidate, useMembers, useStatuses } from "../api/hooks";
import { STATUS_STAGES } from "../api/types";
import { MemberChip } from "../components/MemberChip";
import { PendingApprovals } from "../components/PendingApprovals";
import { useToast } from "../components/Toast";
import {
  Button,
  Cell,
  EmptyState,
  ErrorState,
  FilterBar,
  Field,
  LoadingState,
  MenuSelect,
  Modal,
  PageHeader,
  Pagination,
  Panel,
  Row,
  SegmentedControl,
  StageIcon,
  StatusDot,
  Table,
  Tag,
  formatDate,
} from "../components/ui";

const PER_PAGE_KEY = "court.cases.perPage";
const PER_PAGE_OPTIONS = [10, 20, 50, 100, 200];

function savedPerPage(): number {
  try {
    const value = Number(localStorage.getItem(PER_PAGE_KEY));
    return PER_PAGE_OPTIONS.includes(value) ? value : 20;
  } catch {
    return 20;
  }
}

export default function Cases({ serverId }: { serverId: string }) {
  usePageTitle("Обращения");
  const [filters, setFilters] = useState({
    search: "",
    statusId: "",
    memberId: "",
    author: "",
    overdue: "",
    section: "",
    page: 1,
    perPage: savedPerPage(),
  });
  const sections = useCaseSections(serverId);
  const [changingId, setChangingId] = useState<string | null>(null);
  const navigate = useNavigate();
  const [creating, setCreating] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [bulkStatusId, setBulkStatusId] = useState("");
  const [bulkOverdue, setBulkOverdue] = useState("");
  const [bulkBusy, setBulkBusy] = useState(false);

  const statuses = useStatuses(serverId);
  const members = useMembers(serverId);
  const cases = useCases(serverId, filters);
  const invalidate = useInvalidate(serverId);
  const { notify } = useToast();

  const set = (patch: Partial<typeof filters>) =>
    setFilters((prev) => ({ ...prev, ...patch, page: patch.page ?? 1 }));

  const create = async (draft: { title: string; url: string }): Promise<void> => {
    try {
      await api.post(`/api/servers/${serverId}/cases`, draft);
      invalidate("cases");
      notify("Обращение создано");
      setCreating(false);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Не удалось создать обращение", "error");
    }
  };

  const hasFilters = Boolean(
    filters.search || filters.statusId || filters.memberId || filters.author || filters.overdue,
  );

  const resetFilters = (): void =>
    setFilters((prev) => ({ search: "", statusId: "", memberId: "", author: "", overdue: "", section: prev.section, page: 1, perPage: prev.perPage }));

  const changePerPage = (perPage: number): void => {
    try {
      localStorage.setItem(PER_PAGE_KEY, String(perPage));
    } catch {
      // без хранилища просто не запоминаем
    }
    set({ perPage });
  };

  // Меню назначения статуса: группы по этапам, у каждого статуса значок этапа.
  const statusOptions = (current: string | undefined) =>
    STATUS_STAGES.flatMap((stage) =>
      (statuses.data ?? [])
        .filter((s) => s.stage === stage.value && (!s.isArchived || s.id === current))
        .map((s) => ({
          value: s.id,
          group: stage.label,
          label: (
            <span className="inline-flex items-center gap-2.5">
              <StageIcon stage={s.stage} />
              {s.name}
            </span>
          ),
        })),
    );

  const changeStatus = async (caseId: string, statusId: string): Promise<void> => {
    const target = statuses.data?.find((s) => s.id === statusId);
    setChangingId(caseId);
    try {
      await api.patch(`/api/servers/${serverId}/cases/${caseId}/status`, { statusId });
      notify(target?.requiresApproval ? "Запрос на подтверждение отправлен ПВС и ЗПВС" : "Статус изменён");
      invalidate("cases", "case", "approvals");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Не удалось сменить статус", "error");
    } finally {
      setChangingId(null);
    }
  };

  const visibleIds = cases.data?.items.map((row) => row.id) ?? [];
  const allVisibleSelected = visibleIds.length > 0 && visibleIds.every((id) => selected.includes(id));

  const toggleSelected = (id: string): void =>
    setSelected((prev) => prev.includes(id) ? prev.filter((value) => value !== id) : [...prev, id]);

  const toggleAllVisible = (): void => {
    setSelected((prev) => allVisibleSelected
      ? prev.filter((id) => !visibleIds.includes(id))
      : [...new Set([...prev, ...visibleIds])],
    );
  };

  const bulkUpdate = async (): Promise<void> => {
    if (selected.length === 0 || (!bulkStatusId && bulkOverdue === "")) return;
    setBulkBusy(true);
    try {
      await api.patch(`/api/servers/${serverId}/cases/bulk`, {
        caseIds: selected,
        ...(bulkStatusId ? { statusId: bulkStatusId } : {}),
        ...(bulkOverdue !== "" ? { isOverdue: bulkOverdue === "true" } : {}),
      });
      notify(`Изменено обращений: ${selected.length}`);
      setSelected([]); setBulkStatusId(""); setBulkOverdue("");
      invalidate("cases", "approvals");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Не удалось выполнить массовое изменение", "error");
    } finally {
      setBulkBusy(false);
    }
  };

  return (
    <>
      <PageHeader
        title="Обращения"
        actions={
          <Button variant="primary" onClick={() => setCreating(true)}>
            Новое обращение
          </Button>
        }
      />

      <PendingApprovals serverId={serverId} />

      {(sections.data ?? []).length > 0 && (
        <div className="mb-4">
          <SegmentedControl
            value={filters.section}
            options={[{ value: "", label: "Все" }, ...(sections.data ?? []).map((s) => ({ value: s.id, label: s.name }))]}
            onChange={(section) => {
              setSelected([]);
              set({ section });
            }}
          />
        </div>
      )}

      <FilterBar>
        <input
          type="search"
          placeholder="Поиск по теме или автору"
          aria-label="Поиск обращений"
          value={filters.search}
          onChange={(e) => set({ search: e.target.value })}
        />

        <select
          value={filters.statusId}
          onChange={(e) => set({ statusId: e.target.value })}
          aria-label="Фильтр по статусу"
        >
          <option value="">Любой статус</option>
          {(statuses.data ?? []).map((status) => (
            <option key={status.id} value={status.id}>
              {status.name}
            </option>
          ))}
        </select>

        <select
          value={filters.overdue}
          onChange={(e) => set({ overdue: e.target.value })}
          aria-label="Фильтр по срокам"
        >
          <option value="">Любые сроки</option>
          <option value="true">Только просроченные</option>
        </select>

        <select
          value={filters.memberId}
          onChange={(e) => set({ memberId: e.target.value })}
          aria-label="Фильтр по составу"
        >
          <option value="">Любой состав</option>
          {(members.data ?? []).map((member) => (
            <option key={member.memberId} value={member.memberId}>
              {member.displayName ?? member.username}
            </option>
          ))}
        </select>

        <input
          placeholder="Автор темы"
          aria-label="Фильтр по автору"
          value={filters.author}
          onChange={(e) => set({ author: e.target.value })}
        />

        {hasFilters && (
          <Button size="sm" variant="ghost" onClick={resetFilters}>
            Сбросить
          </Button>
        )}
      </FilterBar>

      {cases.isLoading && <LoadingState />}
      {cases.isError && <ErrorState error={cases.error} onRetry={() => void cases.refetch()} />}

      {cases.data && cases.data.items.length === 0 && (
        <Panel>
          <EmptyState
            title={hasFilters ? "Ничего не найдено" : "Обращений пока нет"}
            action={
              hasFilters ? <Button onClick={resetFilters}>Сбросить фильтры</Button> : undefined
            }
          />
        </Panel>
      )}

      {selected.length > 0 && (
        <Panel>
          <div className="flex flex-wrap items-center gap-2">
            <strong>Выбрано: {selected.length}</strong>
            <select value={bulkStatusId} onChange={(e) => setBulkStatusId(e.target.value)} aria-label="Новый статус для выбранных обращений">
              <option value="">Не менять статус</option>
              {(statuses.data ?? []).filter((status) => !status.isArchived).map((status) => <option key={status.id} value={status.id}>{status.name}{status.requiresApproval ? " · согласование" : ""}</option>)}
            </select>
            <select value={bulkOverdue} onChange={(e) => setBulkOverdue(e.target.value)} aria-label="Просрочка для выбранных обращений">
              <option value="">Не менять срок</option><option value="true">Отметить просроченными</option><option value="false">Снять просрочку</option>
            </select>
            <Button variant="primary" disabled={bulkBusy || (!bulkStatusId && bulkOverdue === "")} onClick={() => void bulkUpdate()}>{bulkBusy ? "Применяем…" : "Применить"}</Button>
            <Button variant="ghost" onClick={() => setSelected([])}>Снять выбор</Button>
          </div>
        </Panel>
      )}

      {cases.data && cases.data.items.length > 0 && (
        <Panel flush>
          <Table head={["", "Тема", "Статус", "Состав", "Активность"]}>
            <Row key="select-all">
              <Cell><input type="checkbox" checked={allVisibleSelected} onChange={toggleAllVisible} aria-label="Выбрать все обращения на странице" /></Cell>
              <Cell muted>Выбрать все на странице</Cell><Cell /><Cell /><Cell />
            </Row>
            {cases.data.items.map((row) => (
              <Row
                key={row.id}
                onClick={(e) =>
                  e.ctrlKey || e.metaKey
                    ? window.open(`/cases/${row.id}`, "_blank")
                    : navigate(`/cases/${row.id}`)
                }
              >
                <Cell>
                  <input type="checkbox" checked={selected.includes(row.id)} onChange={() => toggleSelected(row.id)} aria-label={`Выбрать «${row.title}»`} />
                </Cell>
                <Cell>
                  <Link
                    to={`/cases/${row.id}`}
                    className="text-ink underline-offset-2 hover:underline"
                  >
                    {row.title}
                  </Link>
                  {row.isOverdue && (
                    <span className="ml-2 align-middle">
                      <Tag tone="danger">просрочено</Tag>
                    </span>
                  )}
                </Cell>
                <Cell nowrap>
                  <MenuSelect
                    value={row.status?.id ?? ""}
                    options={statusOptions(row.status?.id)}
                    onChange={(statusId) => void changeStatus(row.id, statusId)}
                    label={`Статус «${row.title}»`}
                    disabled={changingId === row.id}
                  >
                    {row.status ? (
                      <StatusDot name={row.status.name} stage={row.status.stage} />
                    ) : (
                      <span className="text-muted">не задан</span>
                    )}
                  </MenuSelect>
                </Cell>
                <Cell muted>
                  {row.assignees.length > 0 ? (
                    <span className="flex flex-wrap gap-x-3 gap-y-1">
                      {row.assignees.map((a) => (
                        <MemberChip key={a.memberId} serverId={serverId} memberId={a.memberId} name={a.displayName ?? a.discordUserId} />
                      ))}
                    </span>
                  ) : (
                    "не назначен"
                  )}
                </Cell>
                <Cell muted nowrap>
                  {formatDate(row.lastActivityAt)}
                </Cell>
              </Row>
            ))}
          </Table>
        </Panel>
      )}

      {cases.data && cases.data.items.length > 0 && (
        <Pagination
          page={cases.data.page}
          pages={Math.max(1, Math.ceil(cases.data.total / cases.data.perPage))}
          perPage={filters.perPage}
          perPageOptions={PER_PAGE_OPTIONS}
          onPage={(page) => setFilters((p) => ({ ...p, page }))}
          onPerPage={changePerPage}
        />
      )}

      <CreateCaseDialog key={String(creating)} open={creating} onClose={() => setCreating(false)} onCreate={create} />
    </>
  );
}

// Новое обращение.
export function CreateCaseDialog({
  open,
  onClose,
  onCreate,
}: {
  open: boolean;
  onClose: () => void;
  onCreate: (draft: { title: string; url: string }) => void | Promise<void>;
}) {
  const [draft, setDraft] = useState({ title: "", url: "" });

  return (
    <Modal
      open={open}
      title="Новое обращение"
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Отмена</Button>
          <Button
            variant="primary"
            disabled={!draft.title.trim() || !draft.url.trim()}
            onClick={() => void onCreate({ title: draft.title.trim(), url: draft.url.trim() })}
          >
            Создать обращение
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Название темы">
          <input
            placeholder="Как тема называется на форуме"
            value={draft.title}
            onChange={(e) => setDraft({ ...draft, title: e.target.value })}
          />
        </Field>
        <Field label="Ссылка на тему">
          <input
            placeholder="https://forum.example.com/threads/..."
            value={draft.url}
            onChange={(e) => setDraft({ ...draft, url: e.target.value })}
          />
        </Field>
      </div>
    </Modal>
  );
}
