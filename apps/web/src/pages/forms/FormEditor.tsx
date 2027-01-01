import { useState, type HTMLAttributes } from "react";
import { SortHandle, useSortable } from "../../components/Sortable";
import { EmptyState, Switch } from "../../components/ui";
import { ICONS, Icon } from "./parts";
import { FIELD_TYPES, LIMITS, fieldProblem, fieldType, hasPlaceholder, isChoice, newField, newFieldId, retypeField, type FormField, type FormFieldType } from "./model";

// Редактор: вопросы и информационные блоки, порядок, обязательность, варианты.
export function FormEditor({ fields, onChange }: { fields: FormField[]; onChange: (fields: FormField[]) => void }) {
  const [focusId, setFocusId] = useState<string | null>(null);
  const byId = new Map(fields.map((field) => [field.id, field]));
  const sort = useSortable({
    groups: [{ id: "fields", items: fields.map((field) => field.id) }],
    onReorder: ([group]) => onChange((group?.items ?? []).flatMap((id) => byId.get(id) ?? [])),
  });
  // Порядок с учётом перетаскивания: номера вопросов меняются вместе с ним.
  const ordered = (sort.groups[0]?.items ?? []).flatMap((id) => byId.get(id) ?? []);

  const update = (id: string, patch: Partial<FormField>) => onChange(fields.map((field) => (field.id === id ? { ...field, ...patch } : field)));
  const remove = (id: string) => onChange(fields.filter((field) => field.id !== id));

  const add = (type: FormFieldType) => {
    const field = newField(type);
    setFocusId(field.id);
    onChange([...fields, field]);
  };

  const duplicate = (id: string) => {
    const index = fields.findIndex((field) => field.id === id);
    if (index < 0) return;
    const copy = { ...fields[index]!, id: newFieldId(), options: [...fields[index]!.options] };
    const next = [...fields];
    next.splice(index + 1, 0, copy);
    setFocusId(copy.id);
    onChange(next);
  };

  // Нумеруются только вопросы: информационные блоки в счёт не идут.
  const numbers = ordered.map((field, index) => (field.type === "info" ? null : ordered.slice(0, index + 1).filter((item) => item.type !== "info").length));

  return (
    <div className="mx-auto flex w-full max-w-8xl flex-col gap-3">
      {fields.length === 0 && (
        <section className="card">
          <EmptyState title="В форме пока нет вопросов" hint="Выберите ниже, с чего начать: вопрос нужного вида или информационный блок с пояснением" />
        </section>
      )}

      {ordered.map((field, index) => (
        <FieldCard
          key={field.id}
          field={field}
          number={numbers[index] ?? null}
          autoFocus={field.id === focusId}
          onFocused={() => setFocusId(null)}
          sortItem={sort.itemProps(field.id)}
          sortHandle={sort.handleProps(field.id)}
          onChange={(patch) => update(field.id, patch)}
          onRemove={() => remove(field.id)}
          onDuplicate={() => duplicate(field.id)}
        />
      ))}

      <section className="card p-4">
        <p className="caption m-0 mb-2.5">Добавить элемент</p>
        <div className="flex flex-wrap gap-2">
          {FIELD_TYPES.map((type) => (
            <button key={type.value} type="button" className="btn btn-secondary" onClick={() => add(type.value)}>
              <span className="text-muted">
                <Icon d={type.icon} size={15} />
              </span>
              {type.label}
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}

function FieldCard({
  field,
  number,
  autoFocus,
  onFocused,
  sortItem,
  sortHandle,
  onChange,
  onRemove,
  onDuplicate,
}: {
  field: FormField;
  number: number | null;
  autoFocus: boolean;
  onFocused: () => void;
  sortItem: ReturnType<ReturnType<typeof useSortable>["itemProps"]>;
  sortHandle: HTMLAttributes<HTMLSpanElement>;
  onChange: (patch: Partial<FormField>) => void;
  onRemove: () => void;
  onDuplicate: () => void;
}) {
  const info = field.type === "info";
  const type = fieldType(field.type);
  // Ошибку показываем, когда из элемента ушли: пока его заполняют, ругаться рано.
  const [left, setLeft] = useState(false);
  const problem = left ? fieldProblem(field) : null;

  return (
    <section
      {...sortItem}
      className={`card p-4 ${info ? "border-l-[3px] border-l-info bg-inset" : ""} ${problem ? "border-danger!" : ""}`}
      aria-label={info ? "Информационный блок" : `Вопрос ${number}`}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setLeft(true);
      }}
    >
      <header className="flex flex-wrap items-center gap-x-2 gap-y-2">
        <SortHandle {...sortHandle} />
        <span className="flex items-center gap-1.5 text-muted">
          <Icon d={type.icon} size={15} />
          <span className="caption whitespace-nowrap">{info ? "Блок" : `Вопрос ${number}`}</span>
        </span>
        <select className="field-compact w-auto max-w-full" aria-label="Тип элемента" value={field.type} onChange={(e) => onChange(retypeField(field, e.target.value as FormFieldType))}>
          {FIELD_TYPES.map((item) => (
            <option key={item.value} value={item.value}>
              {item.label}
            </option>
          ))}
        </select>

        <span className="ml-auto flex items-center gap-0.5">
          {!info && (
            <span className="mr-2 flex items-center gap-2">
              <span className="caption" aria-hidden>
                Обязательный
              </span>
              <Switch checked={field.required} label="Обязательный вопрос" onChange={(required) => onChange({ required })} />
            </span>
          )}
          <button type="button" className="btn-icon" title="Дублировать" aria-label="Дублировать" onClick={onDuplicate}>
            <Icon d={ICONS.duplicate} />
          </button>
          <button type="button" className="btn-icon hover:text-danger!" title="Удалить" aria-label="Удалить элемент" onClick={onRemove}>
            <Icon d={ICONS.trash} />
          </button>
        </span>
      </header>

      <div className="mt-3 flex flex-col gap-2.5">
        <input
          className="font-semibold"
          aria-label={info ? "Заголовок блока" : "Текст вопроса"}
          placeholder={info ? "Заголовок (необязательно)" : "Текст вопроса"}
          maxLength={LIMITS.label}
          autoFocus={autoFocus}
          // Готовый текст нового элемента выделен: начал печатать — он заменился.
          onFocus={(e) => {
            if (!autoFocus) return;
            e.currentTarget.select();
            onFocused();
          }}
          value={field.label}
          onChange={(e) => onChange({ label: e.target.value })}
        />
        <textarea
          className={info ? "" : "min-h-[2.375rem]"}
          rows={info ? 3 : 1}
          aria-label={info ? "Текст блока" : "Описание вопроса"}
          placeholder={info ? "Текст: описание, инструкция, подсказка или предупреждение" : "Описание или подсказка (необязательно)"}
          maxLength={LIMITS.description}
          value={field.description}
          onChange={(e) => onChange({ description: e.target.value })}
        />

        {hasPlaceholder(field.type) && (
          <input
            aria-label="Подсказка в поле"
            placeholder="Подсказка в поле, например «Kirito Polarizede» (необязательно)"
            maxLength={LIMITS.placeholder}
            value={field.placeholder ?? ""}
            onChange={(e) => onChange({ placeholder: e.target.value })}
          />
        )}

        {isChoice(field.type) && <OptionsEditor multiple={field.type === "multiselect"} options={field.options} onChange={(options) => onChange({ options })} />}

        {problem && (
          <p className="m-0 text-[.8125rem] font-medium text-danger" role="alert">
            {problem}
          </p>
        )}
      </div>
    </section>
  );
}

function OptionsEditor({ multiple, options, onChange }: { multiple: boolean; options: string[]; onChange: (options: string[]) => void }) {
  const [focusId, setFocusId] = useState<string | null>(null);
  const full = options.length >= LIMITS.options;

  // У вариантов нет своих идентификаторов, а тексты могут совпадать: строкам нужны постоянные ключи.
  const [ids, setIds] = useState<string[]>(() => options.map(() => newFieldId()));
  let rowIds = ids;
  if (ids.length !== options.length) {
    rowIds = options.map((_, index) => ids[index] ?? newFieldId());
    setIds(rowIds);
  }

  const sort = useSortable({
    groups: [{ id: "options", items: rowIds }],
    onReorder: ([group]) => {
      const order = group?.items ?? rowIds;
      onChange(order.map((id) => options[rowIds.indexOf(id)] ?? ""));
      setIds(order);
    },
  });

  const set = (id: string, value: string) => onChange(options.map((option, index) => (rowIds[index] === id ? value : option)));
  const addAfter = (index: number) => {
    if (full) return;
    const id = newFieldId();
    const nextIds = [...rowIds];
    const next = [...options];
    nextIds.splice(index + 1, 0, id);
    next.splice(index + 1, 0, "");
    setIds(nextIds);
    setFocusId(id);
    onChange(next);
  };
  const remove = (id: string) => {
    setFocusId(null);
    setIds(rowIds.filter((rowId) => rowId !== id));
    onChange(options.filter((_, index) => rowIds[index] !== id));
  };

  return (
    <div>
      <p className="caption m-0 mb-1.5">Варианты</p>
      <div className="flex flex-col gap-1.5">
        {(sort.groups[0]?.items ?? rowIds).map((id, index) => (
          <div key={id} {...sort.itemProps(id)} className="flex items-center gap-2">
            <SortHandle {...sort.handleProps(id)} label={`Перетащить вариант ${index + 1}`} />
            <span aria-hidden className={`size-3.5 shrink-0 border border-rule-strong ${multiple ? "rounded-[4px]" : "rounded-full"}`} />
            <input
              className="field-compact min-w-0 flex-1"
              aria-label={`Вариант ${index + 1}`}
              placeholder={`Вариант ${index + 1}`}
              maxLength={LIMITS.option}
              autoFocus={id === focusId}
              value={options[rowIds.indexOf(id)] ?? ""}
              onChange={(e) => set(id, e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  addAfter(rowIds.indexOf(id));
                }
              }}
            />
            <button type="button" className="btn-icon hover:text-danger!" title="Удалить вариант" aria-label={`Удалить вариант ${index + 1}`} onClick={() => remove(id)}>
              <Icon d={ICONS.close} size={14} />
            </button>
          </div>
        ))}
      </div>
      <button type="button" className="btn-text mt-2 -ml-2" disabled={full} onClick={() => addAfter(options.length - 1)}>
        <Icon d={ICONS.plus} size={14} />
        Добавить вариант
      </button>
    </div>
  );
}
