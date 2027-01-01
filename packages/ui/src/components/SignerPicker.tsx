"use client";

import { useId } from "react";
import { useSignerPicker } from "../signer-picker";

export type SignerOption = { name: string; position?: string; positions?: string[] };

// Поле подписанта.
export function SignerPicker<T extends SignerOption>({
  value,
  roster,
  taken,
  disabled,
  keyOf,
  onPick,
  onType,
}: {
  value: string;
  roster: T[];
  taken: string[];
  disabled?: boolean;
  keyOf: (member: T) => string;
  onPick: (member: T) => void;
  onType: (value: string) => void;
}) {
  const { open, setOpen, box, found, isTaken, isSelected } = useSignerPicker({ value, roster, taken });
  const listId = useId();

  return (
    <div className="relative min-w-0" ref={box}>
      <input
        className="field py-[.55rem] pl-[.7rem] pr-[2.2rem] in-[.wb-form]:h-11 in-[.wb-form]:py-2 in-[.wb-form]:pl-3 in-[.wb-form]:text-[.875rem]"
        disabled={disabled}
        value={value}
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-label="Имя подписанта"
        autoComplete="off"
        onChange={(e) => {
          onType(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === "Escape") setOpen(false);
          if (e.key === "ArrowDown") setOpen(true);
        }}
      />
      <button
        type="button"
        className="btn-icon absolute right-[.35rem] top-1/2 -translate-y-1/2 hover:text-accent"
        disabled={disabled}
        title="Показать состав"
        aria-label="Показать состав"
        onClick={() => setOpen((v) => !v)}
      >
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
      {open && !disabled && (
        <div className="absolute left-0 right-0 top-[calc(100%+.35rem)] z-50 max-h-60 overflow-auto rounded-xl border border-rule bg-panel p-1 shadow-panel" role="listbox" id={listId}>
          {found.map((r) => {
            const already = isTaken(r.name);
            const selected = isSelected(r.name);
            const position = r.position || r.positions?.[0];
            return (
              <button
                key={keyOf(r)}
                type="button"
                role="option"
                aria-selected={selected}
                aria-disabled={already || undefined}
                disabled={already}
                className={`grid w-full min-w-0 gap-[.1rem] rounded-lg px-[.55rem] py-[.4rem] text-left text-ink ${already ? "cursor-not-allowed bg-transparent opacity-50" : selected ? "bg-accent-soft" : "hover:bg-inset"}`}
                onClick={() => {
                  onPick(r);
                  setOpen(false);
                }}
              >
                <span className="text-[.88rem] font-semibold [overflow-wrap:anywhere]">{r.name}</span>
                {already ? (
                  <span className="text-[.76rem] text-muted [overflow-wrap:anywhere]">Уже в подписантах</span>
                ) : (
                  position && <span className="text-[.76rem] text-muted [overflow-wrap:anywhere]">{position}</span>
                )}
              </button>
            );
          })}
          {!found.length && <div className="px-[.7rem] py-[.55rem] text-[.82rem] text-muted">Пусто</div>}
        </div>
      )}
    </div>
  );
}
