import { useLayoutEffect, useMemo, useRef } from "react";
import {
  dateKey,
  formatTime,
  isWeekend,
  layoutDay,
  minutesOfDay,
  sameDay,
  STATUS_META,
  timezoneLabel,
  weekdayShort,
  type Hearing,
} from "./model";

const HOUR = 48;
const HOURS = Array.from({ length: 24 }, (_, hour) => hour);

// День и неделя.
export function TimeGrid({
  days,
  byDay,
  now,
  selectedId,
  onOpen,
  onDayClick,
}: {
  days: Date[];
  byDay: Map<string, Hearing[]>;
  now: Date;
  selectedId: string | null;
  onOpen: (item: Hearing, anchor: HTMLElement) => void;
  onDayClick: (day: Date) => void;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const columns = useMemo(
    () => days.map((day) => ({ day, key: dateKey(day), placed: layoutDay(byDay.get(dateKey(day)) ?? []) })),
    [days, byDay],
  );

  const periodKey = `${dateKey(days[0] ?? now)}:${days.length}`;
  const firstHearing = Math.min(...columns.flatMap((column) => column.placed.map((entry) => entry.start)), Infinity);
  const showsToday = days.some((day) => sameDay(day, now));
  const hasHearings = Number.isFinite(firstHearing);
  const scrollMinutes = useRef(0);
  useLayoutEffect(() => {
    scrollMinutes.current = showsToday ? minutesOfDay(now) - 90 : hasHearings ? firstHearing - 60 : 8 * 60;
  });
  useLayoutEffect(() => {
    const node = scroller.current;
    if (!node) return;
    node.scrollTop = Math.max(0, Math.floor(scrollMinutes.current / 60) * HOUR - 10);
  }, [periodKey, hasHearings]);

  const template = { gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))` };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex border-b border-rule [scrollbar-gutter:stable] overflow-y-hidden">
        <div className="flex w-14 shrink-0 items-end justify-end pb-1.5 pr-2 text-[0.625rem] text-faint sm:w-16">{timezoneLabel(now)}</div>
        <div className="grid flex-1" style={template}>
          {days.map((day) => {
            const today = sameDay(day, now);
            return (
              <div
                key={dateKey(day)}
                className={`flex flex-col gap-0.5 border-l border-rule pb-2.5 pt-2.5 ${days.length === 1 ? "items-start pl-3" : "items-center"}`}
              >
                <span className={`text-[0.6875rem] font-semibold tracking-[.06em] ${today ? "text-ink" : "text-muted"}`}>{weekdayShort(day)}</span>
                <button
                  type="button"
                  onClick={() => onDayClick(day)}
                  title="Открыть день"
                  className={`flex size-10 items-center justify-center rounded-full text-[1.375rem] leading-none tabular-nums transition-colors sm:size-11 sm:text-[1.5rem] ${
                    today ? "bg-ink font-semibold text-canvas" : "text-ink hover:bg-hover"
                  }`}
                >
                  {day.getDate()}
                </button>
              </div>
            );
          })}
        </div>
      </div>

      <div ref={scroller} className="relative min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable]">
        <div className="flex" style={{ height: HOUR * 24 }}>
          <div className="relative w-14 shrink-0 sm:w-16">
            {HOURS.slice(1).map((hour) => (
              <span
                key={hour}
                className="absolute right-2 -translate-y-1/2 text-[0.6875rem] tabular-nums text-faint"
                style={{ top: hour * HOUR }}
              >
                {String(hour).padStart(2, "0")}:00
              </span>
            ))}
          </div>

          <div
            className="relative grid flex-1"
            style={{
              ...template,
              backgroundImage: "linear-gradient(to bottom, var(--color-rule) 1px, transparent 1px)",
              backgroundSize: `100% ${HOUR}px`,
            }}
          >
            {columns.map(({ day, key, placed }) => (
              <div key={key} className={`relative border-l border-rule ${isWeekend(day) ? "bg-inset/35" : ""}`}>
                {placed.map(({ item, start, end, column, columns: lanes, span }) => {
                  const height = Math.max(22, ((end - start) / 60) * HOUR - 3);
                  const roomy = height >= 40;
                  const meta = STATUS_META[item.status];
                  return (
                    <button
                      key={item.id}
                      type="button"
                      data-hearing={item.id}
                      onClick={(event) => onOpen(item, event.currentTarget)}
                      title={`${formatTime(item.hearingAt)} · ${item.caseNumber} · ${meta.label}`}
                      className={`absolute z-[2] overflow-hidden rounded-md border-l-[3px] px-1.5 text-left text-[0.75rem] leading-[1.25] shadow-[0_0_0_1px_var(--color-panel)] transition-[filter,box-shadow] hover:brightness-110 hover:shadow-[0_0_0_1px_var(--color-panel),0_2px_6px_rgba(0,0,0,.25)] ${meta.block} ${
                        selectedId === item.id ? "ring-2 ring-ink/70 ring-offset-0" : ""
                      } ${roomy ? "py-1" : "flex items-center"}`}
                      style={{
                        top: (start / 60) * HOUR + 1,
                        height,
                        left: `calc(${(column / lanes) * 100}% + 2px)`,
                        width: `calc(${(span / lanes) * 100}% - ${column + span < lanes ? 2 : 8}px)`,
                        zIndex: 2 + column,
                      }}
                    >
                      {roomy ? (
                        <>
                          <span className="block truncate font-semibold">{item.caseNumber}</span>
                          <span className="block truncate text-[0.6875rem] opacity-80">
                            {formatTime(item.hearingAt)}
                            {item.place ? `, ${item.place}` : ""}
                          </span>
                        </>
                      ) : (
                        <span className="block truncate">
                          <span className="font-semibold">{item.caseNumber}</span>, {formatTime(item.hearingAt)}
                        </span>
                      )}
                    </button>
                  );
                })}

                {sameDay(day, now) && (
                  <div className="pointer-events-none absolute inset-x-0 z-[20]" style={{ top: (minutesOfDay(now) / 60) * HOUR }} aria-hidden="true">
                    <div className="relative h-[2px] bg-danger">
                      <span className="absolute -left-[6px] -top-[5px] size-3 rounded-full bg-danger" />
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
