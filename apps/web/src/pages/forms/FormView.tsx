import { useId, useRef, useState, type ReactNode } from "react";
import { ICONS, Icon } from "./parts";
import { LIMITS, uploadUrl, type AnswerValue, type FormField } from "./model";

export type Answers = Record<string, AnswerValue>;

// Форма глазами заполняющего. Без onChange — предпросмотр: поля видны, но не правятся.
export function FormView({
  fields,
  answers = {},
  errors = {},
  onChange,
  onUpload,
}: {
  fields: FormField[];
  answers?: Answers;
  errors?: Record<string, string>;
  onChange?: (fieldId: string, value: AnswerValue) => void;
  // Загружает изображение и возвращает его идентификатор.
  onUpload?: (file: File) => Promise<string>;
}) {
  // Нумеруются только вопросы: информационные блоки в счёт не идут.
  let number = 0;
  return (
    <div className="flex flex-col gap-2.5">
      {fields.map((field) =>
        field.type === "info" ? (
          <InfoBlock key={field.id} field={field} />
        ) : (
          <Question
            key={field.id}
            field={field}
            number={++number}
            value={answers[field.id] ?? null}
            error={errors[field.id]}
            onChange={onChange ? (value) => onChange(field.id, value) : undefined}
            onUpload={onUpload}
          />
        ),
      )}
    </div>
  );
}

// Карточка элемента: значок или номер слева, содержимое с отступом.
function Card({ mark, invalid, label, children }: { mark: ReactNode; invalid?: boolean; label: string; children: ReactNode }) {
  return (
    <section className={`card px-5 py-5 max-[480px]:px-4 ${invalid ? "border-danger" : ""}`} aria-label={label}>
      <div className="flex items-start gap-3">
        <span className="mt-px shrink-0">{mark}</span>
        <div className="min-w-0 flex-1">{children}</div>
      </div>
    </section>
  );
}

// Информационный блок: вместо номера значок, текст без поля ответа.
function InfoBlock({ field }: { field: FormField }) {
  return (
    <Card label="Информация" mark={<span className="grid size-5 place-items-center text-info"><Icon d={ICONS.info} size={18} /></span>}>
      <div role="note">
        {field.label && <p className="m-0 text-[.9375rem] font-semibold text-ink [overflow-wrap:anywhere]">{field.label}</p>}
        {field.description && <p className={`doc-text m-0 text-muted ${field.label ? "mt-1.5" : ""}`}>{field.description}</p>}
      </div>
    </Card>
  );
}

// Поле внутри карточки — на мягком фоне, как в примере.
const FIELD_CLASS = "bg-inset";

