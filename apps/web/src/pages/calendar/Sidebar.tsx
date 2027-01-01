import { useMemo, useState, type ReactNode } from "react";
import { useHearings } from "./hooks";
import { IconCheck, IconLeft, IconRight } from "./icons";
import {
  addDays,
  addMonths,
  capitalize,
  dateKey,
  sameDay,
  startOfMonth,
  startOfWeek,
  STATUS_META,
  STATUS_ORDER,
  type Hearing,
  type HearingStatus,
  type Range,
} from "./model";

const MINI_WEEKDAYS = ["П", "В", "С", "Ч", "П", "С", "В"];

// Мини-календарь.
export function MiniMonth({
  cursor,
  range,
  highlightRange,
  now,
  visible,
  onPick,
}: {
  cursor: Date;
  range: Range;
  highlightRange: boolean;
  now: Date;
  visible: (item: Hearing) => boolean;
  onPick: (day: Date) => void;
}) {
  const [month, setMonth] = useState(() => startOfMonth(cursor));
  const cursorMonth = dateKey(startOfMonth(cursor));
  const [monthFor, setMonthFor] = useState(cursorMonth);
  if (monthFor !== cursorMonth) {
    setMonthFor(cursorMonth);
    setMonth(startOfMonth(cursor));
  }

  const gridStart = startOfWeek(month);
  const cells = Array.from({ length: 42 }, (_, index) => addDays(gridStart, index));
  const hearings = useHearings({ start: cells[0]!, end: addDays(cells[cells.length - 1]!, 1) });
  const busy = useMemo(
    () => new Set((hearings.data?.items ?? []).filter(visible).map((item) => dateKey(item.hearingAt))),
    [hearings.data, visible],
  );

  return (
    <div className="px-3">
      <div className="mb-1 flex items-center justify-between pl-2">
        <span className="mini-month-title">
          {capitalize(new Intl.DateTimeFormat("ru-RU", { month: "long", year: "numeric" }).format(month).replace(/\s*г\.$/, ""))}
        </span>
        <span className="flex">
          <SmallRound title="Предыдущий месяц" onClick={() => setMonth((value) => addMonths(value, -1))}>
            <IconLeft size={18} />
          </SmallRound>
          <SmallRound title="Следующий месяц" onClick={() => setMonth((value) => addMonths(value, 1))}>
            <IconRight size={18} />
          </SmallRound>
        </span>
      </div>
      <div className="grid grid-cols-7 text-center">
        {MINI_WEEKDAYS.map((letter, index) => (
          <span key={index} className="mini-month-weekday">
            {letter}
          </span>
        ))}
        {cells.map((day) => {
          const key = dateKey(day);
          const today = sameDay(day, now);
          const picked = sameDay(day, cursor);
          const inRange = highlightRange && day >= range.start && day < range.end;
          const outside = day.getMonth() !== month.getMonth();
          return (
            <button
              key={key}
              type="button"
              onClick={() => onPick(day)}
              className={`mini-day ${today ? "mini-day-today" : picked ? "mini-day-picked" : inRange ? "mini-day-range" : outside ? "mini-day-outside" : ""}`}
            >
              {day.getDate()}
              {busy.has(key) && (
                <span className="mini-day-mark" />
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function SmallRound({ children, title, onClick }: { children: ReactNode; title: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-label={title}
      className="btn-round size-7"
    >
      {children}
    </button>
  );
}

function ColorCheck({
  checked,
  color,
  label,
  count,
  onChange,
}: {
  checked: boolean;
  color: string;
  label: string;
  count: number;
  onChange: () => void;
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      onClick={onChange}
      className="flex w-full min-w-0 items-center gap-3 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-hover"
    >
      <span
        className={`flex size-[18px] shrink-0 items-center justify-center rounded-[4px] border-2 text-canvas ${checked ? color : `${color.split(" ")[0]} bg-transparent`}`}
      >
        {checked && <IconCheck />}
      </span>
      <span className={`min-w-0 flex-1 truncate ${checked ? "text-ink" : "text-muted"}`}>{label}</span>
      <span className="shrink-0 text-[0.75rem] tabular-nums text-faint">{count || ""}</span>
    </button>
  );
}

function Section({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <section className="px-3">
      <div className="mb-1 flex items-center justify-between px-2">
        <h3 className="heading-group">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}

// Фильтры.
export function Filters({
  inRange,
  courts,
  hiddenStatuses,
  hiddenCourts,
  onToggleStatus,
  onToggleCourt,
  onReset,
}: {
  inRange: Hearing[];
  courts: { id: string; name: string }[];
  hiddenStatuses: Set<HearingStatus>;
  hiddenCourts: Set<string>;
  onToggleStatus: (status: HearingStatus) => void;
  onToggleCourt: (id: string) => void;
  onReset: () => void;
}) {
  const byStatus = new Map<HearingStatus, number>();
  const byCourt = new Map<string, number>();
  for (const item of inRange) {
    byStatus.set(item.status, (byStatus.get(item.status) ?? 0) + 1);
    byCourt.set(item.courtId, (byCourt.get(item.courtId) ?? 0) + 1);
  }
  const filtered = hiddenStatuses.size > 0 || hiddenCourts.size > 0;
  const reset = filtered ? (
    <button type="button" onClick={onReset} className="link-muted text-[0.75rem] underline-offset-2 hover:underline">
      Показать все
    </button>
  ) : null;

  return (
    <div className="space-y-5">
      <Section title="Заседания" action={reset}>
        {STATUS_ORDER.map((status) => (
          <ColorCheck
            key={status}
            checked={!hiddenStatuses.has(status)}
            color={STATUS_META[status].check}
            label={STATUS_META[status].label}
            count={byStatus.get(status) ?? 0}
            onChange={() => onToggleStatus(status)}
          />
        ))}
      </Section>
      {courts.length > 0 && (
        <Section title="Суды">
          {courts.map((court) => (
            <ColorCheck
              key={court.id}
              checked={!hiddenCourts.has(court.id)}
              color="border-ink bg-ink"
              label={court.name}
              count={byCourt.get(court.id) ?? 0}
              onChange={() => onToggleCourt(court.id)}
            />
          ))}
        </Section>
      )}
    </div>
  );
}
