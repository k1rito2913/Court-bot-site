import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type TouchEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { usePageTitle } from "../api/url-state";
import { ThemeToggle } from "../components/ThemeToggle";
import { ErrorState } from "../components/ui";
import { readStored, useHearings, useMediaQuery, useNow, writeStored } from "./calendar/hooks";
import { CalendarMark, IconDown, IconLeft, IconMenu, IconRight, IconViews } from "./calendar/icons";
import {
  dateKey,
  dayLong,
  eachDay,
  groupByDay,
  isView,
  parseDateKey,
  periodTitle,
  plural,
  startOfDay,
  step,
  VIEWS,
  visibleRange,
  type Hearing,
  type HearingStatus,
  type View,
} from "./calendar/model";
import { MonthGrid } from "./calendar/MonthGrid";
import { anchorOf, DayCard, Floating, HearingCard, type Anchor } from "./calendar/Popovers";
import { ScheduleList } from "./calendar/ScheduleList";
import { Filters, MiniMonth } from "./calendar/Sidebar";
import { TimeGrid } from "./calendar/TimeGrid";
import { moscowNow } from "../moscow";

const VIEW_KEY = "court-calendar-view";
const SIDEBAR_KEY = "court-calendar-sidebar";
const FILTERS_KEY = "court-calendar-filters";

type Stored = { statuses: HearingStatus[]; courts: string[] };