function Question({
  field,
  number,
  value,
  error,
  onChange,
  onUpload,
}: {
  field: FormField;
  number: number;
  value: AnswerValue;
  error?: string;
  onChange?: (value: AnswerValue) => void;
  onUpload?: (file: File) => Promise<string>;
}) {
  const id = useId();
  const readOnly = !onChange;
  const text = typeof value === "string" || typeof value === "number" ? String(value) : "";
  const describedBy = [field.description ? `${id}-hint` : null, error ? `${id}-error` : null].filter(Boolean).join(" ") || undefined;
  const grouped = field.type === "select" || field.type === "multiselect" || field.type === "image";
  const placeholder = field.placeholder || undefined;

  const control = () => {
    switch (field.type) {
      case "short":
        return (
          <input
            id={id}
            className={FIELD_CLASS}
            maxLength={LIMITS.short}
            placeholder={placeholder}
            value={text}
            disabled={readOnly}
            aria-invalid={Boolean(error)}
            aria-describedby={describedBy}
            onChange={(e) => onChange?.(e.target.value)}
          />
        );
      case "long":
        return (
          <textarea
            id={id}
            className={`${FIELD_CLASS} min-h-24`}
            rows={4}
            maxLength={LIMITS.long}
            placeholder={placeholder}
            value={text}
            disabled={readOnly}
            aria-invalid={Boolean(error)}
            aria-describedby={describedBy}
            onChange={(e) => onChange?.(e.target.value)}
          />
        );
      case "number":
        return (
          <input
            id={id}
            className={`${FIELD_CLASS} max-w-56`}
            inputMode="decimal"
            autoComplete="off"
            placeholder={placeholder ?? "0"}
            value={text}
            disabled={readOnly}
            aria-invalid={Boolean(error)}
            aria-describedby={describedBy}
            onChange={(e) => onChange?.(e.target.value.replace(/[^\d.,\-−]/g, "").replace("−", "-").slice(0, 20))}
          />
        );
      case "select":
        return field.options.length > 7 ? (
          <select id={id} className={`${FIELD_CLASS} max-w-md`} value={text} disabled={readOnly} aria-describedby={describedBy} onChange={(e) => onChange?.(e.target.value || null)}>
            <option value="">Не выбрано</option>
            {field.options.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
        ) : (
          <div className="flex flex-col gap-1.5" role="radiogroup" aria-labelledby={`${id}-label`} aria-describedby={describedBy}>
            {field.options.map((option) => (
              <Choice key={option} checked={value === option} readOnly={readOnly}>
                <input type="radio" className="size-[.9375rem] shrink-0 accent-ink" name={id} checked={value === option} disabled={readOnly} onChange={() => onChange?.(option)} />
                {option}
              </Choice>
            ))}
          </div>
        );
      case "multiselect": {
        const picked = Array.isArray(value) ? value : [];
        return (
          <div className="flex flex-col gap-1.5" role="group" aria-labelledby={`${id}-label`} aria-describedby={describedBy}>
            {field.options.map((option) => (
              <Choice key={option} checked={picked.includes(option)} readOnly={readOnly}>
                <input
                  type="checkbox"
                  className="shrink-0"
                  checked={picked.includes(option)}
                  disabled={readOnly}
                  onChange={(e) => onChange?.(e.target.checked ? [...picked, option] : picked.filter((item) => item !== option))}
                />
                {option}
              </Choice>
            ))}
          </div>
        );
      }
      case "image":
        return <ImageInput value={typeof value === "string" ? value : null} label={field.label} disabled={readOnly} onChange={onChange} onUpload={onUpload} />;
      default:
        return null;
    }
  };

  return (
    <Card
      label={`Вопрос ${number}`}
      invalid={Boolean(error)}
      mark={
        <span className="grid size-5 place-items-center rounded-full border border-rule-strong text-[.6875rem] font-medium text-faint tabular-nums" aria-hidden>
          {number}
        </span>
      }
    >
      <label id={`${id}-label`} htmlFor={grouped ? undefined : id} className="m-0 block text-[.9375rem] font-semibold text-ink [overflow-wrap:anywhere]">
        {field.label || "Без названия"}
      </label>
      {field.description && (
        <p id={`${id}-hint`} className="doc-text m-0 mt-1 text-[.8125rem] text-faint">
          {field.description}
        </p>
      )}
      <div className="mt-3.5">{control()}</div>
      {error && (
        <p id={`${id}-error`} className="m-0 mt-2 text-[.8125rem] font-medium text-danger" role="alert">
          {error}
        </p>
      )}
    </Card>
  );
}

// Вариант ответа — плашка на всю строку, выбранная подсвечена.
function Choice({ checked, readOnly, children }: { checked: boolean; readOnly: boolean; children: ReactNode }) {
  return (
    <label
      className={`flex w-full max-w-md items-center gap-2.5 rounded-lg border px-3 py-2.5 text-ink transition-colors [overflow-wrap:anywhere] ${
        checked ? "border-rule-strong bg-elevated" : "border-transparent bg-inset"
      } ${readOnly ? "" : "cursor-pointer hover:bg-elevated"}`}
    >
      {children}
    </label>
  );
}

const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"];

function ImageInput({
  value,
  label,
  disabled,
  onChange,
  onUpload,
}: {
  value: string | null;
  label: string;
  disabled: boolean;
  onChange?: (value: AnswerValue) => void;
  onUpload?: (file: File) => Promise<string>;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const pick = async (file: File | undefined): Promise<void> => {
    if (!file || !onUpload || !onChange) return;
    setProblem(null);
    if (!IMAGE_TYPES.includes(file.type)) return setProblem("Подойдёт PNG, JPEG, WebP или GIF");
    if (file.size > LIMITS.imageBytes) return setProblem("Размер изображения не должен превышать 5 МБ");
    setBusy(true);
    try {
      onChange(await onUpload(file));
    } catch (err) {
      setProblem(err instanceof Error ? err.message : "Не удалось загрузить изображение");
    } finally {
      setBusy(false);
    }
  };

  if (value) {
    return (
      <div className="flex flex-wrap items-end gap-3">
        <a href={uploadUrl(value)} target="_blank" rel="noreferrer" title="Открыть в полном размере">
          <img src={uploadUrl(value)} alt={`Изображение: ${label}`} className="max-h-56 min-h-16 min-w-16 max-w-full rounded-lg border border-rule bg-inset object-contain" />
        </a>
        {!disabled && (
          <button type="button" className="btn btn-secondary btn-compact" onClick={() => onChange?.(null)}>
            Убрать
          </button>
        )}
      </div>
    );
  }

  return (
    <div>
      <input
        ref={input}
        type="file"
        accept={IMAGE_TYPES.join(",")}
        className="hidden"
        tabIndex={-1}
        onChange={(e) => {
          void pick(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
      <button
        type="button"
        disabled={disabled || busy}
        onClick={() => input.current?.click()}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          void pick(e.dataTransfer.files?.[0]);
        }}
        className="flex w-full max-w-md cursor-pointer items-center gap-3 rounded-[10px] border border-dashed border-rule-strong bg-inset px-4 py-3.5 text-left text-muted transition-colors hover:bg-elevated hover:text-ink disabled:cursor-not-allowed disabled:opacity-60"
      >
        <Icon d={ICONS.image} size={20} />
        <span className="min-w-0">
          <span className="block font-medium text-ink">{busy ? "Загружаем…" : "Прикрепить изображение"}</span>
          <span className="caption block">PNG, JPEG, WebP или GIF до 5 МБ</span>
        </span>
      </button>
      {problem && (
        <p className="m-0 mt-1.5 text-[.8125rem] font-medium text-danger" role="alert">
          {problem}
        </p>
      )}
    </div>
  );
}
