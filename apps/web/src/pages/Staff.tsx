import { usePageTitle, useUrlParam } from "../api/url-state";
import { useRef, useState, type ReactNode } from "react";
import { UserChip } from "@court/ui/user-chip";
import { api, useInvalidate, useMembers, usePositions, useRemovedMembers } from "../api/hooks";
import type { PositionItem, StaffMember } from "../api/types";
import { MemberLookup, type LookupResult } from "../components/DiscordPicker";
import { SortHandle, useSortable, type SortGroup, type SortMove } from "../components/Sortable";
import { useToast } from "../components/Toast";
import {
  Button,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  Field,
  LoadingState,
  MenuSelect,
  Modal,
  PageHeader,
  Panel,
  SegmentedControl,
  Tag,
} from "../components/ui";
import { MOSCOW_TZ } from "../moscow";

// Группа сотрудников без должности: из неё можно только забрать.
const NO_POSITION = "no-position";
// Сотрудник в списке: один человек может числиться в нескольких должностях.
const memberKey = (groupId: string, memberId: string): string => `${groupId}|${memberId}`;
const memberIdOf = (key: string): string => key.slice(key.indexOf("|") + 1);

type Dialog =
  | { kind: "position"; id: string | null; name: string }
  | { kind: "add"; positionId: string }
  | { kind: "design"; memberId: string }
  | null;

const SIGNATURE_TYPES = ["image/png", "image/jpeg", "image/webp"];
const SIGNATURE_MAX_BYTES = 2 * 1024 * 1024;

const fileToBase64 = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ""));
    reader.onerror = () => reject(new Error("Не удалось прочитать файл"));
    reader.readAsDataURL(file);
  });

export type MemberStatus = "ACTIVE" | "SUSPENDED" | "DISMISSED";

const MEMBER_STATUSES: { value: MemberStatus; label: string; }[] = [
  { value: "ACTIVE", label: "Активен" },
  { value: "SUSPENDED", label: "Отстранён" },
  { value: "DISMISSED", label: "Уволен" },
];

const cell = "staff-cell";

const formatMemberDate = (iso: string, withTime: boolean): string =>
  new Date(iso).toLocaleString("ru-RU", {
    dateStyle: "short",
    timeStyle: withTime ? "short" : undefined,
    hourCycle: "h23",
    timeZone: MOSCOW_TZ,
  });

function MemberDate({ date, status }: { date?: string | null; status: MemberStatus }) {
  const isActive = status === "ACTIVE";
  if (!date && isActive) return null;
  const title = isActive
    ? "Дата добавления в состав"
    : status === "DISMISSED"
      ? "Дата увольнения"
      : "Дата отстранения";
  return (
    <span className="shrink-0 whitespace-nowrap text-[0.75rem] text-muted" title={title}>
      {date ? `с ${formatMemberDate(date, !isActive)}` : "Дата не указана"}
    </span>
  );
}

export function DiscordLink({ member }: { member: { discordUserId: string; username: string; avatarUrl?: string | null; isLocalOnly?: boolean } }) {
  if (member.isLocalOnly) return <span className="discord-link-none">нет в Discord</span>;
  return <UserChip user={{ discordUserId: member.discordUserId, username: member.username, avatarUrl: member.avatarUrl }} />;
}

