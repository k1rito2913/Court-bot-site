import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";

export interface ComboOption {
  value: string;
  label: string;
  hint?: string;
  color?: string;
  disabled?: boolean;
}

const SNOWFLAKE = /^\d{17,20}$/;

// Поле выбора.
export function ComboField({
  options,
  value,
  onChange,
  placeholder = "Не выбрано",
  allowRawId = true,
  emptyLabel = "Не выбрано",
  disabled,
}: {
  options: ComboOption[];
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  allowRawId?: boolean;
  emptyLabel?: string;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const box = useRef<HTMLDivElement>(null);

  const selected = options.find((o) => o.value === value);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent): void => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase().replace(/^[#@]/, "");
    if (!needle) return options.slice(0, 100);
    return options
      .filter((o) => `${o.label} ${o.hint ?? ""} ${o.value}`.toLowerCase().includes(needle))
      .slice(0, 100);
  }, [options, query]);

  const raw = query.trim();
  const canAcceptRaw = allowRawId && SNOWFLAKE.test(raw) && !options.some((o) => o.value === raw);

  const pick = (next: string): void => {
    onChange(next);
    setQuery("");
    setOpen(false);
  };

  return (
    <div className="relative" ref={box}>
      <button
        type="button"
        disabled={disabled}
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="listbox"
        aria-expanded={open}
        className="field combo"
      >
        {selected?.color && (
          <span aria-hidden className="status-dot-mark" style={{ backgroundColor: `#${selected.color}` }}
          />
        )}
        <span className={`min-w-0 flex-1 truncate ${value ? "text-ink" : "text-faint"}`}>
          {selected?.label ?? (value || placeholder)}
        </span>
        <span aria-hidden className="shrink-0 text-muted">
          ▾
        </span>
      </button>

      {open && (
        <div className="dropdown-menu combo-popup">
          <div className="combo-search">
            <input
              autoFocus
              placeholder="Название или ID"
              aria-label="Поиск или ввод ID"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== "Enter") return;
                if (canAcceptRaw) pick(raw);
                else if (filtered[0]) pick(filtered[0].value);
              }}
            />
          </div>

          <ul role="listbox" className="max-h-60 overflow-y-auto">
            {canAcceptRaw && (
              <Item onSelect={() => pick(raw)} label={`Использовать ID ${raw}`} hint="введён вручную" />
            )}

            {value && (
              <Item onSelect={() => pick("")} label={emptyLabel} hint="сбросить значение" />
            )}

            {filtered.length === 0 && !canAcceptRaw ? (
              <li className="combo-empty">
                Ничего не нашлось. Можно вставить ID — он подойдёт, даже если варианта нет в списке.
              </li>
            ) : (
              filtered.map((option) => (
                <Item
                  key={option.value}
                  onSelect={() => !option.disabled && pick(option.value)}
                  label={option.label}
                  hint={option.hint}
                  color={option.color}
                  selected={option.value === value}
                  disabled={option.disabled}
                />
              ))
            )}
          </ul>
        </div>
      )}
    </div>
  );
}

function Item({
  label,
  hint,
  color,
  selected,
  disabled,
  onSelect,
}: {
  label: string;
  hint?: ReactNode;
  color?: string;
  selected?: boolean;
  disabled?: boolean;
  onSelect: () => void;
}) {
  return (
    <li>
      <button
        type="button"
        disabled={disabled}
        onClick={onSelect}
        className="combo-option"
        data-selected={selected || undefined}
      >
        {color && (
          <span aria-hidden className="status-dot-mark" style={{ backgroundColor: `#${color}` }}
          />
        )}
        <span className="min-w-0 flex-1 truncate">{label}</span>
        {hint && <span className="combo-option-hint">{hint}</span>}
      </button>
    </li>
  );
}

// Мультивыбор.
export function ComboMultiField({
  options,
  value,
  onChange,
  placeholder = "Добавить",
  emptyHint,
}: {
  options: ComboOption[];
  value: string[];
  onChange: (value: string[]) => void;
  placeholder?: string;
  emptyHint?: string;
}) {
  const remove = (id: string): void => onChange(value.filter((v) => v !== id));

  return (
    <div className="flex flex-col">
      <div className="order-2">
        <ComboField
          options={options.filter((o) => !value.includes(o.value))}
          value=""
          placeholder={placeholder}
          emptyLabel={placeholder}
          onChange={(next) => next && onChange([...value, next])}
        />
      </div>
      {value.length > 0 && (
        <div
          className="order-1 mb-2 flex flex-wrap gap-1.5"
          onClick={(event) => {
            if (!(event.target as HTMLElement).closest(".role-chip-x")) event.preventDefault();
          }}
        >
          {value.map((id) => {
            const option = options.find((o) => o.value === id);
            const color = option?.color ? `#${option.color}` : undefined;
            return (
              <span key={id} className="chip" style={color ? ({ "--chip": color } as React.CSSProperties) : undefined}>
                {color && <span aria-hidden className="chip-dot" />}
                <span className="truncate">{option?.label ?? id}</span>
                <button type="button" className="role-chip-x chip-remove" onClick={() => remove(id)} aria-label={`Убрать ${option?.label ?? id}`} title="Убрать">
                  <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" aria-hidden>
                    <path d="M18 6 6 18M6 6l12 12" />
                  </svg>
                </button>
              </span>
            );
          })}
        </div>
      )}

      {value.length === 0 && emptyHint && (
        <p className="order-3 mt-1 caption">{emptyHint}</p>
      )}
    </div>
  );
}