export default function PublicCalendar() {
  usePageTitle("Календарь заседаний");
  const [params, setParams] = useSearchParams();
  const compact = useMediaQuery("(max-width: 639px)");
  const wide = useMediaQuery("(min-width: 1024px)");
  const now = useNow();

  const rawView = params.get("view");
  const view: View = isView(rawView) ? rawView : readStored<View | null>(VIEW_KEY, null) ?? (compact ? "schedule" : "month");
  const cursor = useMemo(() => parseDateKey(params.get("date")) ?? startOfDay(moscowNow()), [params]);

  const latest = useRef(params);
  useLayoutEffect(() => {
    latest.current = params;
  });
  const navigate = useCallback(
    (next: { view?: View; date?: Date | ((current: Date, view: View) => Date) }, push = false) => {
      if (next.view) writeStored(VIEW_KEY, next.view);
      const prev = latest.current;
      const out = new URLSearchParams(prev);
      if (next.view) out.set("view", next.view);
      if (next.date) {
        const prevView = prev.get("view");
        const date =
          typeof next.date === "function"
            ? next.date(parseDateKey(prev.get("date")) ?? startOfDay(moscowNow()), isView(prevView) ? prevView : view)
            : next.date;
        if (dateKey(date) === dateKey(moscowNow())) out.delete("date");
        else out.set("date", dateKey(date));
      }
      latest.current = out;
      setParams(out, { replace: !push });
    },
    [setParams, view],
  );

  const range = useMemo(() => visibleRange(view, cursor, compact), [view, cursor, compact]);
  const days = useMemo(() => eachDay(range), [range]);
  const request = useHearings(range);

  const [filters, setFilters] = useState<Stored>(() => readStored<Stored>(FILTERS_KEY, { statuses: [], courts: [] }));
  const hiddenStatuses = useMemo(() => new Set(filters.statuses), [filters.statuses]);
  const hiddenCourts = useMemo(() => new Set(filters.courts), [filters.courts]);
  const updateFilters = (next: Stored) => {
    setFilters(next);
    writeStored(FILTERS_KEY, next);
  };
  const toggle = <T,>(list: T[], value: T): T[] => (list.includes(value) ? list.filter((entry) => entry !== value) : [...list, value]);
  const visible = useCallback(
    (item: Hearing) => !hiddenStatuses.has(item.status) && !hiddenCourts.has(item.courtId),
    [hiddenStatuses, hiddenCourts],
  );

  const all = useMemo(() => request.data?.items ?? [], [request.data]);
  const [courtsSeen, setCourtsSeen] = useState(() => new Map(all.map((item) => [item.courtId, item.court])));
  const [seenFor, setSeenFor] = useState(all);
  if (seenFor !== all) {
    setSeenFor(all);
    const next = new Map(courtsSeen);
    for (const item of all) next.set(item.courtId, item.court);
    if (next.size !== courtsSeen.size || all.some((item) => courtsSeen.get(item.courtId) !== item.court)) setCourtsSeen(next);
  }
  const courts = useMemo(
    () => [...courtsSeen].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, "ru")),
    [courtsSeen],
  );

  const inRange = useMemo(
    () => all.filter((item) => {
      const at = new Date(item.hearingAt);
      return at >= range.start && at < range.end;
    }),
    [all, range],
  );
  const shown = useMemo(() => inRange.filter(visible), [inRange, visible]);
  const byDay = useMemo(() => groupByDay(shown), [shown]);

  const [selected, setSelected] = useState<{ item: Hearing; anchor: Anchor } | null>(null);
  const [dayOpen, setDayOpen] = useState<{ day: Date; anchor: Anchor } | null>(null);
  const openHearing = useCallback((item: Hearing, el: HTMLElement) => {
    const anchor = anchorOf(el);
    setDayOpen(null);
    setSelected((current) => (current?.item.id === item.id ? null : { item, anchor }));
  }, []);
  const openMore = useCallback((day: Date, el: HTMLElement) => {
    setSelected(null);
    setDayOpen({ day, anchor: anchorOf(el) });
  }, []);
  const closeAll = useCallback(() => {
    setSelected(null);
    setDayOpen(null);
  }, []);
  const selectedFresh = selected ? (all.find((item) => item.id === selected.item.id) ?? selected.item) : null;

  const openDay = useCallback(
    (day: Date) => {
      closeAll();
      navigate({ view: "day", date: day }, true);
    },
    [closeAll, navigate],
  );
  const go = useCallback(
    (direction: 1 | -1) => {
      closeAll();
      navigate({ date: (current, currentView) => step(currentView, current, direction, compact) });
    },
    [closeAll, navigate, compact],
  );
  const goToday = useCallback(() => {
    closeAll();
    navigate({ date: moscowNow() });
  }, [closeAll, navigate]);
  const switchView = useCallback(
    (next: View) => {
      closeAll();
      if (next !== view) navigate({ view: next }, true);
    },
    [closeAll, navigate, view],
  );

  const [sidebarWide, setSidebarWide] = useState(() => readStored(SIDEBAR_KEY, true));
  const [drawer, setDrawer] = useState(false);
  const sidebarOpen = wide ? sidebarWide : drawer;
  const toggleSidebar = () => {
    if (wide) {
      setSidebarWide(!sidebarWide);
      writeStored(SIDEBAR_KEY, !sidebarWide);
    } else setDrawer(!drawer);
  };
  const [wideFor, setWideFor] = useState(wide);
  if (wideFor !== wide) {
    setWideFor(wide);
    if (wide) setDrawer(false);
  }

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, [contenteditable='true']")) return;
      const byKey = VIEWS.find((entry) => entry.code === event.code);
      if (byKey) switchView(byKey.value);
      else if (event.code === "KeyT") goToday();
      else if (event.code === "KeyJ" || event.code === "KeyN" || (event.key === "ArrowRight" && !selected && !dayOpen)) go(1);
      else if (event.code === "KeyK" || event.code === "KeyP" || (event.key === "ArrowLeft" && !selected && !dayOpen)) go(-1);
      else return;
      event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [switchView, goToday, go, selected, dayOpen]);

  const touch = useRef<{ x: number; y: number } | null>(null);
  const onTouchStart = (event: TouchEvent) => {
    const point = event.touches[0];
    touch.current = point && event.touches.length === 1 ? { x: point.clientX, y: point.clientY } : null;
  };
  const onTouchEnd = (event: TouchEvent) => {
    const start = touch.current;
    const point = event.changedTouches[0];
    touch.current = null;
    if (!start || !point || view === "schedule") return;
    const dx = point.clientX - start.x;
    const dy = point.clientY - start.y;
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.6) go(dx < 0 ? 1 : -1);
  };

  const title = periodTitle(view, range, cursor);
  const counter = request.isLoading ? "Загружаем…" : shown.length ? `${shown.length} ${plural(shown.length)}` : "Заседаний нет";

  const sidebar = (
    <div className="space-y-6 py-3">
      <MiniMonth
        cursor={cursor}
        range={range}
        highlightRange={view === "week" || view === "day"}
        now={now}
        visible={visible}
        onPick={(day) => {
          closeAll();
          navigate({ date: day });
          if (!wide) setDrawer(false);
        }}
      />
      <Filters
        inRange={inRange}
        courts={courts}
        hiddenStatuses={hiddenStatuses}
        hiddenCourts={hiddenCourts}
        onToggleStatus={(status) => updateFilters({ ...filters, statuses: toggle(filters.statuses, status) })}
        onToggleCourt={(id) => updateFilters({ ...filters, courts: toggle(filters.courts, id) })}
        onReset={() => updateFilters({ statuses: [], courts: [] })}
      />
    </div>
  );

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-canvas">
      <header className="relative flex h-14 shrink-0 items-center gap-0.5 px-1.5 sm:h-16 sm:gap-2 sm:px-3">
        <RoundIcon title={sidebarOpen ? "Скрыть боковую панель" : "Показать боковую панель"} onClick={toggleSidebar}>
          <IconMenu />
        </RoundIcon>
        <div className="mr-2 hidden shrink-0 items-center gap-2.5 md:flex lg:min-w-[13.5rem]">
          <CalendarMark day={now.getDate()} />
          <span className="hidden truncate text-[1.125rem] font-medium text-ink lg:inline">Календарь заседаний</span>
        </div>

        <button
          type="button"
          onClick={goToday}
          title={`${dayLong(now)} (T)`}
          className="hidden h-9 shrink-0 items-center rounded-full border border-rule-strong px-4 font-medium text-ink transition-colors hover:bg-hover sm:inline-flex"
        >
          Сегодня
        </button>
        <div className="flex shrink-0">
          <RoundIcon title="Назад (K)" onClick={() => go(-1)}>
            <IconLeft />
          </RoundIcon>
          <RoundIcon title="Дальше (J)" onClick={() => go(1)}>
            <IconRight />
          </RoundIcon>
        </div>
        <div className="flex min-w-0 items-baseline gap-3">
          <h1 className="truncate text-[1.0625rem] font-normal text-ink sm:text-[1.375rem]">{title}</h1>
          <span className="hidden shrink-0 caption md:inline">{counter}</span>
        </div>

        <div className="ml-auto flex shrink-0 items-center gap-1 sm:gap-2">
          <button
            type="button"
            onClick={goToday}
            title={dayLong(now)}
            aria-label="Сегодня"
            className="inline-flex sm:hidden"
          >
            <CalendarMark day={now.getDate()} />
          </button>
          <ViewMenu view={view} compact={compact} onChange={switchView} />
          <span className="hidden sm:inline-flex">
            <ThemeToggle />
          </span>
        </div>

        {request.isFetching && (
          <span className="pointer-events-none absolute inset-x-0 bottom-0 h-0.5 overflow-hidden" aria-hidden="true">
            <span className="block h-full w-1/3 animate-[calendar-progress_1.1s_ease-in-out_infinite] bg-ink/60" />
          </span>
        )}
      </header>

      {request.isError && (
        <div className="px-3 pb-3">
          <ErrorState error={request.error} onRetry={() => void request.refetch()} />
        </div>
      )}

      <div className="flex min-h-0 flex-1">
        {wide && sidebarOpen && <aside className="w-64 shrink-0 overflow-y-auto">{sidebar}</aside>}
        {!wide && drawer && (
          <div className="fixed inset-0 z-40 bg-black/55" onMouseDown={(event) => event.target === event.currentTarget && setDrawer(false)}>
            <aside className="flex h-full w-[min(20rem,86vw)] flex-col overflow-y-auto border-r border-rule-strong bg-panel shadow-2xl">
              <div className="flex items-center gap-2.5 border-b border-rule px-4 py-3">
                <CalendarMark day={now.getDate()} />
                <span className="flex-1 truncate font-medium text-ink">Календарь заседаний</span>
              </div>
              {sidebar}
              <div className="mt-auto border-t border-rule px-4 py-3 sm:hidden">
                <ThemeToggle />
              </div>
            </aside>
          </div>
        )}

        <main
          className={`min-h-0 min-w-0 flex-1 overflow-hidden border-t border-rule bg-panel sm:mx-3 sm:mb-3 sm:rounded-[14px] sm:border ${
            wide && sidebarOpen ? "sm:ml-0" : ""
          }`}
          onTouchStart={compact ? onTouchStart : undefined}
          onTouchEnd={compact ? onTouchEnd : undefined}
        >
          {(view === "day" || view === "week") && (
            <TimeGrid days={days} byDay={byDay} now={now} selectedId={selected?.item.id ?? null} onOpen={openHearing} onDayClick={openDay} />
          )}
          {view === "month" && (
            <MonthGrid
              days={days}
              month={cursor.getMonth()}
              byDay={byDay}
              now={now}
              compact={compact}
              selectedId={selected?.item.id ?? null}
              onOpen={openHearing}
              onMore={openMore}
              onDayClick={openDay}
            />
          )}
          {view === "schedule" && (
            <ScheduleList
              days={days}
              byDay={byDay}
              now={now}
              loading={request.isLoading}
              selectedId={selected?.item.id ?? null}
              onOpen={openHearing}
              onDayClick={openDay}
            />
          )}
        </main>
      </div>

      {dayOpen && (
        <Floating anchor={dayOpen.anchor} width={240} compact={compact} label={dayLong(dayOpen.day)} onClose={closeAll}>
          <DayCard
            day={dayOpen.day}
            items={byDay.get(dateKey(dayOpen.day)) ?? []}
            now={now}
            selectedId={selected?.item.id ?? null}
            onOpen={openHearing}
            onDayClick={openDay}
            onClose={closeAll}
          />
        </Floating>
      )}
      {selected && selectedFresh && (
        <Floating anchor={selected.anchor} width={420} compact={compact} label={selectedFresh.caseNumber} onClose={closeAll}>
          <HearingCard item={selectedFresh} onClose={closeAll} />
        </Floating>
      )}
    </div>
  );
}