// Поле-текст в таблице.
export function InlineInput({
  value,
  placeholder,
  label,
  title,
  maxLength,
  strong,
  wideWidth = 150,
  onCommit,
}: {
  value: string;
  placeholder?: string;
  label: string;
  title?: string;
  maxLength?: number;
  strong?: boolean;
  wideWidth?: number;
  onCommit: (value: string) => void;
}) {
  const [draft, setDraft] = useState(value);
  const [focused, setFocused] = useState(false);
  const cancelled = useRef(false);

  const [draftFor, setDraftFor] = useState(value);
  if (draftFor !== value) {
    setDraftFor(value);
    setDraft(value);
  }

  const wide = focused || draft.trim() === "";

  return (
    <div
      className={`cell-input-box ${strong ? "cell-input-box-strong" : ""}`}
      style={{ minWidth: wide ? wideWidth : 40 }}
      title={title}
    >
      <span aria-hidden className="cell-input-sizer">
        {draft || placeholder || " "}
      </span>
      <input
        className="cell-input"
        aria-label={label}
        value={draft}
        maxLength={maxLength}
        placeholder={placeholder}
        autoComplete="off"
        onChange={(e) => setDraft(e.target.value)}
        onFocus={() => setFocused(true)}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
          if (e.key === "Escape") {
            cancelled.current = true;
            setDraft(value);
            e.currentTarget.blur();
          }
        }}
        onBlur={() => {
          setFocused(false);
          if (cancelled.current) {
            cancelled.current = false;
            return;
          }
          onCommit(draft.trim());
        }}
      />
    </div>
  );
}

// Меню статуса через портал.
export function StatusMenu({ value, onChange }: { value: MemberStatus; onChange: (status: MemberStatus) => void }) {
  return (
    <MenuSelect value={value} options={MEMBER_STATUSES} onChange={onChange} label="Статус" className="cell-button text-ink text-muted">
      {MEMBER_STATUSES.find((s) => s.value === value)!.label}
    </MenuSelect>
  );
}

export type Column = { label?: string; width: string };

