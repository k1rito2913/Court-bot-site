"use client";

import { createPortal } from "react-dom";
import { MONTHS, WEEKDAYS, hourOptions, minuteOptions } from "../date-field";
import { DATE_POPUP_WIDTH, useDateField } from "../use-date-field";

// Поле даты.
type Props = {
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  today: string;
  label?: string;
  withTime?: boolean;
  min?: string;
  max?: string;
  id?: string;
  compact?: boolean;
  fieldClassName?: string;
  className?: string;
  popupClassName?: string;
};

const TIME_SELECT =
  "field h-8 w-auto appearance-none bg-none px-2 py-0 text-center text-[.82rem] tabular-nums lining-nums hover:bg-inset";

export function DatePicker({ value, onChange, disabled, today, label = "Дата", withTime = false, min, max, id, compact = false, fieldClassName, className = "", popupClassName = "" }: Props) {
  const { text, setText, commit, open, pos, show, toggle, close, boxRef, popupRef, view, shift, days, time, pick, pickDay, pickTime, blocked, selectedDay, todayDay } = useDateField({ value, onChange, disabled, today, withTime, min, max });
  const size = fieldClassName ?? (compact ? "field-compact pr-9" : "field-form py-0 pr-10");

  return (
    <div className={`relative min-w-0 ${className}`} ref={boxRef}>
      <input
        id={id}
        className={`field ${size} tabular-nums lining-nums disabled:opacity-65`}
        disabled={disabled}
        value={text}
        placeholder={withTime ? "дд.мм.гггг чч:мм" : "дд.мм.гггг"}
        inputMode="numeric"
        autoComplete="off"
        aria-label={label}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") commit();
          if (e.key === "ArrowDown" && !open) show();
        }}
      />

      <button
        type="button"
        className="btn-icon absolute right-[.35rem] top-1/2 -translate-y-1/2"
        disabled={disabled}
        title="Открыть календарь"
        aria-label="Открыть календарь"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={toggle}
      >
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
          <rect x="3" y="4.5" width="18" height="16" rx="2.5" />
          <path d="M8 2.5v4M16 2.5v4M3 10h18" />
        </svg>
      </button>

      {pos &&
        createPortal(
          <div
            ref={popupRef}
            role="dialog"
            aria-label="Выбор даты"
            style={{ top: pos.top, left: pos.left, width: DATE_POPUP_WIDTH }}
            className={`fixed z-[300] rounded-xl border border-rule bg-panel p-3 text-ink shadow-panel ${popupClassName}`}
          >
            <div className="mb-2 flex items-center justify-between gap-2 pl-1.5">
              <span className="text-[.88rem] font-semibold">
                {MONTHS[view.m]} <span className="tabular-nums lining-nums text-muted">{view.y}</span>
              </span>

              <span className="flex items-center gap-0.5">
                <button type="button" className="btn-icon" aria-label="Предыдущий месяц" onClick={() => shift(-1)}>
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                    <path d="m15 6-6 6 6 6" />
                  </svg>
                </button>
                <button type="button" className="btn-icon" aria-label="Следующий месяц" onClick={() => shift(1)}>
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                    <path d="m9 6 6 6-6 6" />
                  </svg>
                </button>
              </span>
            </div>

            <div className="grid grid-cols-7 gap-y-0.5 text-center">
              {WEEKDAYS.map((day) => (
                <span key={day} className="pb-1 text-[.7rem] font-semibold text-muted">
                  {day}
                </span>
              ))}

              {days.map((day) => {
                const selected = day.iso === selectedDay;
                const current = day.iso === todayDay;
                return (
                  <button
                    key={day.iso}
                    type="button"
                    aria-pressed={selected}
                    aria-current={current ? "date" : undefined}
                    disabled={blocked(day.iso)}
                    className={[
                      "mx-auto grid size-8 place-items-center rounded-lg text-[.82rem] tabular-nums lining-nums transition-colors disabled:cursor-not-allowed disabled:opacity-25",
                      selected
                        ? "bg-btn font-semibold text-btn-ink"
                        : [
                            "hover:enabled:bg-inset",
                            day.outside ? "text-muted opacity-55" : "text-ink",
                            current && "font-semibold shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--color-accent)_30%,var(--color-rule))]",
                          ]
                            .filter(Boolean)
                            .join(" "),
                    ].join(" ")}
                    onClick={() => pickDay(day.iso)}
                  >
                    {day.day}
                  </button>
                );
              })}
            </div>

            {withTime && (
              <div className="mt-2 flex items-center justify-between gap-2 border-t border-t-rule pl-1.5 pt-2">
                <span className="text-[.82rem] font-semibold text-muted">Время</span>
                <span className="flex items-center gap-1 text-muted">
                  <select className={TIME_SELECT} aria-label="Часы" value={time.slice(0, 2)} onChange={(e) => pickTime(e.target.value, time.slice(3, 5))}>
                    {hourOptions().map((h) => (
                      <option key={h} value={h}>
                        {h}
                      </option>
                    ))}
                  </select>
                  :
                  <select className={TIME_SELECT} aria-label="Минуты" value={time.slice(3, 5)} onChange={(e) => pickTime(time.slice(0, 2), e.target.value)}>
                    {minuteOptions(time.slice(3, 5)).map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </span>
              </div>
            )}

            <div className="mt-2 flex items-center justify-between border-t border-t-rule pt-2">
              <button type="button" className="btn-text" onClick={() => pick("")}>
                Очистить
              </button>
              {withTime ? (
                <button type="button" className="btn-text" onClick={close}>
                  Готово
                </button>
              ) : (
                <button type="button" className="btn-text" disabled={blocked(todayDay)} onClick={() => pick(todayDay)}>
                  Сегодня
                </button>
              )}
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