function RoundIcon({ children, title, onClick }: { children: ReactNode; title: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-label={title}
      className="btn-round sm:size-10"
    >
      {children}
    </button>
  );
}

function ViewMenu({ view, compact, onChange }: { view: View; compact: boolean; onChange: (view: View) => void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const label = (entry: (typeof VIEWS)[number]) => (compact && entry.compactLabel) || entry.label;
  const current = VIEWS.find((entry) => entry.value === view) ?? VIEWS[0]!;

  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => !box.current?.contains(event.target as Node) && setOpen(false);
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={box} className="relative">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Вид: ${label(current)}`}
        title={compact ? `Вид: ${label(current)}` : undefined}
        className={
          compact
            ? "inline-flex size-10 items-center justify-center rounded-full text-muted transition-colors hover:bg-hover hover:text-ink"
            : "inline-flex h-9 items-center gap-1.5 rounded-full border border-rule-strong pl-4 pr-3 font-medium text-ink transition-colors hover:bg-hover"
        }
      >
        {compact ? (
          <IconViews />
        ) : (
          <>
            {label(current)}
            <IconDown />
          </>
        )}
      </button>
      {open && (
        <div
          role="menu"
          className="dropdown-menu absolute right-0 top-[calc(100%+6px)] z-50 w-52"
        >
          {VIEWS.map((entry) => (
            <button
              key={entry.value}
              type="button"
              role="menuitemradio"
              aria-checked={entry.value === view}
              onClick={() => {
                setOpen(false);
                onChange(entry.value);
              }}
              className={`justify-between ${
                entry.value === view ? "bg-elevated" : ""
              }`}
            >
              <span>{label(entry)}</span>
              {!compact && <span className="text-[0.75rem] text-faint">{entry.key}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