export function StaffTable({ columns, children }: { columns: Column[]; children: ReactNode }) {
  return (
    <div className="staff-table-scroll">
      <table className="staff-table">
        <colgroup>
          {columns.map((column, i) => (
            <col key={i} style={{ width: column.width }} />
          ))}
        </colgroup>
        <thead>
          <tr className="data-table-head">
            {columns.map((column, i) => (
              <th key={i} scope="col" className="staff-table-th">
                {column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="staff-table-body">{children}</tbody>
      </table>
    </div>
  );
}

export const ACTIVE_COLUMNS: Column[] = [
  { width: "44px" },
  { label: "Профиль", width: "22%" },
  { label: "Discord", width: "12%" },
  { label: "Паспорт", width: "15%" },
  { label: "Ник на форуме", width: "27%" },
  { label: "Подпись и статус", width: "132px" },
  { label: "Статус", width: "8%" },
];

const REMOVED_COLUMNS: Column[] = [
  { label: "Профиль", width: "38%" },
  { label: "Discord", width: "16%" },
  { label: "Прежняя должность", width: "30%" },
  { width: "112px" },
  { label: "Статус", width: "16%" },
];

type MemberFields = Partial<Pick<StaffMember, "displayName" | "passportNumber" | "forumUsername">>;

type Layout = { positionIds: string[]; members: Record<string, string[]> };

function arrangeLayout(source: PositionItem[], extra: StaffMember[], layout: Layout | null): PositionItem[] {
  if (!layout) return source;

  const pool = new Map<string, StaffMember>();
  for (const member of extra) pool.set(member.memberId, member);
  for (const position of source) for (const member of position.members) pool.set(member.memberId, member);

  const pick = (ids: string[]) =>
    ids.flatMap((id) => {
      const found = pool.get(id);
      return found ? [found] : [];
    });

  const rank = new Map(layout.positionIds.map((id, i) => [id, i]));
  const last = Number.MAX_SAFE_INTEGER;

  return [...source]
    .sort((a, b) => (rank.get(a.id) ?? last) - (rank.get(b.id) ?? last))
    .map((position) => {
      const ids = layout.members[position.id];
      return ids ? { ...position, members: pick(ids) } : position;
    });
}

export default function Staff({ serverId }: { serverId: string }) {
  const invalidate = useInvalidate(serverId);
  const { notify } = useToast();

  const [dialog, setDialog] = useState<Dialog>(null);
  const [deletingPosition, setDeletingPosition] = useState<{ id: string; name: string } | null>(null);
  const [deletingMember, setDeletingMember] = useState<{ id: string; name: string } | null>(null);
  const [tab, setTab] = useUrlParam("tab", ["active", "suspended", "dismissed"] as const, "active");
  usePageTitle("Состав");
  const [search] = useState("");
  const query = search.trim().toLowerCase();
  // Поиск только скрывает строки: порядок и перетаскивание считаются по полному списку.
  const matchesSearch = (member: { displayName?: string | null; username: string; passportNumber?: string | null; forumUsername?: string | null; discordUserId: string }) =>
    !query ||
    [member.displayName, member.username, member.passportNumber, member.forumUsername, member.discordUserId].some((value) =>
      (value ?? "").toLowerCase().includes(query),
    );

  // Пока элемент в руках, данные с сервера не обновляем: порядок не должен меняться под курсором.
  const [dragging, setDragging] = useState(false);
  const base =`/api/servers/${serverId}`;

  const [pendingFields, setPendingFields] = useState<Record<string, MemberFields>>({});
  const [pendingLayout, setPendingLayout] = useState<Layout | null>(null);
  const [pendingStatus, setPendingStatus] = useState<Record<string, MemberStatus>>({});
  const layoutVersion = useRef(0);
  const [designBusy, setDesignBusy] = useState<"" | "signature" | "honorable">("");

  const live = !dragging && dialog === null && deletingMember === null;

  const positions = usePositions(serverId, live);
  const members = useMembers(serverId, live);
  const removedMembers = useRemovedMembers(serverId, live);

  const refresh =async (): Promise<void> => {
    invalidate("positions", "members", "removed-members", "discord-lookup", "case", "cases");
    await Promise.allSettled([positions.refetch(), members.refetch(), removedMembers.refetch()]);
  };

  const run = async (action: () => Promise<unknown>, success: string): Promise<boolean> => {
    try {
      await action();
    } catch (err) {
      notify(err instanceof Error ? err.message : "Не удалось выполнить действие", "error");
      return false;
    }
    notify(success);
    await refresh();
    return true;
  };

  const saveMember = async (memberId: string, fields: MemberFields, success: string): Promise<void> => {
    setPendingFields((all) => ({ ...all, [memberId]: { ...all[memberId], ...fields } }));
    await run(() => api.patch(`${base}/members/${memberId}`, fields), success);

    setPendingFields((all) => {
      const mine: MemberFields = { ...all[memberId] };
      for (const key of Object.keys(fields) as (keyof MemberFields)[]) {
        if (mine[key] === fields[key]) delete mine[key];
      }
      const next = { ...all };
      if (Object.keys(mine).length > 0) next[memberId] = mine;
      else delete next[memberId];
      return next;
    });
  };

  // Оптимистичный порядок.
  const reorderOptimistic = async (
    layout: Layout,
    action: () => Promise<unknown>,
    success: string,
  ): Promise<void> => {
    const version = ++layoutVersion.current;
    setPendingLayout(layout);
    await run(action, success);
    if (layoutVersion.current === version) setPendingLayout(null);
  };

  const uploadSignature = async (member: StaffMember, file: File | undefined): Promise<void> => {
    if (!file || designBusy) return;
    if (!SIGNATURE_TYPES.includes(file.type)) return notify("Загрузите PNG, JPEG или WebP", "error");
    if (file.size > SIGNATURE_MAX_BYTES) return notify("Размер файла не должен превышать 2 МБ", "error");

    setDesignBusy("signature");
    try {
      await run(
        async () => api.post(`${base}/members/${member.memberId}/signature`, { data: await fileToBase64(file) }),
        `${member.displayName ?? member.username}: подпись загружена`,
      );
    } finally {
      setDesignBusy("");
    }
  };

  const removeSignature = async (member: StaffMember): Promise<void> => {
    if (designBusy) return;
    setDesignBusy("signature");
    try {
      await run(
        () => api.del(`${base}/members/${member.memberId}/signature`),
        `${member.displayName ?? member.username}: подпись убрана`,
      );
    } finally {
      setDesignBusy("");
    }
  };

  const setHonorable = async (member: StaffMember, honorable: boolean): Promise<void> => {
    if (designBusy) return;
    const name = member.displayName ?? member.username;
    setDesignBusy("honorable");
    try {
      await run(
        () => api.put(`${base}/members/${member.memberId}/honorable`, { honorable }),
        honorable ? `${name}: присвоен статус Достопочтенного` : `${name}: статус Достопочтенного снят`,
      );
    } finally {
      setDesignBusy("");
    }
  };

  const withPending =(member: StaffMember): StaffMember => {
    const fields = pendingFields[member.memberId];
    return fields ? { ...member, ...fields } : member;
  };

  const stillActive = (member: StaffMember): boolean =>
    (pendingStatus[member.memberId] ?? "ACTIVE") === "ACTIVE";

  const list = arrangeLayout(positions.data ?? [], members.data ?? [], pendingLayout).map((position) => ({
    ...position,
    members: position.members.filter(stillActive).map(withPending),
  }));

  const applyMembers = (positionId: string, orderedIds: string[]) =>
    api.post(`${base}/positions/${positionId}/members/reorder`, { orderedIds });

  const saveMembers = async (groups: SortGroup[], move: SortMove): Promise<void> => {
    const idsIn = (groupId: string): string[] => [...new Set((groups.find((group) => group.id === groupId)?.items ?? []).map(memberIdOf))];
    const ordered = idsIn(move.to);
    const fromPosition = move.from !== move.to && move.from !== NO_POSITION ? move.from : null;
    const withoutMoved = fromPosition ? idsIn(fromPosition) : null;

    const layout: Layout = {
      positionIds: list.map((p) => p.id),
      members: {
        ...pendingLayout?.members,
        [move.to]: ordered,
        ...(fromPosition && withoutMoved ? { [fromPosition]: withoutMoved } : {}),
      },
    };

    await reorderOptimistic(
      layout,
      async () => {
        await applyMembers(move.to, ordered);
        if (fromPosition && withoutMoved) await applyMembers(fromPosition, withoutMoved);
      },
      move.from !== move.to ? "Сотрудник перенесён" : "Порядок в должности сохранён",
    );
  };

  const savePositions = (ids: string[]): void => {
    void reorderOptimistic(
      { positionIds: ids, members: { ...pendingLayout?.members } },
      () => api.post(`${base}/positions/reorder`, { orderedIds: ids }),
      "Порядок сохранён",
    );
  };

  const savePosition = async (name: string): Promise<void> => {
    if (dialog?.kind !== "position") return;

    const ok = await run(
      () =>
        dialog.id
          ? api.patch(`${base}/positions/${dialog.id}`, { name })
          : api.post(`${base}/positions`, { name }),
      dialog.id ? "Должность переименована" : "Должность создана",
    );

    if (ok) setDialog(null);
  };

  const addMember = async (member: NewMember): Promise<void> => {
    if (dialog?.kind !== "add") return;

    const ok = await run(
      () =>
        api.post(`${base}/positions/${dialog.positionId}/members`, {
          discordUserId: member.discordUserId,
          ...(member.forumUsername ? { forumUsername: member.forumUsername } : {}),
        }),
      "Пользователь добавлен в состав",
    );

    if (ok) setDialog(null);
  };

  const changeStatus = async (memberId: string, name: string, status: MemberStatus): Promise<void> => {
    const label = MEMBER_STATUSES.find((s) => s.value === status)!.label;
    setPendingStatus((all) => ({ ...all, [memberId]: status }));
    await run(() => api.put(`${base}/members/${memberId}/status`, { status }), `${name}: статус «${label}»`);
    setPendingStatus((all) => {
      if (all[memberId] !== status) return all;
      const next = { ...all };
      delete next[memberId];
      return next;
    });
  };

  const placed = new Set(list.flatMap((p) => p.members.map((m) => m.memberId)));
  const unassigned = (members.data ?? [])
    .filter((m) => m.positions.length === 0 && !placed.has(m.memberId) && stillActive(m))
    .map(withPending);

  const positionSort = useSortable({
    groups: [{ id: "positions", items: list.map((position) => position.id) }],
    onReorder: ([group]) => savePositions(group?.items ?? []),
    onActiveChange: setDragging,
  });
  const memberSort = useSortable({
    groups: [
      ...list.map((position) => ({ id: position.id, items: position.members.map((member) => memberKey(position.id, member.memberId)) })),
      { id: NO_POSITION, items: unassigned.map((member) => memberKey(NO_POSITION, member.memberId)) },
    ],
    lockedGroups: [NO_POSITION],
    onReorder: (groups, move) => void saveMembers(groups, move),
    onActiveChange: setDragging,
  });

  if (positions.isLoading) return <LoadingState />;
  if (positions.isError) {
    return <ErrorState error={positions.error} onRetry={() => void positions.refetch()} />;
  }

  const allMembers = new Map([...list.flatMap((position) => position.members), ...unassigned].map((member) => [member.memberId, member]));
  const membersOf = (groupId: string): { key: string; member: StaffMember }[] =>
    (memberSort.groups.find((group) => group.id === groupId)?.items ?? []).flatMap((key) => {
      const member = allMembers.get(memberIdOf(key));
      return member && matchesSearch(member) ? [{ key, member }] : [];
    });
  const orderedPositions = (positionSort.groups[0]?.items ?? []).flatMap((id) => list.find((position) => position.id === id) ?? []);

  const dismissedTab = tab === "dismissed";
  const tabStatus: MemberStatus = dismissedTab ? "DISMISSED" : "SUSPENDED";
  const shown = (removedMembers.data ?? []).filter(
    (m) => m.dismissed === dismissedTab && (pendingStatus[m.memberId] ?? tabStatus) === tabStatus,
  );

  const renderMember = ({ key, member }: { key: string; member: StaffMember }) => {
    const name = member.displayName ?? member.username;

    return (
      <tr key={key} {...memberSort.itemProps(key)} className="staff-row">
        <td className="staff-cell-handle">
          <SortHandle {...memberSort.handleProps(key)} />
        </td>

        <td className={cell}>
          <div className="flex items-center gap-2.5">
            <InlineInput
              strong
              wideWidth={180}
              value={member.displayName ?? ""}
              placeholder="Имя персонажа"
              label={`Имя персонажа: ${member.username}`}
              maxLength={100}
              onCommit={(value) => {
                if (value === (member.displayName ?? "")) return;
                void saveMember(member.memberId, { displayName: value }, "Имя изменено" );
              }}
            />
            <MemberDate date={member.joinedAt} status="ACTIVE" />
          </div>
        </td>

        <td className={cell}>
          <div className="truncate">
            <DiscordLink member={member} />
          </div>
        </td>

        <td className={cell}>
          <InlineInput
            wideWidth={150}
            value={member.passportNumber ?? ""}
            placeholder="Паспорт"
            label="Паспорт"
            onCommit={(value) => {
              if (value === (member.passportNumber ?? "")) return;
              void saveMember(member.memberId, { passportNumber: value || null }, "Паспорт сохранён");
            }}
          />
        </td>

        <td className={cell}>
          <div className="flex items-center gap-2">
            <InlineInput
              wideWidth={150}
              value={member.forumUsername ?? ""}
              placeholder="Ник на форуме"
              label="Ник на форуме"
              onCommit={(value) => {
                if (value === (member.forumUsername ?? "")) return;
                void saveMember(member.memberId, { forumUsername: value || null }, "Ник на форуме сохранён");
              }}
            />
            {!member.forumUsername && (
              <span className="shrink-0 whitespace-nowrap">
                <Tag tone="warn">срок не закроется</Tag>
              </span>
            )}
          </div>
        </td>

        <td className={cell}>
          <button
            type="button"
            className="cell-button text-left text-muted"
            style={{ flexDirection: "column", alignItems: "flex-start", gap: 3 }}
            title="Подпись и статус «Достопочтенный»"
            onClick={() => setDialog({ kind: "design", memberId: member.memberId })}
          >
            <span className={member.hasSignature ? "text-ink" : ""}>
              {member.hasSignature ? "Настроено" : "Не настроено"}
            </span>
            {member.honorable && <Tag tone="warn">Достопочтенный</Tag>}
          </button>
        </td>

        <td className={cell}>
          <StatusMenu value="ACTIVE" onChange={(status) => void changeStatus(member.memberId, name, status)} />
        </td>
      </tr>
    );
  };

  const designMember =
    dialog?.kind === "design"
      ? ([...list.flatMap((p) => p.members), ...unassigned].find((m) => m.memberId === dialog.memberId) ?? null)
      : null;

  return (
    <>
      <PageHeader
        title="Состав"
        actions={
          <Button
            variant="primary"
            onClick={() => setDialog({ kind: "position", id: null, name: "" })}
          >
            Новая должность
          </Button>
        }
      />

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <SegmentedControl
          value={tab}
          options={[
            { value: "active" as const, label: "Активные" },
            { value: "suspended" as const, label: "Отстранённые" },
            { value: "dismissed" as const, label: "Уволенные" },
          ]}
          onChange={setTab}
        />
      </div>

      {tab !== "active" ? (
        <Panel title={dismissedTab ? "Уволенные" : "Отстранённые"} flush>
          {removedMembers.isLoading && <LoadingState />}
          {removedMembers.isError && <ErrorState error={removedMembers.error} onRetry={() => void removedMembers.refetch()} />}
          {removedMembers.data && shown.filter(matchesSearch).length === 0 && (
            <EmptyState title={query ? "Никого не нашли" : "Пока пусто"} />
          )}
          {shown.filter(matchesSearch).length > 0 && (
            <StaffTable columns={REMOVED_COLUMNS}>
              {shown.filter(matchesSearch).map((member) => {
                const name = member.displayName ?? member.username;
                return (
                  <tr key={member.memberId} className="staff-row">
                    <td className="py-2 pl-4 pr-3 align-middle">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <div className="min-w-0 truncate text-sm font-semibold text-ink" title={name}>{name}</div>
                        <MemberDate date={member.leftAt} status={tabStatus} />
                      </div>
                    </td>
                    <td className={cell}>
                      <div className="truncate">
                        <DiscordLink member={member} />
                      </div>
                    </td>
                    <td className={`${cell} wrap-anywhere`}>
                      {member.positions?.map((position) => position.name).join(", ") || "—"}
                    </td>
                    <td className={`${cell} text-right`}>
                      {dismissedTab && (
                        <Button size="sm" variant="danger" onClick={() => setDeletingMember({ id: member.memberId, name })}>
                          Удалить
                        </Button>
                      )}
                    </td>
                    <td className={cell}>
                      <StatusMenu
                        value={tabStatus}
                        onChange={(status) => void changeStatus(member.memberId, name, status)}
                      />
                    </td>
                  </tr>
                );
              })}
            </StaffTable>
          )}
        </Panel>
      ) : (
        <>
          {list.length === 0 ? (
            <EmptyState
              title="Пока пусто"
              action={
                <Button
                  variant="primary"
                  onClick={() => setDialog({ kind: "position", id: null, name: "" })}
                >
                  Создать должность
                </Button>
              }
            />
          ) : (
            <div className="space-y-5">
              {query && !list.some((p) => p.members.some(matchesSearch)) && !unassigned.some(matchesSearch) && (
                <EmptyState title="Никого не нашли" />
              )}
              {orderedPositions.map((position) => query && !position.members.some(matchesSearch) ? null : (
                <div key={position.id} {...positionSort.itemProps(position.id)}>
                <div {...memberSort.groupProps(position.id)}>
                <Panel
                  title={position.name}
                  flush
                  action={
                    <div className="flex items-center gap-1">
                      <SortHandle {...positionSort.handleProps(position.id)} label="Перетащить должность" />
                      <Button size="sm" onClick={() => setDialog({ kind: "add", positionId: position.id })}>
                        Добавить
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setDialog({ kind: "position", id: position.id, name: position.name })}
                      >
                        Переименовать
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setDeletingPosition({ id: position.id, name: position.name })}
                      >
                        Удалить
                      </Button>
                    </div>
                  }
                >
                  {membersOf(position.id).length === 0 ? (
                    <p className="px-4 py-4 text-muted text-center">Пока пусто</p>
                  ) : (
                    <StaffTable columns={ACTIVE_COLUMNS}>{membersOf(position.id).map(renderMember)}</StaffTable>
                  )}
                </Panel>
                </div>
                </div>
              ))}
            </div>
          )}

          {membersOf(NO_POSITION).length > 0 && (
            <div className="mt-5" {...memberSort.groupProps(NO_POSITION)}>
              <Panel title="Без должности" flush>
                <StaffTable columns={ACTIVE_COLUMNS}>{membersOf(NO_POSITION).map(renderMember)}</StaffTable>
              </Panel>
            </div>
          )}
        </>
      )}

      <PositionDialog
        key={dialog?.kind === "position" ? `position-${dialog.id ?? "new"}` : "closed"}
        open={dialog?.kind === "position"}
        renaming={dialog?.kind === "position" && dialog.id !== null}
        initialName={dialog?.kind === "position" ? dialog.name : ""}
        onClose={() => setDialog(null)}
        onSave={savePosition}
      />

      <AddMemberDialog
        key={dialog?.kind === "add" ? `add-${dialog.positionId}` : "closed"}
        open={dialog?.kind === "add"}
        serverId={serverId}
        onClose={() => setDialog(null)}
        onAdd={addMember}
      />

      <MemberDesignDialog
        member={dialog?.kind === "design" ? designMember : null}
        busy={designBusy}
        onClose={() => setDialog(null)}
        onUpload={(file) => designMember && void uploadSignature(designMember, file)}
        onRemoveSignature={() => designMember && void removeSignature(designMember)}
        onSetHonorable={(honorable) => designMember && void setHonorable(designMember, honorable)}
      />

      <ConfirmDialog
        open={deletingMember !== null}
        title={`Удалить ${deletingMember?.name ?? ""} из состава?`}
        onCancel={() => setDeletingMember(null)}
        onConfirm={async () => {
          await run(() => api.del(`${base}/members/${deletingMember!.id}/permanent`), "Удалён из состава");
          setDeletingMember(null);
        }}
      />

      <ConfirmDialog
        open={deletingPosition !== null}
        title={`Удалить должность «${deletingPosition?.name}»?`}
        onCancel={() => setDeletingPosition(null)}
        onConfirm={async () => {
          await run(() => api.del(`${base}/positions/${deletingPosition!.id}`), "Должность удалена");
          setDeletingPosition(null);
        }}
      />
    </>
  );
}
export function PositionDialog({
  open,
  renaming,
  initialName = "",
  onClose,
  onSave,
}: {
  open: boolean;
  renaming: boolean;
  initialName?: string;
  onClose: () => void;
  onSave: (name: string) => void | Promise<void>;
}) {
  const [name, setName] = useState(initialName);

  return (
    <Modal
      open={open}
      title={renaming ? "Переименовать должность" : "Новая должность"}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Отмена</Button>
          <Button variant="primary" disabled={!name.trim()} onClick={() => void onSave(name.trim())}>
            Сохранить
          </Button>
        </>
      }
    >
      <Field label="Название">
        <input placeholder="Например, СВЭГ" value={name} autoFocus onChange={(e) => setName(e.target.value)} />
      </Field>
    </Modal>
  );
}

export type NewMember = { discordUserId: string; forumUsername: string };

export function AddMemberDialog({
  open,
  serverId,
  onClose,
  onAdd,
}: {
  open: boolean;
  serverId: string;
  onClose: () => void;
  onAdd: (member: NewMember) => void | Promise<void>;
}) {
  const [picked, setPicked] = useState<LookupResult | null>(null);
  const [forumUsername, setForumUsername] = useState("");

  return (
    <Modal
      open={open}
      title="Добавить в состав"
      description="Выбери одного из пользователей"
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Отмена</Button>
          <Button
            variant="primary"
            disabled={picked === null}
            onClick={() => picked && void onAdd({ discordUserId: picked.discordUserId, forumUsername: forumUsername.trim() })}
          >
            Добавить
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="mt-1.5">
          <MemberLookup serverId={serverId} value={picked?.discordUserId ?? ""} onPick={setPicked} />
        </div>

        <Field
          label="Ник на форуме"
          hint="Нужен, чтобы связать ответы на форуме с пользователем и закрывать срок ответа"
        >
          <input
            placeholder="Как человек подписан на форуме"
            value={forumUsername}
            onChange={(e) => setForumUsername(e.target.value)}
          />
        </Field>
      </div>
    </Modal>
  );
}

// Оформление сотрудника.
export function MemberDesignDialog({
  member,
  busy,
  onClose,
  onUpload,
  onRemoveSignature,
  onSetHonorable,
}: {
  member: StaffMember | null;
  busy: "" | "signature" | "honorable";
  onClose: () => void;
  onUpload: (file: File | undefined) => void;
  onRemoveSignature: () => void;
  onSetHonorable: (honorable: boolean) => void;
}) {
  const name = member ? (member.displayName ?? member.username) : "";

  return (
    <Modal
      open={member !== null}
      title={`Подпись и статус: ${name}`}
      onClose={onClose}
      footer={<Button onClick={onClose}>Закрыть</Button>}
    >
      {member && (
        <div className="space-y-5">
          <section>
            <div className="font-medium text-ink">Подпись</div>
            <p className="mt-1 caption">Картинка PNG, JPEG или WebP, до 2 МБ.</p>

            {member.signatureUrl && (
              <div className="mt-3 flex h-20 w-full max-w-xs items-center justify-center overflow-hidden rounded-md border border-rule bg-white">
                <img src={member.signatureUrl} alt={`Подпись: ${name}`} className="max-h-full max-w-full object-contain p-2" draggable={false} />
              </div>
            )}

            <div className="mt-3 flex flex-wrap items-center gap-2">
              <label className={`btn btn-secondary cursor-pointer ${busy ? "pointer-events-none opacity-60" : ""}`}>
                {busy === "signature" ? "Сохраняем…" : member.hasSignature ? "Заменить подпись" : "Загрузить подпись"}
                <input
                  className="hidden"
                  type="file"
                  accept={SIGNATURE_TYPES.join(",")}
                  disabled={busy !== ""}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    onUpload(file);
                  }}
                />
              </label>
              {member.hasSignature && (
                <Button variant="ghost" disabled={busy !== ""} onClick={onRemoveSignature}>
                  Убрать подпись
                </Button>
              )}
            </div>
          </section>

          <section className="border-t border-rule pt-4">
            <div className="flex items-center gap-2">
              <span className="font-medium text-ink">Статус «Достопочтенный»</span>
              {member.honorable && <Tag tone="warn">присвоен</Tag>}
            </div>
            <p className="mt-1 caption">Действует во всех актах сотрудника, пока его не снимут.</p>
            <div className="mt-3">
              {member.honorable ? (
                <Button variant="danger" disabled={busy !== ""} onClick={() => onSetHonorable(false)}>
                  Снять статус
                </Button>
              ) : (
                <Button variant="primary" disabled={busy !== ""} onClick={() => onSetHonorable(true)}>
                  Присвоить статус
                </Button>
              )}
            </div>
          </section>
        </div>
      )}
    </Modal>
  );
}
