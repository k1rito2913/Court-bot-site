import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { IconClock, IconClose, IconCourt, IconExternal, IconJudge, IconLock, IconPeople, IconPlace } from "./icons";
import {
  dateKey,
  dayLong,
  formatTime,
  PARTICIPANT_LABELS,
  plural,
  safeUrl,
  sameDay,
  STATUS_META,
  weekdayShort,
  type Hearing,
} from "./model";

const GAP = 8;
const EDGE = 12;

export type Anchor = { el: HTMLElement; rect: DOMRect };

export const anchorOf = (el: HTMLElement): Anchor => ({ el, rect: el.getBoundingClientRect() });

// Всплывающая карточка.
export function Floating({
  anchor,
  width,
  compact,
  label,
  onClose,
  children,
}: {
  anchor: Anchor;
  width: number;
  compact: boolean;
  label: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);

  const place = useCallback(() => {
    const node = box.current;
    if (!node || compact) return;
    const rect = anchor.el.isConnected ? anchor.el.getBoundingClientRect() : anchor.rect;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const w = Math.min(width, vw - EDGE * 2);
    const h = node.offsetHeight;

    let left = rect.right + GAP;
    if (left + w > vw - EDGE) left = rect.left - GAP - w;
    if (left < EDGE) left = Math.max(EDGE, Math.min(vw - EDGE - w, rect.left + rect.width / 2 - w / 2));
    const top = Math.max(EDGE, Math.min(rect.top, vh - EDGE - h));
    setPosition({ left, top });
  }, [anchor, width, compact]);

  useLayoutEffect(place, [place, children]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && onClose();
    const onDown = (event: MouseEvent | TouchEvent) => {
      const target = event.target as Node;
      if (box.current?.contains(target) || anchor.el.contains(target)) return;
      onClose();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    if (!compact) document.addEventListener("mousedown", onDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
      document.removeEventListener("mousedown", onDown);
    };
  }, [anchor, compact, onClose, place]);

  useEffect(() => {
    box.current?.focus({ preventScroll: true });
  }, [anchor]);

  if (compact) {
    return (
      <div className="popover-sheet-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
        <div
          ref={box}
          role="dialog"
          aria-label={label}
          tabIndex={-1}
          className="popover-sheet"
        >
          <div className="popover-sheet-grip" aria-hidden="true">
            <span />
          </div>
          {children}
        </div>
      </div>
    );
  }

  return (
    <div
      ref={box}
      role="dialog"
      aria-label={label}
      tabIndex={-1}
      className="popover"
      style={{
        width: Math.min(width, window.innerWidth - EDGE * 2),
        left: position?.left ?? -9999,
        top: position?.top ?? 0,
        visibility: position ? "visible" : "hidden",
      }}
    >
      {children}
    </div>
  );
}

function RoundButton({ children, title, onClick, href }: { children: ReactNode; title: string; onClick?: () => void; href?: string }) {
  const className = "btn-round";
  return href ? (
    <a href={href} target="_blank" rel="noopener noreferrer" title={title} aria-label={title} className={className}>
      {children}
    </a>
  ) : (
    <button type="button" onClick={onClick} title={title} aria-label={title} className={className}>
      {children}
    </button>
  );
}

function Line({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <div className="info-line">
      <span className="info-line-icon">{icon}</span>
      <div className="info-line-text">{children}</div>
    </div>
  );
}

