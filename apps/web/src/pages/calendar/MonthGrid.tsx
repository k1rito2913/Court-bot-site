import { useLayoutEffect, useRef, useState } from "react";
import {
  dateKey,
  firstOfMonthLabel,
  formatTime,
  isWeekend,
  sameDay,
  STATUS_META,
  weekdayShort,
  type Hearing,
} from "./model";

const CHIP = { regular: 24, compact: 17 };
const HEAD = { regular: 34, compact: 26 };
const WEEKDAY_ROW = 18;

// Месяц.
export function MonthGrid({
  days,
  month,
  byDay,
  now,
  compact,
  selectedId,
  onOpen,
  onMore,
  onDayClick,
}: {
  days: Date[];
  month: number;
  byDay: Map<string, Hearing[]>;
  now: Date;
  compact: boolean;
  selectedId: string | null;
  onOpen: (item: Hearing, anchor: HTMLElement) => void;
  onMore: (day: Date, anchor: HTMLElement) => void;
  onDayClick: (day: Date) => void;
}) {
  const grid = useRef<HTMLDivElement>(null);
  const [rowHeight, setRowHeight] = useState(120);
  const weeks = Math.max(1, Math.round(days.length / 7));

  useLayoutEffect(() => {
    const node = grid.current;
    if (!node) return;
    const measure = () => setRowHeight(node.clientHeight / weeks);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [weeks]);

  const chip = compact ? CHIP.compact : CHIP.regular;

  return (
    <div
      ref={grid}
      className="grid h-full min-h-0 grid-cols-7"
      style={{ gridTemplateRows: `repeat(${weeks}, minmax(0, 1fr))` }}
    >
      {days.map((day, index) => {
        const key = dateKey(day);
        const list = byDay.get(key) ?? [];
        const outside = day.getMonth() !== month;
        const today = sameDay(day, now);
        const firstRow = index < 7;
        const head = (compact ? HEAD.compact : HEAD.regular) + (firstRow ? WEEKDAY_ROW : 0);
        const fits = Math.max(1, Math.floor((rowHeight - head - 2) / chip));
        const shown = list.length > fits ? Math.max(0, fits - 1) : list.length;
        const hidden = list.length - shown;

        const number = (
          <span
            className={`inline-flex h-6 min-w-6 items-center justify-center rounded-full px-1.5 text-[0.75rem] font-medium tabular-nums ${
              today ? "bg-ink font-semibold text-canvas" : outside ? "text-faint" : "text-ink"
            }`}
          >
            {day.getDate() === 1 && !compact ? firstOfMonthLabel(day) : day.getDate()}
          </span>
        );

        const cellClass = `flex min-h-0 min-w-0 flex-col overflow-hidden border-rule ${index % 7 ? "border-l" : ""} ${
          index >= 7 ? "border-t" : ""
        } ${outside ? "bg-canvas/40" : isWeekend(day) ? "bg-inset/35" : ""}`;

        const header = (
          <div className="flex flex-col items-center pt-1.5">
            {firstRow && (
              <span className={`h-[18px] text-[0.6875rem] font-semibold tracking-[.06em] ${today ? "text-ink" : "text-muted"}`}>{weekdayShort(day)}</span>
            )}
            {compact ? (
              number
            ) : (
              <button type="button" onClick={() => onDayClick(day)} title="Открыть день" className="rounded-full hover:bg-hover">
                {number}
              </button>
            )}
          </div>
        );

        if (compact) {
          return (
            <button key={key} type="button" onClick={() => onDayClick(day)} className={`${cellClass} text-left`}>
              {header}
              <div className="mt-0.5 space-y-px px-px">
                {list.slice(0, shown).map((item) => (
                  <span
                    key={item.id}
                    className={`block h-4 truncate rounded-[3px] border-l-2 px-0.5 text-[0.5625rem] leading-4 ${STATUS_META[item.status].block} ${outside ? "opacity-60" : ""}`}
                  >
                    {item.caseNumber.replace(/^№\s*/, "")}
                  </span>
                ))}
                {hidden > 0 && <span className="block px-0.5 text-[0.5625rem] leading-4 text-muted">+{hidden}</span>}
              </div>
            </button>
          );
        }

        return (
          <div key={key} className={cellClass}>
            {header}
            <div className="mt-0.5 min-h-0 space-y-0.5 px-1 pb-1">
              {list.slice(0, shown).map((item) => {
                const meta = STATUS_META[item.status];
                return (
                  <button
                    key={item.id}
                    type="button"
                    data-hearing={item.id}
                    onClick={(event) => onOpen(item, event.currentTarget)}
                    title={`${formatTime(item.hearingAt)} · ${item.caseNumber} · ${meta.label}`}
                    className={`flex h-[22px] w-full min-w-0 items-center gap-1.5 rounded-md px-1.5 text-left text-[0.75rem] transition-colors hover:bg-hover ${
                      selectedId === item.id ? "bg-elevated" : ""
                    } ${outside ? "opacity-60" : ""}`}
                  >
                    <span className={`size-2 shrink-0 rounded-full ${meta.dot}`} />
                    <span className="shrink-0 tabular-nums text-muted">{formatTime(item.hearingAt)}</span>
                    <span
                      className={`min-w-0 truncate font-medium ${
                        item.status === "cancelled" ? "text-muted line-through decoration-danger/60" : item.status === "completed" ? "text-muted" : "text-ink"
                      }`}
                    >
                      {item.caseNumber}
                    </span>
                  </button>
                );
              })}
              {hidden > 0 && (
                <button
                  type="button"
                  onClick={(event) => onMore(day, event.currentTarget)}
                  className="flex h-[22px] w-full items-center rounded-md px-1.5 text-left text-[0.75rem] font-medium text-muted transition-colors hover:bg-hover hover:text-ink"
                >
                  Ещё {hidden}
                </button>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
