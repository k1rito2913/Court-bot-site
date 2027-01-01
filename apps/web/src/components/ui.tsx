import { Fragment, useEffect, useId, useLayoutEffect, useRef, useState, type ComponentPropsWithoutRef, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { MOSCOW_TZ } from "../moscow";
import type { StatusStage } from "../api/types";

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
}) {
  return (
    <header className="page-head">
      <div className="min-w-0">
        <h1 className="page-title">{title}</h1>
        {description && <p className="page-description">{description}</p>}
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </header>
  );
}

export function Panel({
  title,
  description,
  action,
  children,
  flush,
  highlighted,
  ...rest
}: {
  title?: string;
  description?: string;
  action?: ReactNode;
  children: ReactNode;
  flush?: boolean;
  highlighted?: boolean;
} & Omit<ComponentPropsWithoutRef<"section">, "title" | "action" | "children">) {
  return (
    <section
      {...rest}
      className={`card ui-panel ${highlighted ? "ui-panel-highlighted" : ""}`}
    >
      {(title || action) && (
        <header className={`ui-panel-header ${flush ? "ui-panel-header-flush" : ""}`}>
          <div className="min-w-0">
            {title && <h2 className="ui-panel-title">{title}</h2>}
            {description && <p className="ui-panel-description">{description}</p>}
          </div>
          {action}
        </header>
      )}
      <div className={flush ? "" : "ui-panel-body"}>{children}</div>
    </section>
  );
}

// Лента событий.
export const feed = {
  day: "feed-day",
  dayTitle: "feed-day-title",
  list: "feed-list",
  row: "feed-row",
  audit: "feed-row-audit",
  top: "feed-top",
  sub: "feed-sub",
  time: "feed-time",
  summary: "feed-summary",
  side: "feed-side",
  pager: "pager",
  accent: {
    create: "feed-accent-create",
    delete: "feed-accent-delete",
    restore: "feed-accent-restore",
    update: "feed-accent-update",
    warn: "feed-accent-warn",
  } as Record<string, string>,
  accentRestored: "feed-accent-restored",
};

export function Metric({
  label,
  value,
  tone = "default",
}: {
  label: string;
  value: number | string;
  tone?: "default" | "danger" | "success";
}) {
  const toneClass = tone === "danger" ? "metric-danger" : tone === "success" ? "metric-ok" : "";
  return (
    <div className={`card metric ${toneClass}`}>
      <div className="metric-label">{label}</div>
      <div className="metric-value">{value}</div>
    </div>
  );
}

export function StatCard({ label, value, hint }: { label: string; value: number | string; hint?: string }) {
  return (
    <div className="card stat-card">
      <div className="stat-card-label">{label}</div>
      <div className="stat-card-value">{value}</div>
      {hint && <div className="stat-card-hint">{hint}</div>}
    </div>
  );
}

export function LoadingState({ label = "Загрузка…" }: { label?: string }) {
  return (
    <div className="state" role="status" aria-live="polite">
      <span className="state-spinner" aria-hidden />
      <span className="state-text">{label}</span>
    </div>
  );
}

export function EmptyState({
  title,
  hint,
  action,
}: {
  title: string;
  hint?: string;
  action?: ReactNode;
}) {
  return (
    <div className="state">
      <div className="state-title">{title}</div>
      {hint && <p className="state-text">{hint}</p>}
      {action && <div className="mt-3">{action}</div>}
    </div>
  );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const message = error instanceof Error ? error.message : "Неизвестная ошибка";

  return (
    <div className="state state-error" role="alert">
      <div className="state-title">Не удалось загрузить данные</div>
      <p className="state-text">{message}</p>
      {onRetry && (
        <button type="button" onClick={onRetry} className="btn btn-secondary mt-3">
          Повторить
        </button>
      )}
    </div>
  );
}

const BUTTON_STYLES = {
  default: "btn-secondary",
  primary: "btn-primary",
  danger: "btn-danger",
  ghost: "btn-ghost",
} as const;

