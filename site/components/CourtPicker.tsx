"use client";

import { SELECTABLE_COURT_BODIES, type CourtBodyId } from "@/lib/warrants";

// Выбор суда.
export default function CourtPicker({
  id,
  label = "Суд",
  value,
  onChange,
}: {
  id: string;
  label?: string;
  value: CourtBodyId;
  onChange: (value: CourtBodyId) => void;
}) {
  return (
    <div>
      <div id={`${id}-label`} className="mb-[.32rem] block text-[.8rem] font-semibold text-muted">
        {label}
      </div>
      <div
        role="radiogroup"
        aria-labelledby={`${id}-label`}
        className="grid grid-cols-3 gap-1 rounded-[10px] border border-rule bg-inset p-1 max-[520px]:grid-cols-1"
      >
        {SELECTABLE_COURT_BODIES.map((court) => {
          const selected = court.id === value;
          return (
            <button
              key={court.id}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => onChange(court.id)}
              className={`flex min-w-0 items-center justify-center gap-2 rounded-[7px] px-3 py-[.5rem] text-[.85rem] transition-colors ${
                selected
                  ? "bg-panel font-[650] text-ink shadow-[0_1px_2px_rgba(0,0,0,.25),0_0_0_1px_var(--color-rule)]"
                  : "font-medium text-muted hover:bg-[color-mix(in_srgb,var(--color-panel)_55%,transparent)] hover:text-ink"
              }`}
            >
              <span
                aria-hidden
                className={`grid h-[1.05rem] w-[1.05rem] flex-none place-items-center rounded-full border-2 ${
                  selected ? "border-accent" : "border-rule"
                }`}
              >
                {selected && <span className="h-[.45rem] w-[.45rem] rounded-full bg-accent" />}
              </span>
              <span className="truncate">{court.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
