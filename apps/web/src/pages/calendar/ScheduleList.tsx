import {
  dateKey,
  formatTime,
  sameDay,
  scheduleDayLabel,
  STATUS_META,
  type Hearing,
} from "./model";

// Расписание.
export function ScheduleList({
  days,
  byDay,
  now,
  loading,
  selectedId,
  onOpen,
  onDayClick,
}: {
  days: Date[];
  byDay: Map<string, Hearing[]>;
  now: Date;
  loading: boolean;
  selectedId: string | null;
  onOpen: (item: Hearing, anchor: HTMLElement) => void;
  onDayClick: (day: Date) => void;
}) {
  const withHearings = days.filter((day) => byDay.has(dateKey(day)));

  if (withHearings.length === 0) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center">
        <div className="grid size-16 place-items-center rounded-full bg-inset text-[1.75rem] text-faint" aria-hidden="true">
          ∅
        </div>
        <p className="text-[1rem] text-ink">{loading ? "Загружаем заседания…" : "Заседаний нет :("}</p>
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto">
      <ol className="mx-auto max-w-5xl px-1 py-2 sm:px-4">
        {withHearings.map((day) => {
          const key = dateKey(day);
          const today = sameDay(day, now);
          const list = byDay.get(key) ?? [];
          return (
            <li key={key} className="flex gap-1 border-b border-rule py-2 last:border-b-0 sm:gap-3">
              <button
                type="button"
                onClick={() => onDayClick(day)}
                title="Открыть день"
                className="group flex w-[5.5rem] shrink-0 items-start gap-1.5 self-start rounded-lg p-1 text-left sm:w-32 sm:gap-2"
              >
                <span
                  className={`flex size-9 shrink-0 items-center justify-center rounded-full text-[1.25rem] leading-none tabular-nums transition-colors ${
                    today ? "bg-ink font-semibold text-canvas" : "text-ink group-hover:bg-hover"
                  }`}
                >
                  {day.getDate()}
                </span>
                <span className={`pt-2.5 text-[0.625rem] font-semibold leading-tight tracking-[.04em] sm:text-[0.6875rem] ${today ? "text-ink" : "text-muted"}`}>
                  {scheduleDayLabel(day)}
                </span>
              </button>

              <div className="min-w-0 flex-1 pt-0.5">
                {list.map((item) => {
                  const meta = STATUS_META[item.status];
                  const past = new Date(item.hearingAt) < now;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      data-hearing={item.id}
                      onClick={(event) => onOpen(item, event.currentTarget)}
                      className={`flex w-full min-w-0 items-start gap-3 rounded-lg px-2 py-2 text-left transition-colors hover:bg-hover sm:items-center sm:gap-4 sm:px-3 ${
                        selectedId === item.id ? "bg-elevated" : ""
                      }`}
                    >
                      <span className={`w-11 shrink-0 pt-px tabular-nums sm:w-28 sm:pt-0 ${past ? "text-faint" : "text-muted"}`}>{formatTime(item.hearingAt)}</span>
                      <span className={`mt-[7px] size-2.5 shrink-0 rounded-full sm:mt-0 ${meta.dot}`} title={meta.label} />
                      <span className="min-w-0 flex-1 sm:flex sm:items-baseline sm:gap-2">
                        <span
                          className={`block truncate font-semibold sm:shrink-0 ${
                            item.status === "cancelled" ? "text-muted line-through decoration-danger/60" : past ? "text-muted" : "text-ink"
                          }`}
                        >
                          {item.caseNumber}
                        </span>
                        <span className="block truncate caption">
                          {[item.court, item.judge ?? "Судья не назначен"].join(" · ")}
                        </span>
                      </span>
                      {item.place && <span className="hidden max-w-[16rem] shrink-0 truncate caption-faint lg:block">{item.place}</span>}
                    </button>
                  );
                })}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
