import { useEffect, useRef, useState } from "react";
import { DEFAULT_TIME, datePart, formatDateField, monthGrid, outOfRange, parseDateField, parseIsoDate, shiftMonth, timePart, type MonthView } from "./date-field";

// Логика поля даты.
export type DateFieldOptions = {
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  today: string;
  withTime?: boolean;
  min?: string;
  max?: string;
};

export const DATE_POPUP_WIDTH = 272;
const POPUP_HEIGHT = 340;
const TIME_ROW_HEIGHT = 52;

export function useDateField({ value, onChange, disabled, today, withTime = false, min, max }: DateFieldOptions) {
  const [text, setText] = useState(formatDateField(value, withTime));
  const popupHeight = POPUP_HEIGHT + (withTime ? TIME_ROW_HEIGHT : 0);
  const blocked = (iso: string) => outOfRange(iso, min, max);
  const time = timePart(value) || DEFAULT_TIME;
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const [view, setView] = useState<MonthView>(() => {
    const date = parseIsoDate(value) ?? parseIsoDate(today);
    return { y: date?.y ?? 2000, m: date?.m ?? 0 };
  });
  const boxRef = useRef<HTMLDivElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const open = pos !== null;

  const shown = `${value}|${withTime}`;
  const [shownFor, setShownFor] = useState(shown);
  if (shownFor !== shown) {
    setShownFor(shown);
    setText(formatDateField(value, withTime));
  }

  useEffect(() => {
    if (!open) return;
    const close = () => setPos(null);
    const onDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (boxRef.current?.contains(target) || popupRef.current?.contains(target)) return;
      close();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", close, true);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", close, true);
    };
  }, [open]);

  const show = () => {
    if (disabled || !boxRef.current) return;
    const rect = boxRef.current.getBoundingClientRect();
    const date = parseIsoDate(value) ?? parseIsoDate(today);
    if (date) setView({ y: date.y, m: date.m });
    const below = rect.bottom + 6;
    const above = rect.top - popupHeight - 6;
    setPos({
      top: below + popupHeight > window.innerHeight - 8 && above > 8 ? above : below,
      left: Math.max(8, Math.min(rect.left, window.innerWidth - DATE_POPUP_WIDTH - 8)),
    });
  };

  const close = () => setPos(null);
  const toggle = () => (open ? close() : show());

  const pick = (next: string) => {
    onChange(next);
    setText(formatDateField(next, withTime));
    setPos(null);
  };

  const pickDay = (iso: string) => {
    if (!withTime) return pick(iso);
    const next = `${iso}T${time}`;
    onChange(next);
    setText(formatDateField(next, true));
  };

  const pickTime = (hours: string, minutes: string) => {
    const minDay = min ? datePart(min) : "";
    const base = parseIsoDate(value) ? datePart(value) : minDay && datePart(today) < minDay ? minDay : datePart(today);
    const next = `${base}T${hours}:${minutes}`;
    onChange(next);
    setText(formatDateField(next, true));
  };

  const commit = () => {
    if (!text.trim()) {
      if (value) onChange("");
      return;
    }
    const typed = parseDateField(text, withTime, time);
    const next = typed && !blocked(datePart(typed)) ? typed : null;
    if (next && next !== value) onChange(next);
    setText(formatDateField(next ?? value, withTime));
  };

  return {
    text,
    setText,
    commit,
    open,
    pos,
    show,
    close,
    toggle,
    boxRef,
    popupRef,
    view,
    shift: (delta: number) => setView((v) => shiftMonth(v, delta)),
    days: monthGrid(view),
    time,
    pick,
    pickDay,
    pickTime,
    blocked,
    selectedDay: datePart(value),
    todayDay: datePart(today),
  };
}