export function Button({
  children,
  onClick,
  variant = "default",
  type = "button",
  disabled,
  title,
  size = "md",
}: {
  children: ReactNode;
  onClick?: () => void;
  variant?: keyof typeof BUTTON_STYLES;
  type?: "button" | "submit";
  disabled?: boolean;
  title?: string;
  size?: "sm" | "md";
}) {
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      title={title}
      className={`btn ${size === "sm" ? "btn-compact" : ""} ${BUTTON_STYLES[variant]}`}
    >
      {children}
    </button>
  );
}

export function SegmentedControl<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <div className="segmented">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          onClick={() => onChange(option.value)}
          aria-pressed={value === option.value}
          className="segmented-option"
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

// Полоса фильтров.
export function FilterBar({ children }: { children: ReactNode }) {
  return (
    <div className="filter-bar"
    >
      {children}
    </div>
  );
}

export function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div className="block">
      <span className="label">{label}</span>
      {children}
      {hint && <span className="form-hint">{hint}</span>}
    </div>
  );
}

export function Checkbox({
  checked,
  onChange,
  label,
  hint,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
  label: string;
  hint?: string;
}) {
  return (
    <div className="check-row">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span className="min-w-0">
        <span className="check-label">{label}</span>
        {hint && <span className="check-hint">{hint}</span>}
      </span>
    </div>
  );
}

const LABEL_COLORS: Array<[hex: string, name: string]> = [
  ["5865F2", "Индиго"],
  ["3B82F6", "Синий"],
  ["06B6D4", "Бирюзовый"],
  ["329551", "Зелёный"],
  ["EAB308", "Жёлтый"],
  ["FB923C", "Оранжевый"],
  ["F87171", "Красный"],
  ["EC4899", "Розовый"],
  ["A855F7", "Фиолетовый"],
  ["8A8A88", "Серый"],
];

