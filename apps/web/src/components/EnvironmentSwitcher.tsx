import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";

type Environment = { id: string; label: string };

// Выбор окружения.
export function EnvironmentSwitcher({
  environments,
  value,
  onChange,
}: {
  environments: Environment[];
  value: string;
  onChange: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const listId = useId();
  const current = environments.find((env) => env.id === value) ?? environments[0];
  const currentIndex = Math.max(0, environments.findIndex((env) => env.id === value));

  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (!box.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  useEffect(() => {
    if (open) list.current?.focus();
  }, [open]);

  const show = () => {
    setActive(currentIndex);
    setOpen(true);
  };
  const close = (refocus = true) => {
    setOpen(false);
    if (refocus) button.current?.focus();
  };
  const choose = (index: number) => {
    const env = environments[index];
    close();
    if (env && env.id !== value) onChange(env.id);
  };

  const onButtonKey = (event: KeyboardEvent) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      show();
    }
  };

  const onListKey = (event: KeyboardEvent) => {
    const last = environments.length - 1;
    const moves: Record<string, () => number> = {
      ArrowDown: () => Math.min(last, active + 1),
      ArrowUp: () => Math.max(0, active - 1),
      Home: () => 0,
      End: () => last,
    };
    if (moves[event.key]) {
      event.preventDefault();
      setActive(moves[event.key]!());
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      choose(active);
    } else if (event.key === "Escape") {
      event.preventDefault();
      close();
    } else if (event.key === "Tab") {
      close(false);
    }
  };

  return (
    <div ref={box} className="relative mt-2">
      <button
        ref={button}
        type="button"
        onClick={() => (open ? close() : show())}
        onKeyDown={onButtonKey}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-label={`Окружение: ${current?.label ?? ""}`}
        className="env-switch"
      >
        <EnvironmentMark label={current?.label ?? ""} />
        <span className="min-w-0 flex-1">
          <span className="env-switch-caption">Окружение</span>
          <span className="env-switch-value">{current?.label}</span>
        </span>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" className="shrink-0 text-muted" aria-hidden="true">
          <path d="m8 9 4-4 4 4M8 15l4 4 4-4" />
        </svg>
      </button>

      {open && (
        <ul
          ref={list}
          id={listId}
          role="listbox"
          tabIndex={-1}
          aria-label="Окружения"
          aria-activedescendant={`${listId}-${active}`}
          onKeyDown={onListKey}
          className="dropdown-menu env-switch-list"
        >
          {environments.map((env, index) => {
            const selected = env.id === current?.id;
            return (
              <li
                key={env.id}
                id={`${listId}-${index}`}
                role="option"
                aria-selected={selected}
                onMouseEnter={() => setActive(index)}
                onClick={() => choose(index)}
                className={`env-switch-option ${index === active ? "env-switch-option-active" : ""}`}
              >
                <EnvironmentMark label={env.label} />
                <span className="min-w-0 flex-1 truncate">{env.label}</span>
                {selected && (
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round" className="shrink-0 text-ink" aria-hidden="true">
                    <path d="m5 12.5 4.5 4.5L19 7.5" />
                  </svg>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function EnvironmentMark({ label }: { label: string }) {
  const words = label.replace(/[«»"']/g, "").split(/\s+/).filter(Boolean);
  const numbered = label.match(/^Окружение\s+(\d+)$/);
  const text = numbered ? numbered[1] : words.slice(0, 2).map((word) => word[0]!.toUpperCase()).join("") || "·";
  return (
    <span className="env-mark" aria-hidden="true">
      {text}
    </span>
  );
}