// Карточка заседания.
export function HearingCard({ item, onClose }: { item: Hearing; onClose: () => void }) {
  const meta = STATUS_META[item.status];
  const link = safeUrl(item.caseUrl);
  const at = new Date(item.hearingAt);

  return (
    <div className="pb-4">
      <div className="flex justify-end gap-0.5 px-2 pt-2">
        {link && (
          <RoundButton href={link} title="Открыть обращение">
            <IconExternal />
          </RoundButton>
        )}
        <RoundButton onClick={onClose} title="Закрыть">
          <IconClose />
        </RoundButton>
      </div>

      <div className="flex gap-4 px-5 pb-3">
        <span className={`mt-[9px] size-3.5 shrink-0 rounded-[4px] ${meta.dot}`} />
        <div className="min-w-0">
          <h3 className={`break-words text-[1.375rem] font-normal leading-snug text-ink ${item.status === "cancelled" ? "line-through decoration-danger/60" : ""}`}>
            {item.caseNumber}
          </h3>
          {item.caseTitle !== item.caseNumber && <p className="mt-0.5 caption">{item.caseTitle}</p>}
          <p className="mt-1 text-ink">
            {dayLong(at)} · {formatTime(at)}
          </p>
        </div>
      </div>

      <Line icon={<IconClock />}>
        <span className={meta.text}>{meta.label}</span>
      </Line>
      <Line icon={<IconCourt />}>{item.court}</Line>
      <Line icon={<IconJudge />}>
        {item.judge ?? <span className="text-muted">Судья не назначен</span>}
        <span className="block text-[0.75rem] text-muted">Председательствующий судья</span>
      </Line>
      <Line icon={<IconPlace />}>{item.place ?? <span className="text-muted">Место не указано</span>}</Line>
      <Line icon={<IconLock open={item.hearingIsOpen} />}>{item.hearingIsOpen ? "Открытое заседание" : "Закрытое заседание"}</Line>
      <Line icon={<IconPeople />}>
        {item.participants.length === 0 ? (
          <span className="text-muted">Участники не указаны</span>
        ) : (
          <>
            <span className="caption">
              {item.participants.length} {item.participants.length === 1 ? "участник" : item.participants.length < 5 ? "участника" : "участников"}
            </span>
            <ul className="mt-1.5 space-y-1.5">
              {item.participants.map((participant, index) => (
                <li key={`${participant.name}-${index}`} className="leading-tight">
                  <span className="block break-words">{participant.name}</span>
                  <span className="text-[0.75rem] text-muted">{PARTICIPANT_LABELS[participant.side] ?? "Участник"}</span>
                </li>
              ))}
            </ul>
          </>
        )}
      </Line>

      {link && (
        <div className="px-5 pt-3">
          <a
            href={link}
            target="_blank"
            rel="noopener noreferrer"
            className="btn-pill"
          >
            Открыть обращение
            <IconExternal />
          </a>
        </div>
      )}
    </div>
  );
}

export function DayCard({
  day,
  items,
  now,
  selectedId,
  onOpen,
  onDayClick,
  onClose,
}: {
  day: Date;
  items: Hearing[];
  now: Date;
  selectedId: string | null;
  onOpen: (item: Hearing, anchor: HTMLElement) => void;
  onDayClick: (day: Date) => void;
  onClose: () => void;
}) {
  const today = sameDay(day, now);
  return (
    <div className="pb-2" data-day={dateKey(day)}>
      <div className="relative flex flex-col items-center pt-3">
        <div className="absolute right-1.5 top-1.5">
          <RoundButton onClick={onClose} title="Закрыть">
            <IconClose />
          </RoundButton>
        </div>
        <span className={`text-[0.6875rem] font-semibold tracking-[.06em] ${today ? "text-ink" : "text-muted"}`}>{weekdayShort(day)}</span>
        <button
          type="button"
          onClick={() => onDayClick(day)}
          title="Открыть день"
          className={`day-number ${today ? "day-number-today" : ""}`}
        >
          {day.getDate()}
        </button>
        <span className="mt-1 text-[0.75rem] text-muted">
          {items.length} {plural(items.length)}
        </span>
      </div>
      <div className="mt-2 space-y-0.5 px-2">
        {items.map((item) => {
          const meta = STATUS_META[item.status];
          return (
            <button
              key={item.id}
              type="button"
              data-hearing={item.id}
              onClick={(event) => onOpen(item, event.currentTarget)}
              className={`flex h-7 w-full min-w-0 items-center gap-2 rounded-md border-l-[3px] px-2 text-left text-[0.8125rem] transition-[filter] hover:brightness-110 ${meta.block} ${
                selectedId === item.id ? "ring-2 ring-ink/70" : ""
              }`}
            >
              <span className="shrink-0 tabular-nums opacity-80">{formatTime(item.hearingAt)}</span>
              <span className="min-w-0 truncate font-semibold">{item.caseNumber}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