// Выбор цвета метки.
export function ColorField({
  label,
  value,
  onChange,
  preview,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  preview?: ReactNode;
}) {
  const id = useId();
  const current = value.toUpperCase();

  const [draft, setDraft] = useState(current);
  const [draftFor, setDraftFor] = useState(current);
  if (draftFor !== current) {
    setDraftFor(current);
    setDraft(current);
  }

  const type = (raw: string): void => {
    const hex = raw.replace(/[^0-9a-f]/gi, "").slice(0, 6).toUpperCase();
    setDraft(hex);
    if (hex.length === 6) onChange(hex);
  };

  const settle = (): void => {
    if (draft.length === 3) onChange([...draft].map((c) => c + c).join(""));
    else if (draft.length !== 6) setDraft(current);
  };

  return (
    <div role="group" aria-labelledby={`${id}-label`}>
      <span id={`${id}-label`} className="label">
        {label}
      </span>

      <div className="color-field">
        <div className="flex flex-wrap gap-0.5">
          {LABEL_COLORS.map(([hex, name]) => (
            <button
              key={hex}
              type="button"
              title={name}
              aria-label={name}
              aria-pressed={hex === current}
              className="color-swatch"
              onClick={() => onChange(hex)}
            >
              <span aria-hidden style={{ backgroundColor: `#${hex}` }} />
            </button>
          ))}
        </div>

        <div className="color-field-custom">
          <div className="color-field-hex">
            <span
              className="color-field-sample"
              style={{ backgroundColor: `#${current}` }}
              title="Выбрать свой цвет"
            >
              <input
                type="color"
                aria-label="Выбрать свой цвет"
                className="color-field-picker"
                value={`#${current.toLowerCase()}`}
                onChange={(e) => onChange(e.target.value.replace("#", "").toUpperCase())}
              />
            </span>
            <span aria-hidden className="color-field-hash">
              #
            </span>
            <input
              type="text"
              aria-label="HEX-код цвета"
              spellCheck={false}
              autoComplete="off"
              maxLength={7}
              className="color-field-input"
              value={draft}
              onChange={(e) => type(e.target.value)}
              onBlur={settle}
            />
          </div>

          {preview && (
            <span className="color-field-preview">
              <span aria-hidden>→</span>
              <span className="color-field-preview-value">{preview}</span>
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

export function Modal({
  open,
  title,
  description,
  onClose,
  children,
  footer,
  size = "md",
  icon,
}: {
  open: boolean;
  title: string;
  description?: string;
  onClose: () => void;
  children?: ReactNode;
  footer?: ReactNode;
  size?: "md" | "lg";
  icon?: ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${size === "lg" ? "modal-lg" : ""}`} role="dialog" aria-modal="true" aria-label={title}>
        {icon ? (
          <div className="modal-header">
            {icon}
            <h3 className="modal-title">{title}</h3>
          </div>
        ) : (
          <h3 className="modal-title">{title}</h3>
        )}
        {description && <p className="modal-description">{description}</p>}
        {children && <div className="modal-body">{children}</div>}
        {footer && <div className="modal-actions">{footer}</div>}
      </div>
    </div>
  );
}

function WarningIcon() {
  return (
    <span className="modal-icon modal-icon-danger" aria-hidden>
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0zM12 9v4M12 17h.01" />
      </svg>
    </span>
  );
}

// Подтверждение действия.
export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = "Удалить",
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  description?: string;
  confirmLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <Modal
      open={open}
      title={title}
      description={description}
      icon={<WarningIcon />}
      onClose={onCancel}
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onCancel}>
            Отмена
          </button>
          <button type="button" className="btn btn-danger" onClick={onConfirm}>
            {confirmLabel}
          </button>
        </>
      }
    />
  );
}

// Значок этапа статуса.
const STAGE_ICONS: Record<StatusStage, { d: string; color: string }> = {
  NEW: { d: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 12h.01", color: "#8b8cf8" },
  IN_PROGRESS: { d: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2", color: "#e3b341" },
  DONE: { d: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM8.5 12.5l2.5 2.5 4.5-5", color: "var(--color-ok)" },
};

export function StageIcon({ stage }: { stage: StatusStage }) {
  const icon = STAGE_ICONS[stage] ?? STAGE_ICONS.IN_PROGRESS;
  return (
    <svg className="shrink-0" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke={icon.color} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={icon.d} />
    </svg>
  );
}

export function StatusDot({ name, stage }: { name: string; color?: string; stage?: StatusStage | null }) {
  return (
    <span className="status-dot">
      <StageIcon stage={stage ?? "IN_PROGRESS"} />
      {name}
    </span>
  );
}

// group — подпись над пунктами, она выводится, когда группа сменилась.
export type MenuOption<T extends string> = { value: T; label: ReactNode; hint?: string; group?: string };

// Выпадающее меню через портал, как статус в «Составе».
export function MenuSelect<T extends string>({
  value,
  options,
  onChange,
  label,
  children,
  className = "cell-button text-ink",
  disabled,
}: {
  value: T;
  options: MenuOption<T>[];
  onChange: (value: T) => void;
  label: string;
  children: ReactNode;
  className?: string;
  disabled?: boolean;
}) {
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  const [top, setTop] = useState(0);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const open = anchor !== null;

  useEffect(() => {
    if (!open) return;
    const close = () => setAnchor(null);
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (buttonRef.current?.contains(target) || listRef.current?.contains(target)) return;
      close();
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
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

  // Если снизу не влезает — открываем вверх.
  useLayoutEffect(() => {
    if (!anchor || !listRef.current) return;
    const height = listRef.current.offsetHeight;
    const below = anchor.bottom + 6;
    setTop(below + height > window.innerHeight - 8 && anchor.top - 6 - height > 8 ? anchor.top - 6 - height : below);
  }, [anchor]);

  const toggle = () => {
    if (open || !buttonRef.current) return setAnchor(null);
    setAnchor(buttonRef.current.getBoundingClientRect());
  };

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={label}
        disabled={disabled}
        onClick={toggle}
        className={className}
      >
        {children}
      </button>

      {open &&
        createPortal(
          <div
            ref={listRef}
            role="listbox"
            aria-label={label}
            style={{ top, left: anchor.left }}
            className="dropdown-menu status-menu"
          >
            {options.map((option, index) => (
              <Fragment key={option.value}>
                {option.group && option.group !== options[index - 1]?.group && (
                  <div className="px-[.7rem] pb-1 pt-2 text-[.75rem] text-faint first:pt-1" role="presentation">
                    {option.group}
                  </div>
                )}
                <button
                  type="button"
                  role="option"
                  aria-selected={option.value === value}
                  onClick={() => {
                    setAnchor(null);
                    if (option.value !== value) onChange(option.value);
                  }}
                  className="status-menu-option"
                >
                  <span className="flex-1">{option.label}</span>
                  {option.hint && <span className="text-xs text-muted">{option.hint}</span>}
                  <span className="status-menu-check" aria-hidden>
                    {option.value === value ? "✓" : ""}
                  </span>
                </button>
              </Fragment>
            ))}
          </div>,
          document.body,
        )}
    </>
  );
}

const PAGER_ICONS = {
  first: "M11 17l-5-5 5-5M18 17l-5-5 5-5",
  prev: "M15 18l-6-6 6-6",
  next: "M9 18l6-6-6-6",
  last: "M13 17l5-5-5-5M6 17l5-5-5-5",
};

// Панель страниц под таблицей.
export function Pagination({
  page,
  pages,
  perPage,
  perPageOptions = [10, 20, 50, 100, 200],
  onPage,
  onPerPage,
}: {
  page: number;
  pages: number;
  perPage: number;
  perPageOptions?: number[];
  onPage: (page: number) => void;
  onPerPage: (perPage: number) => void;
}) {
  const nav = (key: keyof typeof PAGER_ICONS, target: number, title: string, disabled: boolean) => (
    <button
      type="button"
      className="btn-icon-box size-8"
      title={title}
      aria-label={title}
      disabled={disabled}
      onClick={() => onPage(target)}
    >
      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d={PAGER_ICONS[key]} />
      </svg>
    </button>
  );

  return (
    <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-center gap-2 text-sm text-muted">
        Записей на странице
        <MenuSelect
          value={String(perPage)}
          label="Записей на странице"
          options={perPageOptions.map((n) => ({ value: String(n), label: n }))}
          onChange={(v) => onPerPage(Number(v))}
          className="cell-button ml-0! border border-rule text-ink"
        >
          {perPage}
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-muted" aria-hidden>
            <path d="M6 9l6 6 6-6" />
          </svg>
        </MenuSelect>
      </div>
      <div className="flex items-center gap-2">
        <span className="mr-1 text-sm text-muted">Страница {page} из {pages}</span>
        {nav("first", 1, "Первая страница", page <= 1)}
        {nav("prev", page - 1, "Предыдущая страница", page <= 1)}
        {nav("next", page + 1, "Следующая страница", page >= pages)}
        {nav("last", pages, "Последняя страница", page >= pages)}
      </div>
    </div>
  );
}

export function Tag({
  children,
  tone = "neutral",
}: {
  children: ReactNode;
  tone?: "neutral" | "ok" | "warn" | "danger" | "seal";
}) {
  const styles = {
    neutral: "tone-neutral",
    ok: "tone-ok",
    warn: "tone-warn",
    danger: "tone-danger",
    seal: "tone-accent",
  }[tone];

  return (
    <span className={`badge ${styles}`}>
      {children}
    </span>
  );
}

export type Column = string | null | { label: string; align?: "right"; compact?: boolean };

export function Table({ head, children }: { head: Column[]; children: ReactNode }) {
  return (
    <div className="data-table-scroll">
      <table className="data-table">
        <thead>
          <tr className="data-table-head">
            {head.map((column, i) => {
              const { label, align, compact } =
                typeof column === "object" && column ? column : { label: column };

              return (
                <th
                  key={label ?? `col-${i}`}
                  scope="col"
                  className={`data-table-th ${align === "right" ? "text-right" : ""} ${compact ? "w-px whitespace-nowrap" : ""}`}
                >
                  {label}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody className="data-table-body">{children}</tbody>
      </table>
    </div>
  );
}

// Клик по строке не срабатывает на кнопках, ссылках, полях и меню в портале.
export function Row({ children, onClick }: { children: ReactNode; onClick?: (e: ReactMouseEvent) => void }) {
  return (
    <tr
      className={`data-table-row ${onClick ? "cursor-pointer" : ""}`}
      onClick={
        onClick &&
        ((e) => {
          const target = e.target as Element;
          if (!e.currentTarget.contains(target)) return;
          if (target.closest("a, button, input, select, textarea, label")) return;
          if (window.getSelection()?.toString()) return;
          onClick(e);
        })
      }
    >
      {children}
    </tr>
  );
}

export const Cell = ({
  children,
  muted,
  nowrap,
  align,
}: {
  children?: ReactNode;
  muted?: boolean;
  nowrap?: boolean;
  align?: "right";
}) => (
  <td
    className={`data-table-cell ${muted ? "data-table-cell-muted" : ""} ${nowrap ? "whitespace-nowrap" : ""} ${align === "right" ? "text-right" : ""}`}
  >
    {children}
  </td>
);

// Обращения судьи.
export function JudgeCaseList({
  title,
  cases,
  withDates,
}: {
  title: string;
  cases: { id: string; title: string; url: string; status: string; statusColor: string; decidedAt: string | null }[];
  empty: string;
  withDates?: boolean;
}) {
  return (
    <div className="min-w-0">
      <p className="case-list-title">
        {title} <span className="case-list-count">({cases.length})</span>
      </p>
      {cases.length === 0 ? (
        <p className="text-muted"></p>
      ) : (
        <ul className="space-y-1.5">
          {cases.map((item) => (
            <li key={item.id} className="min-w-0">
              <a
                href={item.url}
                target="_blank"
                rel="noreferrer"
                className="case-list-link"
              >
                {item.title}
              </a>
              <span className="case-list-meta">
                <StatusDot name={item.status} color={item.statusColor} />
                {withDates && item.decidedAt && <span>{formatDate(item.decidedAt)}</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function formatDate(value: string | null | undefined): string {
  if (!value) return "—";

  return new Date(value).toLocaleString("ru-RU", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: MOSCOW_TZ,
  });
}

// Длительность по-русски.
export function formatDuration(minutes: number): string {
  if (minutes < 60) return `${minutes} ${plural(minutes, "минуту", "минуты", "минут")}`;

  if (minutes % 1440 === 0) {
    const days = minutes / 1440;
    if (days % 7 === 0) {
      const weeks = days / 7;
      return `${weeks} ${plural(weeks, "неделю", "недели", "недель")}`;
    }
    return `${days} ${plural(days, "день", "дня", "дней")}`;
  }

  const hours = Math.round(minutes / 60);
  return `${hours} ${plural(hours, "час", "часа", "часов")}`;
}

export function formatRemaining(until: string): string {
  const minutes = Math.round((new Date(until).getTime() - Date.now()) / 60_000);
  return minutes <= 0 ? "срок вышел" : formatDuration(minutes);
}

function plural(value: number, one: string, few: string, many: string): string {
  const mod100 = Math.abs(value) % 100;
  const mod10 = mod100 % 10;
  if (mod100 >= 11 && mod100 <= 14) return many;
  if (mod10 === 1) return one;
  if (mod10 >= 2 && mod10 <= 4) return few;
  return many;
}

// Переключатель вкл/выкл.
export function Switch({ checked, label, onChange }: { checked: boolean; label: string; onChange: (checked: boolean) => void }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} className="switch" onClick={() => onChange(!checked)}>
      <span aria-hidden />
    </button>
  );
}
